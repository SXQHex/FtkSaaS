import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { BackendError } from "../../lib/backend";
import type { ClientScope } from "../../lib/scoped-backend";
import { useMemberCommand } from "../member-profile/use-member-command";
import { scheduleBackendError } from "../schedule/schedule-presentation";
import {
  automationIntent,
  readAutomationReceipt,
  readAutomationResult,
  writeAutomation,
  type AutomationIntent,
  type AutomationRecord,
} from "./automation";
import { readbackAutomationDirectory } from "./automation-query";

// Immediate "Açık" switch (no confirmation dialog). It reuses the versioned WF16 path:
// automationIntent preflight (exact read + expected_version) → automation_save_v1 with
// definition.enabled → receipt on a lost ACK (same operation_key) → typed readback →
// readbackAutomationDirectory. The switch shows the requested value only while the
// outcome is unresolved; a rejection or conflict rolls it back to the read value.

export type AutomationToggleError =
  /** VERSION_CONFLICT / PREVIEW_STALE: another change won; the directory must be read again. */
  | { kind: "conflict"; code: string }
  | { kind: "forbidden"; code: string }
  | { kind: "plan"; code: string }
  /** The read definition cannot be saved natively (legacy email action, invalid work alert). */
  | { kind: "invalid"; code: string }
  | { kind: "rejected"; code: string };

export interface AutomationToggleTarget {
  id: string;
  name: string;
  enabled: boolean;
}

const unresolved = new Set(["writing", "unknown", "pending", "saved-unread"]);
const planCodes = new Set([
  "PLAN_FEATURE_UNAVAILABLE",
  "PLAN_LIMIT_REACHED",
  "BILLING_OPERATION_RESTRICTED",
]);

export function automationToggleError(cause: unknown): AutomationToggleError {
  const code =
    cause instanceof BackendError ? cause.code : cause instanceof Error ? cause.message : "";
  if (code === "VERSION_CONFLICT" || code === "PREVIEW_STALE") return { kind: "conflict", code };
  if (code === "FORBIDDEN") return { kind: "forbidden", code };
  if (planCodes.has(code)) return { kind: "plan", code };
  if (
    [
      "AUTOMATION_INVALID",
      "AUTOMATION_ACTION_UNAVAILABLE",
      "AUTOMATION_SOURCE_UNAVAILABLE",
      "VALIDATION_FAILED",
      "INVALID_STATE_TRANSITION",
    ].includes(code)
  )
    return { kind: "invalid", code };
  return { kind: "rejected", code };
}

/** Localized message with the existing keys the confirmation dialog already used. */
export function automationToggleMessage(error: AutomationToggleError, t: TFunction) {
  return error.kind === "invalid"
    ? t(($) => $.automation.invalid)
    : scheduleBackendError(error.code, t);
}

export interface AutomationToggle {
  /** Value to render for a row's switch: the requested value while unresolved, else the read one. */
  displayEnabled: (id: string, readEnabled: boolean) => boolean;
  /** The request whose outcome is not resolved yet (preflight, write, receipt or readback). */
  target: AutomationToggleTarget | null;
  /** Rollback reason (preflight or native rejection); cleared by the next toggle or dismiss(). */
  error: AutomationToggleError | null;
  /** Set once the native readback confirmed the change: "<name> açıldı/kapatıldı" toast. */
  toast: AutomationToggleTarget | null;
  /** Lock every switch, pager and tab while true (pass to useAutomationDirectory as locked). */
  locked: boolean;
  /** For useAutomationDirectory({ write }) and EventCommandNotice (receipt/readback recovery). */
  command: Pick<
    ReturnType<typeof useMemberCommand>,
    "state" | "planLimit" | "busy" | "retry" | "readReceipt"
  >;
  toggle: (record: AutomationRecord, enabled: boolean) => void;
  dismiss: () => void;
}

export function useAutomationToggle(
  scope: ClientScope,
  options: {
    /** AutomationContent.accessLost: removes private queries on AUTH_REQUIRED/SESSION_REVOKED. */
    onAccessLost: (cause: unknown) => boolean;
    /** After the directory readback: reset every cursor chain (directory.resetPages() …). */
    onSaved?: () => void;
  },
): AutomationToggle {
  const queries = useQueryClient();
  const { onAccessLost, onSaved } = options;
  const [target, setTarget] = useState<AutomationToggleTarget | null>(null),
    [preparing, setPreparing] = useState(false),
    [preflightError, setPreflightError] = useState<AutomationToggleError | null>(null),
    [writeError, setWriteError] = useState<unknown>(undefined),
    [toast, setToast] = useState<AutomationToggleTarget | null>(null);
  const requested = useRef<AutomationToggleTarget | null>(null),
    running = useRef(false),
    mounted = useRef(true),
    saved = useRef(onSaved);
  useEffect(() => {
    saved.current = onSaved;
  }, [onSaved]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const command = useMemberCommand({
    write: async (intent: AutomationIntent) => {
      try {
        return await writeAutomation(intent);
      } catch (cause) {
        if (mounted.current) setWriteError(cause);
        throw cause;
      }
    },
    readReceipt: readAutomationReceipt,
    readResult: readAutomationResult,
    onRefresh: async (_result, assertCurrent) => {
      await readbackAutomationDirectory(queries, scope);
      assertCurrent();
      saved.current?.();
      if (mounted.current) setToast(requested.current);
    },
    onAccessLost,
  });
  const { state, unavailable } = command;
  const unresolvedWrite = !!target && unresolved.has(state);
  const pending = !!target && (preparing || unresolvedWrite);
  // Terminal native outcomes are derived, not copied: stale → conflict, rejected → mapped code.
  const error =
    preflightError ??
    (!target || unavailable
      ? null
      : state === "stale"
        ? ({ kind: "conflict", code: "VERSION_CONFLICT" } as const)
        : state === "rejected"
          ? automationToggleError(writeError)
          : null);
  const locked = preparing || command.locked || unresolvedWrite;
  const toggle = useCallback(
    (record: AutomationRecord, enabled: boolean) => {
      if (running.current || locked || record.definition.enabled === enabled) return;
      running.current = true;
      const next = { id: record.id, name: record.definition.name, enabled };
      requested.current = next;
      // A terminal command (saved/stale/rejected) keeps its intent until reset.
      command.reset();
      setTarget(next);
      setPreflightError(null);
      setWriteError(undefined);
      setToast(null);
      setPreparing(true);
      void (async () => {
        try {
          const intent = await automationIntent(
            scope,
            { ...structuredClone(record.definition), enabled },
            true,
            record,
          );
          if (!mounted.current) return;
          setPreparing(false);
          await command.start(intent);
        } catch (cause) {
          if (!mounted.current) return;
          if (!onAccessLost(cause)) setPreflightError(automationToggleError(cause));
          else setTarget(null);
        } finally {
          running.current = false;
          if (mounted.current) setPreparing(false);
        }
      })();
    },
    [command, locked, onAccessLost, scope],
  );
  const displayEnabled = useCallback(
    (id: string, readEnabled: boolean) =>
      pending && target?.id === id ? target.enabled : readEnabled,
    [pending, target],
  );
  const reset = command.reset;
  const dismiss = useCallback(() => {
    setPreflightError(null);
    setToast(null);
    if (!pending) {
      setTarget(null);
      reset();
    }
  }, [pending, reset]);
  return {
    displayEnabled,
    target: pending ? target : null,
    error,
    toast,
    locked,
    command: {
      state: command.state,
      planLimit: command.planLimit,
      busy: command.busy,
      retry: command.retry,
      readReceipt: command.readReceipt,
    },
    toggle,
    dismiss,
  };
}
