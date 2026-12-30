import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { BackendError } from "../../lib/backend";
import { useCompletion } from "../../lib/completion-notice";
import { AvailabilityPanel, type AvailabilityDraft } from "./availability-panel";
import {
  availabilityDraft,
  availabilityDraftPeriod,
  availabilityIntent,
  availabilityPeriod,
  loadAvailability,
  saveAvailabilityStep,
  type AvailabilityBase,
  type AvailabilityDates,
  type AvailabilityIntent,
} from "./availability-edit";
import type { StudioScope } from "./studio";
import type { StudioInstructor, StudioRoom } from "./studio-view";
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@ftksaas/ui/components/dropdown-menu";
import { AvailabilityPeriodDialog } from "./availability-period-dialog";
import { ResourceLifecycleController } from "./resource-lifecycle-controller";
import { AvailabilityRetireMenu } from "./resource-lifecycle-dialog";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { formatAvailabilityHours, formatAvailabilityPeriod } from "./availability-presentation";

function defaultPeriod(records: AvailabilityBase["records"]) {
  const periods = new Set(records.map(availabilityPeriod));
  return periods.size === 1 ? (periods.values().next().value ?? "") : periods.size ? "" : "new";
}

type Notice =
  | "ready"
  | "loading"
  | "read-error"
  | "invalid"
  | "remove-unsupported"
  | "unknown"
  | "conflict"
  | "rejected"
  | "saved-unread"
  | "saved";

export function StudioAvailabilityReader({
  scope,
  instructors,
  rooms,
  onLockChange,
  onRefresh,
  timezone,
  today,
}: {
  scope: StudioScope;
  timezone?: string;
  today?: string;
  instructors: StudioInstructor[];
  rooms: StudioRoom[];
  onLockChange: (value: boolean) => void;
  onRefresh: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const queries = useQueryClient();
  const [retiringId, setRetiringId] = useState<string>();
  const [resourceKey, setResourceKey] = useState("");
  const [periodId, setPeriodId] = useState("");
  const [periodDialogOpen, setPeriodDialogOpen] = useState(false);
  const [newPeriod, setNewPeriod] = useState<AvailabilityDates>();
  const [base, setBase] = useState<AvailabilityBase>();
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState<Notice>("ready");
  const [busy, setBusy] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const pending = useRef<AvailabilityIntent | undefined>(undefined);
  const nextStep = useRef(0);
  const accepted = useRef<string[]>([]);
  const targetPeriod = useRef("");
  const mounted = useRef(true);
  const lock = useRef(false);
  const generation = useRef(0);
  const errorSummary = useRef<HTMLDivElement>(null);
  const preventLeave = mutating || notice === "unknown" || notice === "saved-unread";
  const choices = [
    ...instructors.map((item) => ({
      key: item.id,
      name: item.name,
      resource: { kind: "person" as const, id: item.id },
    })),
    ...rooms.map((item) => ({
      key: `room:${item.id}`,
      name: item.name,
      resource: { kind: "room" as const, id: item.id },
    })),
  ];
  const selected = choices.find((item) => item.key === resourceKey);
  const rows =
    selected &&
    base?.resource.kind === selected.resource.kind &&
    base.resource.id === selected.resource.id
      ? base.records
      : undefined;
  const periods = [...new Set(rows?.map(availabilityPeriod) ?? [])];
  const original = rows?.filter((item) => availabilityPeriod(item) === periodId) ?? [];
  const defaultDates = { validFrom: today ?? "", validUntil: "" };
  const dates = periodId === "new" ? (newPeriod ?? defaultDates) : undefined;
  const valuesKnown = Boolean(rows && (dates?.validFrom || original.length));
  const canEdit = !busy && ["ready", "saved", "invalid", "remove-unsupported"].includes(notice);
  const periodActionsDisabled = dirty || preventLeave || !canEdit;
  const periodLabel = original[0]
    ? formatAvailabilityPeriod(t, original[0].rule.valid_from, original[0].rule.valid_until)
    : dates?.validFrom
      ? formatAvailabilityPeriod(t, dates.validFrom, dates.validUntil)
      : "";
  const editable = valuesKnown && canEdit;
  const baseline = valuesKnown
    ? { ...availabilityDraft(original, selected?.resource.kind === "person"), ...dates }
    : undefined;
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, []);
  useEffect(() => {
    onLockChange(preventLeave);
    return () => onLockChange(false);
  }, [preventLeave, onLockChange]);
  useBlocker({
    shouldBlockFn: () => Boolean(pending.current),
    enableBeforeUnload: preventLeave,
    disabled: !preventLeave,
  });
  useCompletion(notice === "saved" ? t(($) => $.studio.completed.availability) : undefined);
  function clearWriteProgress() {
    pending.current = undefined;
    nextStep.current = 0;
    accepted.current = [];
    setProgress({ done: 0, total: 0 });
  }
  const cacheKey = ({ kind, id }: AvailabilityBase["resource"]) => [
    "studio",
    scope.accountId,
    scope.orgId,
    scope.centerId,
    "availability",
    kind,
    id,
  ];
  async function selectResource(id: string) {
    if (preventLeave) return;
    const choice = choices.find((item) => item.key === id);
    if (id && !choice) return;
    const current = ++generation.current;
    setRetiringId(undefined);
    setResourceKey(id);
    setPeriodId("");
    setNewPeriod(undefined);
    setBase(undefined);
    clearWriteProgress();
    if (!id) {
      setNotice("ready");
      return;
    }
    setBusy(true);
    setNotice("loading");
    try {
      // Kept with the page's other reads, so a return to the tab shows it at once and a save rereads it.
      const { resource } = choice!;
      const result = await queries.fetchQuery({
        queryKey: cacheKey(resource),
        queryFn: (context) => loadAvailability(scope, resource, context),
      });
      if (!mounted.current || current !== generation.current) return;
      setBase(result);
      setPeriodId(defaultPeriod(result.records));
      setRevision((value) => value + 1);
      setNotice("ready");
    } catch {
      if (mounted.current && current === generation.current) setNotice("read-error");
    } finally {
      if (mounted.current && current === generation.current) setBusy(false);
    }
  }
  const firstActive = [
    ...instructors.filter((item) => item.active).map((item) => item.id),
    ...rooms.filter((item) => item.active).map((item) => `room:${item.id}`),
  ][0];
  const openFirst = useEffectEvent(() => {
    if (firstActive) void selectResource(firstActive);
  });
  useEffect(() => {
    if (resourceKey || !firstActive) return;
    const frame = requestAnimationFrame(() => openFirst());
    return () => cancelAnimationFrame(frame);
  }, [resourceKey, firstActive]);
  async function finishRead(discard = false) {
    const current = generation.current;
    const resource = pending.current?.resource ?? base?.resource;
    if (!resource) throw new Error("STUDIO_UNAVAILABLE");
    const next = await loadAvailability(scope, resource);
    if (!discard && accepted.current.some((id) => !next.records.some((item) => item.id === id)))
      throw new Error("STUDIO_UNAVAILABLE");
    await onRefresh();
    if (!mounted.current || current !== generation.current) return;
    setBase(next);
    const wanted = discard ? periodId : targetPeriod.current;
    setPeriodId(
      next.records.some((item) => availabilityPeriod(item) === wanted)
        ? wanted
        : defaultPeriod(next.records),
    );
    setRevision((value) => value + 1);
    clearWriteProgress();
    setNotice(discard ? "ready" : "saved");
    requestAnimationFrame(() => errorSummary.current?.focus());
  }
  async function write(draft?: AvailabilityDraft) {
    if (lock.current || (!draft && !pending.current)) return;
    let intent = pending.current;
    if (draft) {
      if (!base || !editable) return;
      try {
        intent = availabilityIntent(base, periodId, draft);
      } catch (error) {
        setNotice(
          error instanceof Error && error.message === "AVAILABILITY_REMOVE_UNSUPPORTED"
            ? "remove-unsupported"
            : "invalid",
        );
        requestAnimationFrame(() => errorSummary.current?.focus());
        return;
      }
      targetPeriod.current = availabilityDraftPeriod(draft);
      nextStep.current = 0;
      accepted.current = [];
      pending.current = intent;
      setProgress({ done: 0, total: intent.steps.length });
      setNotice("ready");
    }
    if (!intent) return;
    lock.current = true;
    setBusy(true);
    setMutating(true);
    // Whatever this write returns, the hours read before it are no longer current.
    void queries.invalidateQueries({ queryKey: cacheKey(intent.resource), refetchType: "none" });
    try {
      for (; nextStep.current < intent.steps.length;) {
        if (!mounted.current) return;
        const id = await saveAvailabilityStep(intent, nextStep.current);
        accepted.current.push(id);
        nextStep.current += 1;
        if (mounted.current) setProgress({ done: nextStep.current, total: intent.steps.length });
      }
      await finishRead();
    } catch (error) {
      if (!mounted.current) return;
      if (nextStep.current === intent.steps.length) setNotice("saved-unread");
      else if (
        (error instanceof BackendError &&
          error.code !== "TRANSPORT_ERROR" &&
          (!error.retryable || error.code === "VERSION_CONFLICT")) ||
        (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message))
      ) {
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
    if (!base) {
      await selectResource(resourceKey);
      return;
    }
    lock.current = true;
    setBusy(true);
    const wasAcknowledged = notice === "saved-unread";
    try {
      await finishRead(!wasAcknowledged);
    } catch {
      if (mounted.current) setNotice(wasAcknowledged ? "saved-unread" : "read-error");
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  const message = !resourceKey
    ? undefined
    : notice === "loading"
      ? t(($) => $.studio.loading)
      : notice === "read-error"
        ? t(($) => $.studio.resourceReadError)
        : notice === "invalid"
          ? t(($) => $.studio.availabilityInvalid)
          : notice === "remove-unsupported"
            ? t(($) => $.studio.availabilityRemoveUnsupported)
            : notice === "unknown"
              ? t(($) => $.studio.resourceUnknown)
              : notice === "conflict"
                ? t(($) => $.studio.availabilityConflict)
                : notice === "rejected"
                  ? t(($) => $.studio.availabilityRejected)
                  : notice === "saved-unread"
                    ? t(($) => $.studio.availabilitySavedUnread)
                    : !rows?.length
                      ? selected?.resource.kind === "person"
                        ? t(($) => $.studio.availabilityAllDay)
                        : t(($) => $.studio.noAvailabilityRules)
                      : undefined;
  const canReload = ["read-error", "rejected", "conflict", "saved-unread"].includes(notice);
  return (
    <>
      <AvailabilityPanel
        key={`${resourceKey}:${periodId}:${revision}`}
        selectedResourceKey={resourceKey}
        instructors={instructors}
        rooms={rooms}
        baseline={baseline}
        readOnly={!editable}
        locked={preventLeave || busy}
        loading={busy}
        reading={notice === "loading"}
        pending={mutating}
        valuesKnown={valuesKnown}
        onDirtyChange={setDirty}
        onSelectResource={(id) => {
          void selectResource(id);
        }}
        onSave={(draft) => {
          void write(draft);
        }}
        notice={
          notice === "read-error" || (rows?.length === 0 && notice === "ready")
            ? message
            : undefined
        }
        periodControl={
          <>
            {(base || notice === "loading") && (
              <div className="flex items-center gap-2 px-5 pb-3">
                <DropdownMenuTrigger>
                  <Button
                    variant="outline"
                    size="sm"
                    className="max-[560px]:px-1.5 max-[560px]:text-xs"
                    isDisabled={periodActionsDisabled}
                  >
                    {t(($) => $.studio.availabilityPeriodActions)}
                  </Button>
                  <DropdownMenu aria-label={t(($) => $.studio.availabilityPeriodActions)}>
                    {periods.map((period) => {
                      const [from, until] = JSON.parse(period) as [string, string | null];
                      return (
                        <DropdownMenuItem
                          key={period}
                          id={period}
                          onAction={() => {
                            setPeriodId(period);
                            setNotice("ready");
                          }}
                        >
                          {formatAvailabilityPeriod(t, from, until)}
                        </DropdownMenuItem>
                      );
                    })}
                    <DropdownMenuItem id="new" onAction={() => setPeriodDialogOpen(true)}>
                      {t(($) => $.studio.newAvailabilityPeriod)}
                    </DropdownMenuItem>
                  </DropdownMenu>
                </DropdownMenuTrigger>
                <span
                  className="hidden text-xs text-muted-foreground sm:block"
                  data-slot="availability-period-summary"
                >
                  {periodLabel}
                </span>
                {original.length > 0 && (
                  <AvailabilityRetireMenu
                    disabled={!editable || dirty || preventLeave}
                    records={original.map((item) => ({
                      id: item.id,
                      label: formatAvailabilityHours(
                        t,
                        item.rule,
                        t(($) => $.studio.unavailableResource),
                      ),
                    }))}
                    onSelect={setRetiringId}
                  />
                )}
              </div>
            )}
            {(canReload || notice === "unknown") && (
              <div className="px-5 pb-3">
                {canReload && (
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
                )}
                {notice === "unknown" && (
                  <Button
                    variant="outline"
                    isDisabled={busy}
                    onPress={() => {
                      void write();
                    }}
                  >
                    {t(($) => $.studio.retrySameRequest)}
                  </Button>
                )}
              </div>
            )}
          </>
        }
        footerContent={
          <div
            ref={errorSummary}
            tabIndex={-1}
            className="max-w-full focus-visible:outline-2 focus-visible:outline-ring"
            role="status"
          >
            {[
              "invalid",
              "remove-unsupported",
              "conflict",
              "rejected",
              "unknown",
              "saved-unread",
            ].includes(notice) && <p className="text-sm">{message}</p>}
            {progress.total > 0 && (
              <Alert>
                <AlertDescription>
                  {t(($) => $.studio.availabilityProgress, progress)}
                </AlertDescription>
              </Alert>
            )}
          </div>
        }
      />
      {periodDialogOpen && (
        <AvailabilityPeriodDialog
          initial={newPeriod ?? defaultDates}
          onClose={() => setPeriodDialogOpen(false)}
          onApply={(dates) => {
            const period = availabilityDraftPeriod(dates);
            setNewPeriod(dates);
            setPeriodId(periods.includes(period) ? period : "new");
            setRevision((value) => value + 1);
            setNotice("ready");
            setPeriodDialogOpen(false);
          }}
        />
      )}
      {retiringId && base && selected && (
        <ResourceLifecycleController
          key={`${scope.accountId}:${resourceKey}:${retiringId}`}
          scope={scope}
          selection={{
            kind: "rule",
            id: retiringId,
            resource: { ...base.resource },
            label: selected.name,
          }}
          timezone={timezone}
          onClose={() => setRetiringId(undefined)}
          onLockChange={onLockChange}
          onRefresh={async () => {
            await finishRead(true);
          }}
        />
      )}
    </>
  );
}
