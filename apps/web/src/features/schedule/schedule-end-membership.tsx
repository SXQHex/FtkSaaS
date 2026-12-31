import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import { Field, FieldLabel } from "@ftksaas/ui/components/field";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
import { FactList } from "../../components/fact-list";
import { MemberStateDialog } from "../../components/member-action-sheet";
import { ReadRetryButton } from "../../components/read-retry-button";
import { useCompletion } from "../../lib/completion-notice";
import type { ClientScope } from "../../lib/scoped-backend";
import { invalidateMemberReservationViews } from "../member-reservations/member-reservations-query";
import { useMemberCommand } from "../member-profile/use-member-command";
import { CommandRecovery } from "./command-recovery";
import {
  membershipIntent,
  previewMembership,
  readMembershipReceipt,
  readMembershipResult,
  sameMembershipOutcome,
  writeMembership,
  type MembershipIntent,
} from "./group-membership";
import { membershipEffects } from "./schedule-presentation";

/** Haftalık üyeliği seçilen seanstan itibaren bitirir; tek haftanın iptali Seans Detayı'ndadır. */
export function EndMembership({
  scope,
  session,
  timezone,
  person,
  onClose,
  onLockChange,
  onAccessLost,
  onRefresh,
}: {
  scope: ClientScope;
  session: MembershipIntent["session"];
  timezone: string;
  person: { id: string; name: string };
  onClose: () => void;
  onLockChange: (locked: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
  onRefresh: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const queries = useQueryClient();
  const [reason, setReason] = useState("");
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const change = (text: string) => ({
    action: "remove" as const,
    personId: person.id,
    notify,
    reason: text,
  });
  // Gerekçe sonucu değiştirmez; etki gerekçe yazılmadan gösterilir, onayda gerçek gerekçeyle yeniden alınır.
  const preview = useQuery({
    queryKey: ["schedule-membership-preview", scope, session.id, person.id, "remove"],
    queryFn: ({ signal }) =>
      previewMembership(scope, session.id, change(t(($) => $.schedule.effect)), {
        client: queries,
        signal,
      }),
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const command = useMemberCommand({
    write: writeMembership,
    readReceipt: readMembershipReceipt,
    readResult: readMembershipResult,
    onAccessLost,
    onRefresh: async (_, assertCurrent) => {
      await invalidateMemberReservationViews(queries, scope, person.id);
      assertCurrent();
      await onRefresh();
    },
  });
  const locked = busy || command.locked;
  async function confirm() {
    if (!preview.data || locked || !reason.trim()) return;
    setBusy(true);
    onLockChange(true);
    setError(undefined);
    try {
      const fresh = await previewMembership(scope, session.id, change(reason));
      if (!sameMembershipOutcome(preview.data, fresh)) {
        await preview.refetch();
        setError(t(($) => $.scheduleRoster.weekly.changed));
        return;
      }
      command.reset();
      await command.start(membershipIntent(scope, session, person.name, fresh));
    } catch (failure) {
      if (!onAccessLost(failure)) setError(t(($) => $.scheduleRoster.weekly.previewError));
    } finally {
      setBusy(false);
      onLockChange(false);
    }
  }
  useCompletion(
    command.state === "saved"
      ? t(($) => $.scheduleRoster.weekly.ended, { name: person.name })
      : undefined,
    onClose,
  );
  return (
    <MemberStateDialog
      action="endMembership"
      name={person.name}
      reason={reason}
      pending={locked}
      busy={busy || command.busy}
      readOnly={command.state === "saved"}
      onReason={setReason}
      onClose={onClose}
      onConfirm={preview.data && !preview.isFetching ? () => void confirm() : undefined}
      notice={
        <>
          {preview.data ? (
            <FactList
              facts={membershipEffects(preview.data.series_membership, person.name, timezone, t)}
            />
          ) : preview.isError ? (
            <div className="flex items-center gap-1 text-sm text-muted-foreground">
              <p role="alert">{t(($) => $.scheduleRoster.weekly.previewError)}</p>
              <ReadRetryButton onPress={() => void preview.refetch()} />
            </div>
          ) : (
            <Skeleton className="h-24 w-full" />
          )}
          <p className="text-sm text-muted-foreground">
            {t(($) => $.scheduleRoster.weekly.singleHint)}
          </p>
          <Field orientation="horizontal">
            <Checkbox
              id="membership-end-notify"
              isSelected={notify}
              isDisabled={locked}
              onChange={setNotify}
            />
            <FieldLabel htmlFor="membership-end-notify">
              {t(($) => $.scheduleRoster.weekly.notify)}
            </FieldLabel>
          </Field>
          <CommandRecovery command={command} />
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </>
      }
    />
  );
}
