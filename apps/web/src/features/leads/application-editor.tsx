import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { useEffect, useRef, useState } from "react";
import { useForm, useStore } from "@tanstack/react-form";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker, useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import type { ClientScope } from "../../lib/scoped-backend";
import type { PersonSummary } from "@ftksaas/api-contracts";
import { BackendError, keepsReadContent, temporaryReadRetry } from "../../lib/backend";
import { invalidateCachedFamilies, readIntoCurrentQuery } from "../../lib/cache-invalidation";
import { readPerson } from "../people/people";
import { invalidatePeoplePages } from "../people/people-query";
import { useMemberCommand } from "../member-profile/use-member-command";
import { useCompletion } from "@/lib/completion-notice";
import { readApplicationsPage } from "./leads-read";
import { applicationDetailFamilies } from "./leads-query";
import {
  applicationReviewIntent,
  writeLeadIntent,
  readLeadReceipt,
  readLeadResult,
} from "./leads-command";
import { ApplicationReviewSheet } from "./application-review-sheet";
import { LeadPersonPicker } from "./lead-person-picker";
import { LeadCommandNotice } from "./lead-command-notice";
import { FollowupSummaryList } from "@/components/followup-summary-list";
import { SectionLoading } from "@/components/section-loading";
import { UnreadRow } from "@/components/unread-row";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import { ItemGroup, Item, ItemContent, ItemTitle, ItemActions } from "@ftksaas/ui/components/item";

const applicationReviewSchema = z.object({
  action: z.enum(["match_existing", "create_candidate", "close"]),
});
type ApplicationReviewDraft = z.infer<typeof applicationReviewSchema>;

export function ApplicationEditor({
  scope,
  id,
  canReview,
  timeZone,
  onClose,
  onSaved,
  onLockChange,
}: {
  scope: ClientScope;
  id: string;
  canReview: boolean;
  timeZone?: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onLockChange: (locked: boolean) => void;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation(),
    router = useRouter(),
    queries = useQueryClient(),
    [person, setPerson] = useState<PersonSummary | null>(null),
    [preparing, setPreparing] = useState(false),
    [error, setError] = useState("");
  const executing = useRef(false),
    errorRef = useRef<HTMLDivElement>(null);
  const form = useForm({
    defaultValues: { action: "match_existing" } as ApplicationReviewDraft,
    validators: { onSubmit: applicationReviewSchema },
    onSubmit: ({ value }) => submit(value),
  });
  const { action } = useStore(form.store, (state) => state.values);
  const key = ["lead-application", scope.accountId, scope.orgId, scope.centerId, id];
  const query = useQuery({
    queryKey: key,
    queryFn: (context) => readApplicationsPage(scope, undefined, id, undefined, context),
    ...temporaryReadRetry,
  });
  const before =
    keepsReadContent(query) && query.data?.items.length === 1 ? query.data.items[0] : undefined;
  const command = useMemberCommand({
    write: writeLeadIntent,
    readReceipt: readLeadReceipt,
    readResult: (intent: Parameters<typeof readLeadResult>[0], primary) =>
      readIntoCurrentQuery(
        queries,
        key,
        async () => {
          const result = await readLeadResult(intent, primary);
          if (result.kind !== "application") throw Error("APPLICATION_RESULT_MISMATCH");
          return result;
        },
        (result) => result.page,
      ),
    onRefresh: async (result, assertCurrent) => {
      const business = ["business-applications", scope.accountId, scope.orgId];
      await invalidateCachedFamilies(
        queries,
        [business, ...applicationDetailFamilies(queries, scope, id, scope.centerId)],
        [business],
      );
      if (result.kind === "application" && result.createdCandidate)
        await invalidatePeoplePages(queries, scope);
      assertCurrent();
      await onSaved();
    },
    onAccessLost: (error) => {
      const lost =
        (error instanceof Error && ["ACCOUNT_CHANGED", "AUTH_REQUIRED"].includes(error.message)) ||
        (error instanceof BackendError &&
          ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(error.code));
      if (lost) void router.invalidate();
      return lost;
    },
  });
  const locked = preparing || command.locked;
  useBlocker({
    shouldBlockFn: () => executing.current,
    enableBeforeUnload: preparing,
    disabled: !preparing,
  });
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  useCompletion(
    command.state === "saved" ? t(($) => $.leads.completed.applications[action]) : undefined,
    onClose,
  );
  function fail(message: string) {
    setError(message);
    requestAnimationFrame(() => errorRef.current?.focus());
  }
  async function submit({ action }: ApplicationReviewDraft) {
    if (executing.current || !before || query.isError || !canReview || command.state !== "ready")
      return;
    executing.current = true;
    setPreparing(true);
    setError("");
    try {
      if (action === "match_existing" && !person) {
        fail(t(($) => $.leads.personRequired));
        return;
      }
      await command.start(await applicationReviewIntent(scope, before, action, person?.id));
    } catch (error) {
      fail(
        t(($) =>
          error instanceof BackendError && error.code === "VERSION_CONFLICT"
            ? $.leads.sourceChanged
            : $.leads.validationFailed,
        ),
      );
    } finally {
      executing.current = false;
      setPreparing(false);
    }
  }
  const intake = before?.values.contact_intake ?? before?.values.intake;
  const date = displayDateTime({
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  });
  const receivedAt = before?.values.received_at;
  return (
    <ApplicationReviewSheet
      name={intake?.display_name ?? before?.values.contact ?? t(($) => $.leads.applicant)}
      received={
        receivedAt &&
        t(($) => $.leads.applicationReceivedAt, { date: date.format(new Date(receivedAt)) })
      }
      action={action}
      onAction={(value) => {
        if (value !== "assign_center") {
          form.setFieldValue("action", value);
        }
      }}
      centers={[]}
      center=""
      onCenter={() => {}}
      disabled={locked}
      pending={preparing || command.busy}
      readOnly={
        !command.busy && (!canReview || command.state !== "ready" || before?.state !== "pending")
      }
      onClose={() => {
        if (!locked) onClose();
      }}
      onSubmit={
        before && !query.isError && canReview && command.state === "ready"
          ? () => void form.handleSubmit()
          : undefined
      }
      content={
        <div className="flex flex-col gap-3">
          {query.isPending && <SectionLoading label={t(($) => $.leads.loading)} />}
          {!query.isPending && (query.isError || !before) && (
            <UnreadRow isDisabled={locked || query.isFetching} onRetry={() => void query.refetch()}>
              {!before && t(($) => $.leads.applicationReadFailed)}
            </UnreadRow>
          )}
          {!canReview && <p>{t(($) => $.leads.notAllowed)}</p>}
          {intake && (
            <FollowupSummaryList
              emphasizeValue
              entries={[
                { id: "email", label: t(($) => $.auth.email), value: intake.email ?? "—" },
                {
                  id: "phone",
                  label: t(($) => $.profile.contactPhone),
                  value: intake.phone ?? "—",
                },
                {
                  id: "interest",
                  label: t(($) => $.leads.applicationInterest),
                  value: intake.interest ?? "—",
                },
                {
                  id: "message",
                  label: t(($) => $.leads.applicationMessage),
                  value: intake.message ? t(($) => $.leads.applicationMessageReceived) : "—",
                  detail: intake.message,
                },
                ...(intake.consents.length
                  ? intake.consents.map((evidence, index) => ({
                      id: `consent-${index}`,
                      label: t(($) => $.leads.applicationConsent.proof),
                      value: t(($) =>
                        evidence.accepted
                          ? $.leads.applicationConsent.accepted
                          : $.leads.applicationConsent.declined,
                      ),
                      detail: t(($) => $.leads.applicationConsent.recorded, {
                        date: date.format(new Date(evidence.occurred_at)),
                        version: evidence.version,
                        purpose: evidence.purpose,
                      }),
                    }))
                  : [
                      {
                        id: "consent",
                        label: t(($) => $.leads.applicationConsent.proof),
                        value: t(($) => $.leads.noConsent),
                      },
                    ]),
              ]}
            />
          )}
          {before && (
            <>
              <h3 className="font-medium">{t(($) => $.leads.matches)}</h3>
              {before.values.phone_matches_truncated && <p>{t(($) => $.leads.matchesTruncated)}</p>}
              <ItemGroup>
                {before.values.phone_matches?.map((match) => (
                  <Item key={match.person_id} role="listitem" size="xs">
                    <ItemContent>
                      <ItemTitle>{match.display_name}</ItemTitle>
                    </ItemContent>
                    <ItemActions>
                      <Button
                        variant="outline"
                        size="sm"
                        isDisabled={locked || !canReview || command.state !== "ready"}
                        onPress={() => {
                          setPreparing(true);
                          void readPerson(scope, match.person_id)
                            .then(setPerson)
                            .catch(() => fail(t(($) => $.leads.peopleReadFailed)))
                            .finally(() => setPreparing(false));
                        }}
                      >
                        {t(($) => $.leads.choose)}
                      </Button>
                    </ItemActions>
                  </Item>
                ))}
              </ItemGroup>
              {!before.values.phone_matches?.length && (
                <p className="text-sm text-muted-foreground">{t(($) => $.leads.noMatches)}</p>
              )}
            </>
          )}
        </div>
      }
      personPicker={
        <LeadPersonPicker
          scope={scope}
          selected={person}
          onSelect={setPerson}
          disabled={locked || !canReview || command.state !== "ready"}
        />
      }
      recovery={
        <>
          {error && (
            <Alert variant="destructive" tabIndex={-1} ref={errorRef}>
              <AlertDescription>
                {error}{" "}
                <Button
                  variant="outline"
                  size="sm"
                  isDisabled={locked}
                  onPress={() => {
                    setPreparing(true);
                    void query
                      .refetch()
                      .then((result) => {
                        if (!result.isError) {
                          command.reset();
                          setError("");
                        }
                      })
                      .finally(() => setPreparing(false));
                  }}
                >
                  {t(($) => $.leads.reload)}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          <LeadCommandNotice
            command={command}
            onReload={() => {
              setPreparing(true);
              void query
                .refetch()
                .then((result) => {
                  if (!result.isError) {
                    command.reset();
                    setError("");
                  }
                })
                .finally(() => setPreparing(false));
            }}
          />
        </>
      }
    />
  );
}
