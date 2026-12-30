import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { BackendError } from "../../lib/backend";
import { showCompletionNotice } from "../../lib/completion-notice";
import type { PlanLimitRejection } from "@ftksaas/api-contracts";
import { PlanLimitMessage } from "../states/plan-limit-state";
import { ScopedPlanLimitActions } from "../states/plan-limit-actions";
import { capturePrivateReadback } from "../../lib/cache-invalidation";
import { openingRead } from "./opening-read";
import { StudioResourceForm, type ResourceSelection } from "./resource-form";
import {
  eligibleDisciplines,
  readStudioResource,
  resourceDraft,
  resourceIntent,
  saveStudioResource,
  type ResourceDraft,
  type ResourceIntent,
  type ResourceRecord,
  type StudioResources,
  type StudioScope,
} from "./studio";

type Notice =
  | "loading"
  | "ready"
  | "read-error"
  | "unknown"
  | "conflict"
  | "rejected"
  | "saved-unread";

// The parent keys this editor by account/org/center and selected entity. A scope
// change unmounts the old editor; a late response cannot populate a new scope.
export function StudioResourceEditor({
  scope,
  selection,
  description,
  resources,
  onRefresh,
  onClose,
  onLockChange,
}: {
  scope: StudioScope;
  selection: ResourceSelection;
  description?: string;
  resources: StudioResources;
  onRefresh: () => Promise<StudioResources>;
  onClose: () => void;
  onLockChange?: (locked: boolean) => void;
}) {
  const { t } = useTranslation();
  const queries = useQueryClient();
  const [base, setBase] = useState<ResourceRecord>();
  // The row's own values stand in, locked, until the exact read arrives.
  const listed = (selection.kind === "room" ? resources.rooms : resources.classes).find(
    (item) => item.id === selection.id,
  );
  const [initial, setInitial] = useState(() => resourceDraft(listed));
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState<Notice>(selection.id ? "loading" : "ready");
  const [busy, setBusy] = useState(false);
  const [failureCode, setFailureCode] = useState<string>();
  const [planLimit, setPlanLimit] = useState<PlanLimitRejection>();
  const pending = useRef<ResourceIntent | undefined>(undefined);
  const acceptedId = useRef<string | undefined>(undefined);
  const locked = useRef(false);
  const mounted = useRef(true);
  const preventLeave = busy || notice === "unknown" || notice === "saved-unread";
  useBlocker({
    shouldBlockFn: () => locked.current || Boolean(pending.current) || Boolean(acceptedId.current),
    enableBeforeUnload: preventLeave,
    disabled: !preventLeave,
  });
  useEffect(() => {
    onLockChange?.(preventLeave);
    return () => onLockChange?.(false);
  }, [onLockChange, preventLeave]);

  const { accountId, orgId, centerId } = scope;
  const { kind, id } = selection;
  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    if (id) {
      const assertCurrent = capturePrivateReadback(queries);
      const opened = { accountId, orgId, centerId };
      void openingRead(queries, opened, [kind, id], controller.signal, (context) =>
        readStudioResource(opened, kind, id, context),
      )
        .then((value) => {
          if (controller.signal.aborted) return;
          assertCurrent();
          setBase(value);
          setInitial(resourceDraft(value));
          setRevision((value) => value + 1);
          setNotice("ready");
        })
        .catch(() => {
          if (!controller.signal.aborted) setNotice("read-error");
        });
    }
    return () => {
      controller.abort();
      mounted.current = false;
    };
  }, [accountId, orgId, centerId, kind, id, queries]);

  async function reload() {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      const assertCurrent = capturePrivateReadback(queries);
      const next = selection.id
        ? await readStudioResource(scope, selection.kind, selection.id)
        : undefined;
      assertCurrent();
      await onRefresh();
      assertCurrent();
      if (!mounted.current) return;
      setBase(next);
      setInitial(resourceDraft(next));
      setRevision((value) => value + 1);
      pending.current = undefined;
      setFailureCode(undefined);
      setNotice("ready");
    } catch {
      if (mounted.current) setNotice("read-error");
    } finally {
      locked.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function reread() {
    const assertCurrent = capturePrivateReadback(queries);
    const next = await onRefresh();
    assertCurrent();
    const items = selection.kind === "room" ? next.rooms : next.classes;
    if (!acceptedId.current || !items.some((item) => item.id === acceptedId.current))
      throw new Error("STUDIO_UNAVAILABLE");
    if (!mounted.current) return;
    showCompletionNotice(
      t(($) =>
        selection.kind === "room"
          ? selection.id
            ? $.studio.completed.roomUpdated
            : $.studio.completed.roomCreated
          : selection.id
            ? $.studio.completed.classUpdated
            : $.studio.completed.classCreated,
      ),
    );
    onClose();
  }

  async function retryRead() {
    if (locked.current || !acceptedId.current) return;
    locked.current = true;
    setBusy(true);
    try {
      await reread();
    } catch {
      if (mounted.current) setNotice("saved-unread");
    } finally {
      locked.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function write(draft?: ResourceDraft) {
    if (locked.current || (draft && notice !== "ready")) return;
    const intent = draft ? resourceIntent(scope, selection.kind, draft, base) : pending.current;
    if (!intent || acceptedId.current) return;
    pending.current = intent;
    locked.current = true;
    setBusy(true);
    setFailureCode(undefined);
    setPlanLimit(undefined);
    try {
      const assertCurrent = capturePrivateReadback(queries);
      const result = await saveStudioResource(intent).catch((error: unknown) => {
        assertCurrent();
        throw error;
      });
      acceptedId.current = result.primary_id!;
      pending.current = undefined;
      // A known successful write is never repeated, even when its read fails.
      await reread();
    } catch (error) {
      if (!mounted.current) return;
      if (acceptedId.current) setNotice("saved-unread");
      else if (
        error instanceof BackendError &&
        error.code !== "TRANSPORT_ERROR" &&
        (!error.retryable || error.code === "VERSION_CONFLICT")
      ) {
        pending.current = undefined;
        setFailureCode(error.code);
        setPlanLimit(error.planLimit);
        setNotice(error.code === "VERSION_CONFLICT" ? "conflict" : "rejected");
      } else if (
        error instanceof Error &&
        ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message)
      ) {
        pending.current = undefined;
        setFailureCode(error.message);
        setNotice("rejected");
      } else setNotice("unknown");
    } finally {
      locked.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const disciplines = eligibleDisciplines(resources.disciplines).map(({ id, name }) => ({
    id,
    name,
    disabled: false,
  }));
  const shown = base ?? listed;
  if (shown?.kind === "class" && !disciplines.some((item) => item.id === shown.disciplineId)) {
    const current = resources.disciplines.find((item) => item.id === shown.disciplineId);
    disciplines.push({
      id: shown.disciplineId,
      name: current?.name ?? t(($) => $.studio.unavailableDiscipline),
      disabled: true,
    });
  }
  const message =
    notice === "ready"
      ? undefined
      : notice === "loading"
        ? t(($) => $.studio.loading)
        : notice === "read-error"
          ? t(($) => $.studio.resourceReadError)
          : notice === "unknown"
            ? t(($) => $.studio.resourceUnknown)
            : notice === "conflict"
              ? t(($) => $.studio.resourceConflict)
              : notice === "saved-unread"
                ? t(($) => $.studio.resourceSavedUnread)
                : failureCode === "OPEN_OPERATIONS_EXIST"
                  ? t(($) => $.studio.resourceOpenOperations)
                  : failureCode === "CAPACITY_FULL"
                    ? t(($) => $.studio.resourceCapacityFull)
                    : t(($) => $.studio.resourceRejected);
  const recovery =
    notice === "ready" || notice === "loading"
      ? undefined
      : {
          label:
            notice === "unknown"
              ? t(($) => $.studio.retrySameRequest)
              : notice === "saved-unread"
                ? t(($) => $.studio.retryRead)
                : t(($) => $.studio.loadLatest),
          onPress: () => {
            void (notice === "unknown"
              ? write()
              : notice === "saved-unread"
                ? retryRead()
                : reload());
          },
        };
  return (
    <StudioResourceForm
      key={revision}
      selection={selection}
      description={description}
      initial={initial}
      disciplines={disciplines}
      busy={busy}
      locked={notice !== "ready"}
      preventClose={preventLeave}
      message={
        notice === "rejected" && planLimit ? (
          <>
            <span>
              <PlanLimitMessage limit={planLimit} />
            </span>
            <div className="flex flex-wrap gap-2">
              <ScopedPlanLimitActions limitKey={planLimit.key} scope={scope} onNavigate={onClose} />
            </div>
          </>
        ) : (
          message
        )
      }
      messageTone={notice === "loading" ? "loading" : notice === "saved-unread" ? "info" : "error"}
      recovery={recovery}
      effects={base?.effects?.count}
      onSubmit={write}
      onClose={onClose}
    />
  );
}
