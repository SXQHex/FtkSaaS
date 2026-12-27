import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { BackendError } from "../../lib/backend";
import type { ClientScope } from "../../lib/scoped-backend";
import { formatMinorAmount } from "../../lib/money";
import { useInstructorScope } from "./use-instructor-scope";
import {
  instructorEarningMonths,
  readInstructorEarningPage,
  readInstructorAccount,
} from "./instructor-earnings-read";
import { AgreementDocumentSheet } from "./agreement-document-sheet";
import type { AgreementDocumentBinding } from "./agreement-document";
import { InstructorEarningsView } from "./instructor-earnings-view";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Pagination, PaginationContent, PaginationItem } from "@ftksaas/ui/components/pagination";
import { FieldSet } from "@ftksaas/ui/components/field";
import { AgreementTermsFields } from "../studio/agreement-terms-fields";
import { termsDraft } from "../studio/agreement";
import type { AgreementVersionView } from "@ftksaas/api-contracts";

const durationFormat = (unit: "minute" | "second") =>
  new Intl.NumberFormat("tr-TR", { style: "unit", unit, maximumFractionDigits: 6 });
const minutes = durationFormat("minute");
const seconds = durationFormat("second");
const countFormat = new Intl.NumberFormat("tr-TR");

export function InstructorEarningsContent({
  scope,
  onLockChange,
  preservePending = false,
}: {
  scope: ClientScope;
  onLockChange: (value: boolean) => void;
  preservePending?: boolean;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation(),
    router = useRouter();
  const { workspace, center, identity, self } = useInstructorScope(scope, preservePending);
  const [locked, setLocked] = useState(false);
  const [openDocument, setOpenDocument] = useState<{
    personId: string;
    agreement: AgreementDocumentBinding["agreement"];
  }>();
  const [documentAccessLost, setDocumentAccessLost] = useState(false);
  const loseDocumentAccess = useCallback(
    (cause: unknown) => {
      if (
        (cause instanceof BackendError &&
          ["AUTH_REQUIRED", "SESSION_REVOKED", "FORBIDDEN"].includes(cause.code)) ||
        (cause instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(cause.message))
      ) {
        setDocumentAccessLost(true);
        void router.invalidate();
        return true;
      }
      return false;
    },
    [router],
  );
  const closeDocument = useCallback(() => {
    setOpenDocument(undefined);
    onLockChange(false);
  }, [onLockChange]);
  const personId = self?.instructor ? identity?.person_id : undefined;
  const scopeReady = !!center && !!personId && !workspace.isError;
  const keepDocument =
    !documentAccessLost &&
    (workspace.isPending || (scopeReady && openDocument?.personId === personId));
  if (openDocument && !keepDocument) setOpenDocument(undefined);
  useEffect(() => {
    if (!openDocument) onLockChange(false);
  }, [openDocument, onLockChange]);
  const documentSheet = openDocument && keepDocument && (
    <AgreementDocumentSheet
      binding={{ scope, agreement: openDocument.agreement }}
      scopeReady={scopeReady}
      onLockChange={setLocked}
      onAccessLost={loseDocumentAccess}
      onClose={closeDocument}
    />
  );
  const [now] = useState(() => new Date().toISOString());
  const [selected, setSelected] = useState("all");
  const [agreementId, setAgreementId] = useState("");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [tab, setTab] = useState<"lines" | "payments">("lines");
  const months = useQuery({
    queryKey: ["instructor-earning-months", center?.timezone, now],
    queryFn: () => instructorEarningMonths(center!.timezone, now),
    enabled: Boolean(center && personId),
    retry: false,
  });
  const period =
    selected === "all"
      ? undefined
      : (months.data?.find((row) => row.id === selected) ?? months.data?.[0]);
  const [agreementCursors, setAgreementCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors.at(-1);
  const query = useQuery({
    queryKey: [
      "instructor-earning-page",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      personId,
      selected === "all" ? "all" : period?.id,
      tab === "lines" ? cursor : undefined,
    ],
    queryFn: (readContext) =>
      readInstructorEarningPage(
        scope,
        personId!,
        period?.interval,
        tab === "lines" ? cursor : undefined,
        readContext,
      ),
    enabled: Boolean(center && personId && (period || selected === "all") && tab === "lines"),
    retry: false,
  });
  const payments = useQuery({
    queryKey: [
      "instructor-account-payments",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      personId,
      selected === "all" ? "all" : period?.id,
      tab === "payments" ? cursor : undefined,
    ],
    queryFn: (readContext) =>
      readInstructorAccount(
        scope,
        personId!,
        "payments",
        period?.interval,
        tab === "payments" ? cursor : undefined,
        readContext,
      ),
    enabled: Boolean(center && personId && (period || selected === "all")),
    retry: false,
  });
  const agreements = useQuery({
    queryKey: [
      "instructor-account-agreements",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      personId,
      agreementCursors.at(-1),
    ],
    queryFn: (readContext) =>
      readInstructorAccount(
        scope,
        personId!,
        "agreements",
        undefined,
        agreementCursors.at(-1),
        readContext,
      ),
    enabled: Boolean(center && personId),
    retry: false,
  });
  useEffect(() => {
    for (const error of [months.error, query.error, payments.error, agreements.error]) {
      if (
        (error instanceof BackendError &&
          ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(error.code)) ||
        (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message))
      )
        void router.invalidate();
    }
  }, [months.error, query.error, payments.error, agreements.error, router]);
  if (!center || !personId || documentAccessLost)
    return (
      <>
        <div className="space-y-4">
          <h1 className="text-2xl font-semibold">{t(($) => $.instructorEarnings.title)}</h1>
          <Alert variant="destructive">
            <AlertDescription>
              {!center
                ? t(($) => $.instructorToday.chooseScope)
                : t(($) => $.instructorToday.unavailable)}
            </AlertDescription>
          </Alert>
        </div>
        {documentSheet}
      </>
    );
  const rows = !query.isError ? query.data?.items : undefined;
  const date = displayDateTime("tr-TR", {
    dateStyle: "medium",
    timeZone: center.timezone,
  });
  const agreementRows = !agreements.isError ? agreements.data?.agreements : undefined;
  const agreement = agreementRows?.find((row) => row.id === agreementId) ?? agreementRows?.[0];
  const next = tab === "payments" ? payments.data?.next_cursor : query.data?.next_cursor;
  const currentQuery = tab === "payments" ? payments : query;
  const values = !payments.isError ? payments.data?.totals : undefined;
  const metric = (key: "earned_minor" | "paid_minor" | "remaining_minor") =>
    values
      ? values.length
        ? values.map(
            (row) =>
              formatMinorAmount(row[key], row.currency) +
              (key === "remaining_minor" && row.advance_minor && row.advance_minor !== "0"
                ? " · " +
                  t(($) => $.earnings.advance, {
                    amount: formatMinorAmount(row.advance_minor, row.currency),
                  })
                : ""),
          )
        : [t(($) => $.instructorEarnings.emptyTotals)]
      : null;
  const earnings = (
    <InstructorEarningsView
      period={selected === "all" ? "all" : (period?.id ?? "")}
      periods={[
        { id: "all", label: t(($) => $.instructorEarnings.all), disabled: false },
        ...(months.data ?? []),
      ]}
      onPeriod={(value) => {
        setSelected(value);
        setCursors([undefined]);
      }}
      totals={{
        earned: metric("earned_minor"),
        paid: metric("paid_minor"),
        remaining: metric("remaining_minor"),
      }}
      remainingBalance={values?.some((row) => BigInt(row.remaining_minor) > 0n) ?? false}
      loadingTotals={payments.isLoading}
      loadingAgreement={agreements.isLoading}
      loadingRows={currentQuery.isLoading}
      agreement={
        agreements.isError || !agreements.data ? (
          t(($) => $.instructorEarnings.unknownAgreement)
        ) : (
          <div className="flex flex-col gap-3">
            {agreementRows && agreementRows.length > 1 && (
              <NativeSelect
                aria-label={t(($) => $.instructorEarnings.agreement)}
                disabled={locked}
                value={agreement?.id ?? ""}
                onChange={(event) => setAgreementId(event.target.value)}
              >
                {agreementRows.map((row, index) => (
                  <NativeSelectOption key={row.id} value={row.id}>
                    {t(($) => $.instructorEarnings.agreementChoice, {
                      number: index + 1,
                      version: row.version,
                    })}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            )}
            {agreement ? (
              <InstructorAgreementSummary
                key={agreement.id}
                row={agreement}
                timezone={center.timezone}
                onOpenDocument={() => {
                  const { id, person_id, discipline_id, version, format } = agreement;
                  setOpenDocument({
                    personId,
                    agreement: { id, person_id, discipline_id, version, format },
                  });
                  // Keep the same route tree mounted while workspace evidence is reloaded.
                  onLockChange(true);
                }}
              />
            ) : (
              <p>{t(($) => $.instructorEarnings.noAgreement)}</p>
            )}
            {(agreementCursors.length > 1 || agreements.data.next_cursor) && (
              <Pagination
                aria-label={t(($) => $.instructorEarnings.agreement)}
                className="justify-start"
              >
                <PaginationContent>
                  <PaginationItem>
                    <Button
                      variant="outline"
                      size="sm"
                      isDisabled={agreementCursors.length === 1 || agreements.isFetching}
                      onPress={() => setAgreementCursors((old) => old.slice(0, -1))}
                    >
                      {t(($) => $.instructorEarnings.previousAgreements)}
                    </Button>
                  </PaginationItem>
                  <PaginationItem>
                    <Button
                      variant="outline"
                      size="sm"
                      isDisabled={
                        !agreements.data.next_cursor ||
                        agreements.isFetching ||
                        agreementCursors.includes(agreements.data.next_cursor)
                      }
                      onPress={() => {
                        const next = agreements.data?.next_cursor;
                        if (next && !agreementCursors.includes(next))
                          setAgreementCursors((old) => [...old, next]);
                      }}
                    >
                      {t(($) => $.instructorEarnings.moreAgreements)}
                    </Button>
                  </PaginationItem>
                </PaginationContent>
              </Pagination>
            )}
          </div>
        )
      }
      lines={
        rows?.map((row) => {
          const historical = row.session_context;
          const context: string[] = [t(($) => $.instructorEarnings.recordDate)];
          const duration = historical?.scheduled_duration_seconds;
          if (duration != null) {
            context.push(
              t(($) => $.instructorEarnings.scheduledDuration, {
                duration:
                  duration % 60 === 0 ? minutes.format(duration / 60) : seconds.format(duration),
              }),
            );
          }
          if (historical?.attended_count != null)
            context.push(
              t(($) => $.instructorEarnings.historicalAttendance, {
                countText: countFormat.format(historical.attended_count),
              }),
            );
          if (historical?.agreement_version != null)
            context.push(
              t(($) => $.instructorEarnings.historicalAgreementVersion, {
                version: countFormat.format(historical.agreement_version),
              }),
            );
          return {
            id: row.id,
            date: date.format(new Date(row.created_at)),
            session:
              historical?.title?.trim() ||
              (row.session_id
                ? t(($) => $.instructorEarnings.sessionEarning)
                : t(($) => $.instructorEarnings.otherEarning)),
            context,
            basis: t(($) => $.instructorEarnings.sources[row.basis.source]),
            amount: formatMinorAmount(
              (BigInt(row.amount_minor) * (row.direction === "subtract" ? -1n : 1n)).toString(),
              row.currency,
            ),
            state: row.previous_id
              ? t(($) => $.instructorEarnings.correction)
              : BigInt(row.overpaid_minor ?? "0") > 0n
                ? t(($) => $.instructorEarnings.overpaid)
                : BigInt(row.remaining_minor) > 0n
                  ? BigInt(row.paid_minor) > 0n
                    ? t(($) => $.instructorEarnings.partial)
                    : t(($) => $.instructorEarnings.pending)
                  : BigInt(row.paid_minor) > 0n
                    ? t(($) => $.instructorEarnings.paid)
                    : t(($) => $.instructorEarnings.settled),
          };
        }) ?? null
      }
      payments={
        payments.isError || !payments.data
          ? null
          : payments.data.payments.map((row) => ({
              id: row.id,
              date: date.format(new Date(row.occurred_at)),
              operation: row.previous_id
                ? t(($) => $.instructorEarnings.correction)
                : t(($) => $.instructorEarnings.payment),
              current:
                row.net_minor !== undefined && (row.previous_id || row.version > 1)
                  ? t(($) => $.earnings.updated, {
                      amount: formatMinorAmount(row.net_minor, row.currency),
                    })
                  : undefined,
              advance:
                row.advance_minor && row.advance_minor !== "0"
                  ? t(($) => $.earnings.advance, {
                      amount: formatMinorAmount(row.advance_minor, row.currency),
                    })
                  : undefined,
              method: row.method
                ? t(($) => $.instructorEarnings.methods[row.method!])
                : t(($) => $.instructorEarnings.unknownMethod),
              amount: formatMinorAmount(
                (BigInt(row.amount_minor) * (row.direction === "decrease" ? -1n : 1n)).toString(),
                row.currency,
              ),
            }))
      }
      tab={tab}
      onTab={(value) => {
        setTab(value);
        setCursors([undefined]);
      }}
      notice={
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {t(($) => $.instructorEarnings.sourceLimits)}
          </p>
          {values
            ?.filter((row) => BigInt(row.overpaid_minor) > 0n)
            .map((row) => (
              <p key={row.currency}>
                {t(($) => $.instructorEarnings.balanceHint, {
                  amount: formatMinorAmount(row.overpaid_minor, row.currency),
                })}
              </p>
            ))}
          {(months.isError || query.isError || payments.isError || agreements.isError) && (
            <Alert variant="destructive">
              <AlertDescription>{t(($) => $.instructorEarnings.unread)}</AlertDescription>
            </Alert>
          )}
          <Button
            variant="outline"
            isDisabled={
              months.isFetching ||
              currentQuery.isFetching ||
              payments.isFetching ||
              agreements.isFetching
            }
            onPress={() => {
              if (months.isError) void months.refetch();
              else {
                if (tab === "lines") void query.refetch();
                void payments.refetch();
                void agreements.refetch();
              }
            }}
          >
            {t(($) => $.instructorEarnings.retry)}
          </Button>
        </div>
      }
      pagination={
        (cursors.length > 1 || Boolean(next)) && (
          <Pagination aria-label={t(($) => $.instructorEarnings.title)} className="justify-start">
            <PaginationContent>
              <PaginationItem>
                <Button
                  variant="outline"
                  isDisabled={cursors.length === 1 || currentQuery.isFetching}
                  onPress={() => setCursors((old) => old.slice(0, -1))}
                >
                  {t(($) => $.instructorEarnings.previous)}
                </Button>
              </PaginationItem>
              <PaginationItem>
                <Button
                  variant="outline"
                  isDisabled={
                    !next ||
                    currentQuery.isError ||
                    currentQuery.isFetching ||
                    cursors.includes(next)
                  }
                  onPress={() => {
                    if (next && !cursors.includes(next)) setCursors((old) => [...old, next]);
                  }}
                >
                  {t(($) => $.instructorEarnings.next)}
                </Button>
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        )
      }
    />
  );
  return (
    <>
      {earnings}
      {documentSheet}
    </>
  );
}

function InstructorAgreementSummary({
  row,
  timezone,
  onOpenDocument,
}: {
  row: AgreementVersionView;
  timezone: string;
  onOpenDocument: () => void;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation();
  const terms = useMemo(() => termsDraft(row.terms), [row.terms]);
  const fixed = row.terms.components.find(
    (component) => component.kind === "session_fixed",
  )?.amount_minor;
  return (
    <div className="space-y-2">
      <p>
        {t(($) => $.studio.payModels[row.terms.model])}
        {" · "}
        {fixed ? formatMinorAmount(fixed, row.terms.currency) : row.terms.currency}
        {" · "}
        {t(($) => $.instructorEarnings.agreementVersion, {
          version: row.version,
          date: displayDateTime("tr-TR", {
            dateStyle: "medium",
            timeZone: timezone,
          }).format(new Date(row.valid.starts_at)),
        })}
      </p>
      <div className="flex justify-end border-t pt-3">
        <Button variant="outline" size="sm" onPress={onOpenDocument}>
          {t(($) => $.agreementDocument.open)}
        </Button>
      </div>
      <details>
        <summary className="cursor-pointer rounded-sm py-2 focus-visible:outline-2 focus-visible:outline-ring">
          {t(($) => $.instructorEarnings.agreementTerms)}
        </summary>
        <FieldSet disabled aria-label={t(($) => $.instructorEarnings.agreementTerms)}>
          <AgreementTermsFields
            value={terms}
            onChange={() => {}}
            disabled
            products={[]}
            loadingProducts={false}
            productsError={false}
            onLoadProducts={() => {}}
          />
        </FieldSet>
      </details>
    </div>
  );
}
