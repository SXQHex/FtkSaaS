import { useEffect, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { Preview, TrackingDirectoryItem } from "@ftksaas/api-contracts";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import {
  Sheet,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@ftksaas/ui/components/sheet";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
import { invalidateCachedFamilies } from "../../lib/cache-invalidation";
import { formatMinorAmount } from "../../lib/money";
import type { ClientScope } from "../../lib/scoped-backend";
import { EventCommandNotice } from "../events/event-command-notice";
import { useMemberCommand } from "../member-profile/use-member-command";
import { scheduleCacheKeys, sessionScheduleFamilies } from "../schedule/schedule-cache";
import {
  readScheduleReceipt,
  readScheduleResult,
  scheduleApplyIntent,
  writeSchedule,
} from "../schedule/schedule-command";
import { readScheduleSession } from "../schedule/schedule-read";
import { sessionDetailKeys } from "../session-detail/session-detail-query";
import { auditLabels } from "./audit-labels";
import { readOwnPreview } from "./audit-read";
import { readChangeRecipients } from "./audit-subject";
import { shortCode } from "./audit-text";
import { sessionChangeTime, useRemaining } from "./audit-time";

interface ImpactRow {
  id: string;
  title: string;
  value: string;
  hint?: string;
}

export function AuditPreviewSheet({
  scope,
  item,
  timezone,
  onClose,
  onLockChange,
  onAccessLost,
  onSaved,
}: {
  scope: ClientScope;
  item: TrackingDirectoryItem & { expires_at: string };
  timezone: string;
  onClose: () => void;
  onLockChange: (value: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const queries = useQueryClient();
  const labels = auditLabels(t);
  const remaining = useRemaining(item.expires_at);
  const preview = useQuery({
    queryKey: ["audit-preview", scope, item.id],
    queryFn: (context) => readOwnPreview(scope, item.id, context),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const data = preview.isError ? undefined : preview.data;
  const change = item.operation === "session_change_preview_v1" ? data?.sessions : undefined;
  const firstChange = change?.[0];
  // The preview carries only session ids; the name and current time come from the session itself.
  const session = useQuery({
    queryKey: ["audit-preview", scope, item.id, "session", firstChange?.session_id],
    queryFn: (context) =>
      readScheduleSession(scope, firstChange!.session_id, true, context, {
        include_title: true,
        include_person_display_names: true,
      }),
    enabled: !!firstChange,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const recipients = useQuery({
    queryKey: ["audit-preview", scope, item.id, "recipients"],
    queryFn: (context) =>
      readChangeRecipients(
        scope,
        change!.map((row) => row.session_id),
        context,
      ),
    enabled: !!firstChange,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const current = session.isError ? undefined : session.data;
  const command = useMemberCommand({
    write: writeSchedule,
    readReceipt: readScheduleReceipt,
    readResult: readScheduleResult,
    onAccessLost,
    onRefresh: async () => {
      await invalidateCachedFamilies(queries, [
        ...sessionScheduleFamilies(scope),
        sessionDetailKeys.center(scope),
        scheduleCacheKeys.instructorSession(scope),
      ]);
      onSaved();
    },
  });
  const { locked } = command;
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);

  // Bildirim ve onay koşulları işlemin kendi ekranında kalır; burada yalnız seans değişikliği uygulanır.
  const applicable = !!change?.length;
  const settled = !firstChange || (!session.isPending && !recipients.isPending);
  const canApply =
    applicable &&
    settled &&
    !data?.blockers.length &&
    !remaining.ended &&
    !locked &&
    !command.unavailable &&
    command.state === "ready";

  function apply(source: Preview) {
    if (!canApply) return;
    void command.start(
      scheduleApplyIntent({ scope, operation: "session_change_apply_v1", preview: source }),
    );
  }

  /** Kaynak salonu ve eğitmenleri denetler; hepsinin adı biliniyorsa adlarıyla yazılır. */
  function freeHint() {
    const room = firstChange?.resources.find(({ kind }) => kind === "room")?.id;
    const names = [
      ...(room ? [current?.room_labels?.find((label) => label.room_id === room)?.name] : []),
      ...(firstChange?.assignments.map(
        ({ person_id }) =>
          current?.person_labels?.find((label) => label.person_id === person_id)?.name,
      ) ?? []),
    ];
    const known = names.filter((name) => name !== undefined);
    return change?.length === 1 && known.length && known.length === names.length
      ? t(($) => $.audit.previewFreeHint, {
          names: new Intl.ListFormat("tr-TR", { type: "conjunction" }).format(known),
        })
      : t(($) => $.audit.previewFreeAnyHint);
  }

  function impact(source: Preview): ImpactRow[] {
    const rows: ImpactRow[] = [];
    if (firstChange && change) {
      const roomId = firstChange.resources.find(({ kind }) => kind === "room")?.id;
      const room = current?.room_labels?.find((label) => label.room_id === roomId)?.name;
      rows.push({
        id: "session",
        title: t(($) => $.audit.previewSession),
        value:
          change.length > 1
            ? change.length.toLocaleString("tr-TR")
            : (current?.title ?? change.length.toLocaleString("tr-TR")),
        hint: [sessionChangeTime(current, firstChange.interval.starts_at, timezone), room]
          .filter(Boolean)
          .join(", "),
      });
      const count = recipients.isError ? undefined : recipients.data;
      rows.push({
        id: "notify",
        title: t(($) => $.audit.previewNotify),
        value:
          count === undefined
            ? "—"
            : count
              ? t(($) => $.audit.previewRecipients, { count })
              : t(($) => $.audit.previewNotifyNone),
        hint:
          count === undefined
            ? t(($) => $.audit.previewNotifyUnread)
            : count
              ? t(($) => $.audit.previewNotifyHint)
              : t(($) => $.audit.previewNotifyNoneHint),
      });
    } else
      for (const [index, effect] of source.effects.entries())
        rows.push({
          id: `effect:${index}`,
          title: labels.subject(effect.entity.type),
          value:
            effect.amount_minor != null && effect.currency
              ? formatMinorAmount(effect.amount_minor, effect.currency)
              : effect.quantity != null
                ? effect.quantity.toLocaleString("tr-TR")
                : t(($) => $.schedule.effects[effect.action]),
          hint: [
            effect.amount_minor != null || effect.quantity != null
              ? t(($) => $.schedule.effects[effect.action])
              : undefined,
            effect.reason,
          ]
            .filter(Boolean)
            .join(" · "),
        });
    const conflict = source.blockers.some(({ code }) => code === "RESOURCE_CONFLICT");
    for (const [index, blocker] of source.blockers.entries())
      if (blocker.code !== "RESOURCE_CONFLICT" || !firstChange)
        rows.push({
          id: `blocker:${index}`,
          title: t(($) => $.audit.previewBlocked),
          value: labels.error(blocker.code),
        });
    if (firstChange && (conflict || !source.blockers.length))
      rows.push({
        id: "conflict",
        title: t(($) => $.audit.previewConflict),
        value: conflict
          ? t(($) => $.audit.previewHasConflict)
          : t(($) => $.audit.previewNoConflict),
        hint: conflict ? t(($) => $.audit.previewConflictHint) : freeHint(),
      });
    return rows;
  }

  let body: ReactNode;
  if (preview.isError || remaining.ended)
    body = (
      <Alert variant="destructive">
        <AlertDescription>{t(($) => $.audit.previewUnread)}</AlertDescription>
      </Alert>
    );
  else if (!data || !settled)
    body = (
      <div role="status" className="grid gap-3">
        <span className="sr-only">{t(($) => $.audit.loading)}</span>
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </div>
    );
  else {
    const rows = impact(data);
    body = (
      <>
        {rows.length ? (
          <ul className="mt-2 rounded-[0.625rem] border">
            {rows.map((row) => (
              <li key={row.id} className="border-t px-3 py-2.5 first:border-t-0">
                <div className="flex items-baseline justify-between gap-3">
                  <span>{row.title}</span>
                  <b className="text-right font-bold tabular-nums wrap-anywhere">{row.value}</b>
                </div>
                {row.hint && (
                  <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">{row.hint}</p>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">{t(($) => $.audit.previewEffectEmpty)}</p>
        )}
        <p role="note" className="mt-2 text-xs leading-normal text-muted-foreground">
          {t(($) => (applicable ? $.audit.previewOnce : $.audit.previewElsewhere))}
        </p>
      </>
    );
  }
  return (
    <Sheet
      isOpen
      onOpenChange={(open) => {
        if (!open && !locked) onClose();
      }}
      isDismissable={!locked}
      isKeyboardDismissDisabled={locked}
      showCloseButton={!locked}
      className="**:data-[slot=sheet-close]:right-5"
      closeButtonStyle="ghost"
      closeLabel={t(($) => $.audit.close)}
    >
      <SheetHeader className="pe-16">
        <SheetTitle className="leading-[1.4] tracking-[-0.01em]">
          {t(($) => $.audit.previewTitle)}
        </SheetTitle>
        <SheetDescription className="leading-normal tabular-nums">
          {t(($) => $.audit.previewValidity, {
            code: t(($) => $.audit.operationCode, { code: shortCode(item.id) }),
            time: remaining.text,
          })}
        </SheetDescription>
      </SheetHeader>
      <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-5 py-4 leading-normal">
        {command.state === "ready" ? (
          body
        ) : (
          <EventCommandNotice
            command={command}
            onReload={() => {
              onSaved();
              onClose();
            }}
          />
        )}
      </div>
      <SheetFooter>
        <Button
          variant="outline-subtle"
          className="rounded-md px-4"
          isDisabled={locked}
          onPress={onClose}
        >
          {t(($) => $.audit.close)}
        </Button>
        {applicable && data && (
          <Button className="rounded-md px-4" isDisabled={!canApply} onPress={() => apply(data)}>
            {t(($) => $.audit.previewApply)}
          </Button>
        )}
      </SheetFooter>
    </Sheet>
  );
}
