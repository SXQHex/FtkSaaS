import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { BackendError } from "../../lib/backend";
import type { ClientScope } from "../../lib/scoped-backend";
import { useMemberCommand } from "../member-profile/use-member-command";
import {
  automationDeleteIntent,
  automationRunIntent,
  readAutomationCommandResult,
  readAutomationReceipt,
  writeAutomationCommand,
  type AutomationCommandIntent,
  type AutomationCommandResult,
  type AutomationRecord,
} from "./automation";
import { automationRunPreviewQuery, readbackAutomationDirectory } from "./automation-query";
import {
  automationRunPreviewModel,
  type AutomationRunPreviewModel,
} from "./automation-presentation";

// "Şimdi çalıştır" and "Otomasyonu sil" (WF16, XREQ-089). Both reuse the native command path of
// the toggle and the editor: exact preflight read → automation_save_v1 (run_now | delete) with
// the read version → receipt with the same operation_key on a lost ACK (a replay never creates a
// second run) → typed readback → readbackAutomationDirectory. There is no optimistic or local
// success: the row changes only after the native readback.

/** Typed outcome of a rejected run/delete, mapped from the published automation_save_v1 errors. */
export type AutomationCommandError =
  /** PREVIEW_STALE: the eligible set changed; read the preview again. */
  | { kind: "preview-stale"; code: string }
  /** VERSION_CONFLICT: the definition changed since it was read; read the directory again. */
  | { kind: "conflict"; code: string }
  /** NOT_FOUND: the definition was deleted or left the scope. */
  | { kind: "gone"; code: string }
  | { kind: "forbidden"; code: string }
  /** PLAN_FEATURE_UNAVAILABLE / PLAN_LIMIT_REACHED / BILLING_OPERATION_RESTRICTED / SUBSCRIPTION_NOT_STARTED. */
  | { kind: "plan"; code: string }
  /** INVALID_STATE_TRANSITION (run became blocked) / POLICY_NOT_CONFIGURED / AUTOMATION_RUN_BLOCKED. */
  | { kind: "blocked"; code: string }
  | { kind: "rejected"; code: string };

const unresolvedCodes = new Set([
  "TRANSPORT_ERROR",
  "OPERATION_IN_PROGRESS",
  "IDEMPOTENCY_PAYLOAD_MISMATCH",
  "OPERATION_RESULT_EXPIRED",
]);
const planCodes = new Set([
  "PLAN_FEATURE_UNAVAILABLE",
  "PLAN_LIMIT_REACHED",
  "BILLING_OPERATION_RESTRICTED",
  "SUBSCRIPTION_NOT_STARTED",
]);

export function automationCommandError(cause: unknown): AutomationCommandError {
  const code =
    cause instanceof BackendError ? cause.code : cause instanceof Error ? cause.message : "";
  if (code === "PREVIEW_STALE") return { kind: "preview-stale", code };
  if (code === "VERSION_CONFLICT") return { kind: "conflict", code };
  if (code === "NOT_FOUND" || code === "AUTOMATION_SOURCE_UNAVAILABLE")
    return { kind: "gone", code };
  if (code === "FORBIDDEN") return { kind: "forbidden", code };
  if (planCodes.has(code)) return { kind: "plan", code };
  if (
    ["INVALID_STATE_TRANSITION", "POLICY_NOT_CONFIGURED", "AUTOMATION_RUN_BLOCKED"].includes(code)
  )
    return { kind: "blocked", code };
  return { kind: "rejected", code };
}

/** Screen-level state of a run/delete; the hook never reports success before the readback. */
export type AutomationCommandState =
  | "idle"
  /** Preflight, native write or receipt pending: lock the dialog and the directory. */
  | "pending-write"
  /** Lost ACK: outcome unknown; offer `recover` (same operation_key receipt). */
  | "unknown"
  /** Written, typed readback failed; offer `recover` (reread only, never a second write). */
  | "saved-unread"
  | "success"
  | "error";

type Command = ReturnType<
  typeof useMemberCommand<AutomationCommandIntent, AutomationCommandResult>
>;

function commandState(
  preparing: boolean,
  state: Command["state"],
  failed: boolean,
): AutomationCommandState {
  if (preparing || state === "writing") return "pending-write";
  // "pending": the receipt says the operation is still in progress; recovery reads it again.
  if (state === "unknown" || state === "pending") return "unknown";
  if (state === "saved-unread") return "saved-unread";
  if (state === "saved") return "success";
  if (failed || state === "stale" || state === "rejected") return "error";
  return "idle";
}

function useAutomationCommand(
  scope: ClientScope,
  options: { onAccessLost: (cause: unknown) => boolean; onSaved?: () => void },
) {
  const queries = useQueryClient();
  const { onAccessLost } = options;
  const saved = useRef(options.onSaved),
    mounted = useRef(true),
    running = useRef(false);
  useEffect(() => {
    saved.current = options.onSaved;
  }, [options.onSaved]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [preparing, setPreparing] = useState(false),
    [failure, setFailure] = useState<AutomationCommandError | null>(null),
    [result, setResult] = useState<AutomationCommandResult | null>(null);
  const command = useMemberCommand<AutomationCommandIntent, AutomationCommandResult>({
    write: async (intent) => {
      try {
        return await writeAutomationCommand(intent);
      } catch (cause) {
        // Only terminal native rejections; in-progress/unknown outcomes stay recoverable.
        if (
          mounted.current &&
          cause instanceof BackendError &&
          !cause.retryable &&
          !unresolvedCodes.has(cause.code)
        )
          setFailure(automationCommandError(cause));
        throw cause;
      }
    },
    readReceipt: readAutomationReceipt,
    readResult: readAutomationCommandResult,
    onRefresh: async (value, assertCurrent) => {
      await readbackAutomationDirectory(queries, scope);
      assertCurrent();
      saved.current?.();
      if (mounted.current) setResult(value);
    },
    onAccessLost,
  });
  const { state, unavailable } = command;
  const start = useCallback(
    (prepare: () => Promise<AutomationCommandIntent>) => {
      if (running.current || command.locked) return;
      running.current = true;
      command.reset();
      setFailure(null);
      setResult(null);
      setPreparing(true);
      void (async () => {
        try {
          const intent = await prepare();
          if (!mounted.current) return;
          setPreparing(false);
          await command.start(intent);
        } catch (cause) {
          if (mounted.current && !onAccessLost(cause)) setFailure(automationCommandError(cause));
        } finally {
          running.current = false;
          if (mounted.current) setPreparing(false);
        }
      })();
    },
    [command, onAccessLost],
  );
  const reset = command.reset;
  const dismiss = useCallback(() => {
    if (running.current) return;
    setFailure(null);
    setResult(null);
    reset();
  }, [reset]);
  // A stale terminal without a mapped native code still means "read again".
  const error: AutomationCommandError | null = unavailable
    ? null
    : (failure ??
      (state === "stale"
        ? { kind: "conflict", code: "VERSION_CONFLICT" }
        : state === "rejected"
          ? { kind: "rejected", code: "" }
          : null));
  return {
    state: unavailable ? "idle" : commandState(preparing, state, !!failure),
    error,
    result,
    locked: preparing || command.locked || state === "writing",
    command,
    start,
    dismiss,
    /** Lost ACK: read the receipt with the same operation_key; saved-unread: read the result again. */
    recover: () => void (state === "saved-unread" ? command.retry() : command.readReceipt()),
  } as const;
}

export interface AutomationRunNow {
  /** The automation whose preview dialog is open, or null. */
  target: { id: string; name: string } | null;
  /**
   * Preview read state: "loading" first read, "error"/"forbidden"/"plan-denied" read failures,
   * then the dialog model state ("blocked" | "empty" | "ready").
   */
  previewState:
    | "idle"
    | "loading"
    | "error"
    | "forbidden"
    | "plan-denied"
    | AutomationRunPreviewModel["state"];
  /** Blocked reason, eligible/skipped rows and counts; null until the first page is read. */
  preview: AutomationRunPreviewModel | null;
  /** Later preview pages exist; `onLoadMore` reads the next one. */
  hasMore: boolean;
  previewError: unknown;
  state: AutomationCommandState;
  error: AutomationCommandError | null;
  /** The confirmed run after readback ("<ad> çalıştırıldı, <n> üye"). */
  result: Extract<AutomationCommandResult, { kind: "run" }> | null;
  /** Lock the dialog, the directory switches and the pager while true. */
  locked: boolean;
  /** For EventCommandNotice: receipt/readback recovery of the native command. */
  command: Pick<Command, "state" | "planLimit" | "busy" | "retry" | "readReceipt">;
  /** Open the dialog: always reads a fresh preview for this automation. */
  open: (record: Pick<AutomationRecord, "id" | "definition">) => void;
  /** Confirm "<eligible> üye için çalıştır": only in previewState "ready". */
  confirm: () => void;
  /** PREVIEW_STALE / conflict recovery: read the preview again, then confirm anew. */
  refreshPreview: () => void;
  onLoadMore: () => void;
  recover: () => void;
  close: () => void;
}

/**
 * Manual run: discovery:run_preview → confirm → automation_save_v1.run_now with the preview's
 * version and fingerprint. Works while the automation is disabled and does not enable it.
 */
export function useAutomationRunNow(
  scope: ClientScope,
  options: {
    onAccessLost: (cause: unknown) => boolean;
    /** After the directory readback: reset cursor chains (directory.resetPages() …). */
    onSaved?: () => void;
  },
): AutomationRunNow {
  const queries = useQueryClient();
  const [target, setTarget] = useState<{ id: string; name: string } | null>(null);
  const core = useAutomationCommand(scope, options);
  const source = useInfiniteQuery({
    ...automationRunPreviewQuery(scope, target?.id ?? ""),
    enabled: !!target,
  });
  const pages = source.isError ? undefined : source.data?.pages;
  const preview = useMemo(() => (pages ? automationRunPreviewModel(pages) : null), [pages]);
  // Every page must describe the same fingerprinted set; a changed summary means "read again".
  const consistent =
    !pages ||
    pages.every(
      (page) =>
        page.preview.preview_fingerprint === pages[0]!.preview.preview_fingerprint &&
        page.preview.automation_version === pages[0]!.preview.automation_version,
    );
  const code = source.error instanceof BackendError ? source.error.code : undefined;
  const previewState: AutomationRunNow["previewState"] = !target
    ? "idle"
    : source.isError || !consistent
      ? code === "FORBIDDEN"
        ? "forbidden"
        : code === "PLAN_FEATURE_UNAVAILABLE"
          ? "plan-denied"
          : "error"
      : !preview || (source.isFetching && !source.isFetchingNextPage)
        ? "loading"
        : preview.state;
  const { start, dismiss } = core;
  const locked = core.locked;
  const reread = useCallback(
    (id: string) =>
      queries.resetQueries({ queryKey: automationRunPreviewQuery(scope, id).queryKey }),
    [queries, scope],
  );
  const open = useCallback(
    (record: Pick<AutomationRecord, "id" | "definition">) => {
      if (locked) return;
      dismiss();
      setTarget({ id: record.id, name: record.definition.name });
      void reread(record.id);
    },
    [locked, dismiss, reread],
  );
  const firstPreview = pages?.[0]?.preview;
  const confirm = useCallback(() => {
    if (!target || !firstPreview || previewState !== "ready" || locked) return;
    const id = target.id;
    start(() => automationRunIntent(scope, id, firstPreview));
  }, [target, firstPreview, previewState, locked, start, scope]);
  const refreshPreview = useCallback(() => {
    if (!target || locked) return;
    dismiss();
    void reread(target.id);
  }, [target, locked, dismiss, reread]);
  const fetchNext = source.fetchNextPage;
  const onLoadMore = useCallback(() => {
    if (source.hasNextPage && !source.isFetching && !locked) void fetchNext();
  }, [source.hasNextPage, source.isFetching, locked, fetchNext]);
  const close = useCallback(() => {
    if (locked || core.state === "unknown" || core.state === "saved-unread") return;
    dismiss();
    setTarget(null);
  }, [locked, core.state, dismiss]);
  return {
    target,
    previewState,
    preview,
    hasMore: !!source.hasNextPage,
    previewError: source.error,
    state: core.state,
    error: core.error,
    result: core.result?.kind === "run" ? core.result : null,
    locked,
    command: {
      state: core.command.state,
      planLimit: core.command.planLimit,
      busy: core.command.busy,
      retry: core.command.retry,
      readReceipt: core.command.readReceipt,
    },
    open,
    confirm,
    refreshPreview,
    onLoadMore,
    recover: core.recover,
    close,
  };
}

export interface AutomationDelete {
  state: AutomationCommandState;
  error: AutomationCommandError | null;
  /** Set after the readback confirmed the definition left the directory. */
  deleted: { id: string; name: string } | null;
  locked: boolean;
  command: Pick<Command, "state" | "planLimit" | "busy" | "retry" | "readReceipt">;
  /** After the confirmation dialog: delete the version the editor read. */
  remove: (record: AutomationRecord) => void;
  recover: () => void;
  dismiss: () => void;
}

/**
 * Versioned delete from the editor drawer: open jobs are cancelled server-side, job history,
 * results and receipts stay; the definition disappears from lists after the readback.
 */
export function useAutomationDelete(
  scope: ClientScope,
  options: { onAccessLost: (cause: unknown) => boolean; onSaved?: () => void },
): AutomationDelete {
  const core = useAutomationCommand(scope, options);
  const [name, setName] = useState<{ id: string; name: string } | null>(null);
  const { start, locked } = core;
  const remove = useCallback(
    (record: AutomationRecord) => {
      if (locked) return;
      setName({ id: record.id, name: record.definition.name });
      start(() => automationDeleteIntent(scope, record));
    },
    [locked, start, scope],
  );
  return {
    state: core.state,
    error: core.error,
    deleted: core.result?.kind === "delete" && name?.id === core.result.id ? name : null,
    locked,
    command: {
      state: core.command.state,
      planLimit: core.command.planLimit,
      busy: core.command.busy,
      retry: core.command.retry,
      readReceipt: core.command.readReceipt,
    },
    remove,
    recover: core.recover,
    dismiss: core.dismiss,
  };
}
