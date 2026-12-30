import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { StudioImpact, StudioResource } from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
import { showCompletionNotice } from "../../lib/completion-notice";
import { StudioSheets } from "./studio-sheets";
import { openingRead } from "./opening-read";
import {
  ClosureTimeError,
  closureIntent,
  readClosureContext,
  saveClosure,
  type ClosureContext,
  type ClosureDraft,
  type ClosureIntent,
} from "./closure";
import { readStudioClosures } from "./studio-reads";
import type { StudioScope } from "./studio";
import type { StudioViewData } from "./studio-view";
import type { StudioSnapshot } from "./management-snapshot";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";

type Notice =
  | "loading"
  | "ready"
  | "read-error"
  | "invalid"
  | "impact-unavailable"
  | "impact-stale"
  | "ambiguous"
  | "date-unavailable"
  | "unknown"
  | "conflict"
  | "rejected"
  | "saved-unread";

export function StudioClosureEditor({
  leave,
  scope,
  data,
  onRefresh,
  onClose,
  onLockChange,
}: {
  leave?: boolean;
  scope: StudioScope;
  data: StudioViewData;
  onRefresh: () => Promise<Pick<StudioSnapshot, "closureResources" | "closures">>;
  onClose: () => void;
  onLockChange: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  const queries = useQueryClient();
  const [context, setContext] = useState<ClosureContext>();
  const [notice, setNotice] = useState<Notice>("loading");
  const [busy, setBusy] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [revision, setRevision] = useState(0);
  const [previewRevision, setPreviewRevision] = useState(0);
  const [offsets, setOffsets] = useState<{ startOffsets: string[]; endOffsets: string[] }>();
  const pending = useRef<ClosureIntent | undefined>(undefined);
  const acknowledged = useRef<string | undefined>(undefined);
  const lock = useRef(false);
  const mounted = useRef(true);
  const summary = useRef<HTMLDivElement>(null);
  const preventClose = mutating || notice === "unknown" || notice === "saved-unread";
  const canEdit = [
    "ready",
    "invalid",
    "ambiguous",
    "date-unavailable",
    "impact-unavailable",
    "impact-stale",
  ].includes(notice);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const { accountId, orgId, centerId } = scope;
  useEffect(() => {
    const controller = new AbortController();
    const opened = { accountId, orgId, centerId };
    void openingRead(queries, opened, ["center"], controller.signal, (context) =>
      readClosureContext(opened, context),
    )
      .then((result) => {
        if (!controller.signal.aborted && mounted.current) {
          setContext(result);
          setNotice("ready");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted && mounted.current) setNotice("read-error");
      });
    return () => {
      controller.abort();
    };
  }, [accountId, orgId, centerId, queries]);
  useEffect(() => {
    onLockChange(preventClose);
    return () => onLockChange(false);
  }, [preventClose, onLockChange]);
  useBlocker({
    shouldBlockFn: () => Boolean(pending.current),
    enableBeforeUnload: preventClose,
    disabled: !preventClose,
  });
  function close() {
    if (preventClose || acknowledged.current || pending.current) return;
    mounted.current = false;
    onClose();
  }
  async function finishRead() {
    const intent = pending.current;
    if (!intent || !acknowledged.current) return;
    const snapshot = await onRefresh();
    const matchesResource = (resource: StudioResource) =>
      resource.kind === intent.resource.kind && resource.id === intent.resource.id;
    const items = snapshot.closureResources.some(matchesResource)
      ? snapshot.closures
      : await readStudioClosures(scope, intent.resource);
    if (!items.some((item) => item.id === acknowledged.current && matchesResource(item.resource)))
      throw new Error("STUDIO_UNAVAILABLE");
    if (mounted.current) {
      pending.current = undefined;
      acknowledged.current = undefined;
      showCompletionNotice(
        leave ? t(($) => $.studio.completed.leave) : t(($) => $.studio.completed.closure),
      );
      onClose();
    }
  }
  async function write(draft?: ClosureDraft, impact?: StudioImpact) {
    if (lock.current || acknowledged.current) return;
    lock.current = true;
    setBusy(true);
    try {
      if (draft) {
        if (!context || !canEdit) return;
        try {
          pending.current = await closureIntent(context, draft, impact);
        } catch (error) {
          if (!mounted.current) return;
          if (error instanceof ClosureTimeError) {
            setOffsets({ startOffsets: error.startOffsets, endOffsets: error.endOffsets });
            setNotice("ambiguous");
          } else if (error instanceof Error && error.message === "CLOSURE_IMPACT_UNAVAILABLE") {
            setNotice("impact-unavailable");
          } else if (error instanceof Error && error.message === "CLOSURE_DATE_UNAVAILABLE") {
            setNotice("date-unavailable");
          } else setNotice("invalid");
          requestAnimationFrame(() => summary.current?.focus());
          return;
        }
      }
      if (!mounted.current || !pending.current) return;
      setMutating(true);
      acknowledged.current = await saveClosure(pending.current);
      await finishRead();
    } catch (error) {
      if (!mounted.current) return;
      if (acknowledged.current) setNotice("saved-unread");
      else if (error instanceof BackendError && error.code === "PREVIEW_STALE") {
        pending.current = undefined;
        setPreviewRevision((value) => value + 1);
        setNotice("impact-stale");
      } else if (
        (error instanceof BackendError &&
          error.code !== "TRANSPORT_ERROR" &&
          (!error.retryable || error.code === "VERSION_CONFLICT")) ||
        (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message))
      ) {
        pending.current = undefined;
        setNotice(
          error instanceof BackendError && error.code === "VERSION_CONFLICT"
            ? "conflict"
            : "rejected",
        );
      } else setNotice("unknown");
    } finally {
      lock.current = false;
      if (mounted.current) {
        setBusy(false);
        setMutating(false);
      }
    }
  }
  async function reload() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    const saved = Boolean(acknowledged.current);
    try {
      if (saved) {
        await finishRead();
        return;
      }
      const next = await readClosureContext(scope);
      await onRefresh();
      if (!mounted.current) return;
      setContext(next);
      setOffsets(undefined);
      setRevision((value) => value + 1);
      setNotice("ready");
    } catch {
      if (mounted.current) setNotice(saved ? "saved-unread" : "read-error");
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  const message =
    notice === "impact-unavailable"
      ? t(($) => $.studio.closureImpactUnavailable)
      : notice === "impact-stale"
        ? t(($) => $.studio.closureImpactStale)
        : notice === "loading"
          ? t(($) => $.studio.loading)
          : notice === "read-error"
            ? t(($) => $.studio.resourceReadError)
            : notice === "invalid"
              ? t(($) => $.studio.closureInvalid)
              : notice === "ambiguous"
                ? t(($) => $.studio.closureAmbiguous)
                : notice === "date-unavailable"
                  ? t(($) => $.studio.closureDateUnavailable)
                  : notice === "unknown"
                    ? t(($) => $.studio.resourceUnknown)
                    : notice === "conflict"
                      ? t(($) => $.studio.closureConflict)
                      : notice === "rejected"
                        ? t(($) => $.studio.closureRejected)
                        : notice === "saved-unread"
                          ? t(($) => $.studio.closureSavedUnread)
                          : undefined;
  return (
    <StudioSheets
      key={revision}
      selection={{ kind: "closure", leave }}
      data={data}
      onClose={close}
      preventClose={preventClose}
      closureControl={{
        enabled: Boolean(context && !busy && canEdit),
        context,
        previewRevision,
        pending: mutating,
        onSubmit: (draft, impact) => {
          void write(draft, impact);
        },
        offsets,
        // A visible loading box would push the fields and then pull them back.
        notice:
          notice === "loading" ? (
            <p role="status" className="sr-only">
              {message}
            </p>
          ) : (
            message && (
              <Alert
                ref={summary}
                tabIndex={-1}
                role="status"
                variant={notice === "saved-unread" ? "default" : "destructive"}
              >
                <AlertDescription className="flex flex-col items-start gap-3">
                  {message}
                  {notice === "unknown" ? (
                    <Button
                      variant="outline"
                      isDisabled={busy}
                      onPress={() => {
                        void write();
                      }}
                    >
                      {t(($) => $.studio.retrySameRequest)}
                    </Button>
                  ) : (
                    ["read-error", "conflict", "rejected", "saved-unread"].includes(notice) && (
                      <Button
                        variant="outline"
                        isDisabled={busy}
                        onPress={() => {
                          void reload();
                        }}
                      >
                        {notice === "conflict" || notice === "rejected"
                          ? t(($) => $.studio.loadLatest)
                          : t(($) => $.studio.retryRead)}
                      </Button>
                    )
                  )}
                </AlertDescription>
              </Alert>
            )
          ),
      }}
    />
  );
}
