import { useDisplayTimeZone } from "../../lib/display-time-zone";
import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { useWorkspaceQuery } from "../workspace/workspace-query";
import { hasCenterPermission, hasWorkspaceManagementScope } from "../workspace/workspace";
import { useCallback, useEffect, useState, useRef } from "react";
import { useRouter } from "@tanstack/react-router";
import { keepPreviousData, queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { MemberProfileView, type ProfileTab } from "@/components/member-profile-view";
import {
  readProfileReservations,
  memberReservationRows,
  type ProfileReservationCursor,
} from "./reservations";
import { CancelReservation } from "./cancel-reservation";
import { negativeLimitQuery } from "./negative-limit";
import { NegativeLimitEditor } from "@/components/negative-limit-editor";
import { RightAdjustmentEditor } from "./right-adjustment-editor";
import { FreezeEditor } from "./freeze-editor";
import { ProfileLedger } from "@/components/profile-ledger";
import { ProfilePagination } from "@/components/profile-pagination";
import { ReadRetryButton } from "@/components/read-retry-button";
import { StudentStateEditor } from "./student-state";
import { PersonEditor } from "./person-editor";
import { StudentDisciplineEditor } from "./student-discipline-editor";
import { SaleLifecycleEditor } from "./sale-lifecycle-editor";
import type { SaleLifecycleAction } from "./sale-lifecycle";
import { SaleEditor } from "./sale-editor";
import {
  profileRightsKey,
  readProfileRights,
  readProfileCatalog,
  readProfileDisciplines,
  readProfilePaymentPage,
  profilePersonOptions,
} from "./profile-read";
import {
  entitlementRows,
  expiredProfileEntitlement,
  profileHistoryPeriod,
  profileMetrics,
  profilePaymentRows,
  scopedProfileDebt,
} from "./profile-presentation";
import { readPerson } from "../people/people";
import { summaryUnavailableLabel } from "../people/people-summary";

import { readFinancePage } from "../finance/finance";
import { financeKeys, invalidateFinanceViews } from "../finance/finance-query";
import { invalidatePeoplePages, invalidatePersonIdentityViews } from "../people/people-query";
import { invalidateProductPages, invalidateProductSalesViews } from "../products/products-query";
import { invalidateMemberReservationViews } from "../member-reservations/member-reservations-query";
import { cacheVerifiedReadback, invalidateCachedFamilies } from "../../lib/cache-invalidation";
import { settingsSubscriptionQuery } from "../settings/settings-subscription";
import { CollectionEditor } from "../finance/finance-content";
import { BackendError, keepsReadContent, temporaryReadRetry } from "../../lib/backend";
import type { Permission } from "@ftksaas/api-contracts";
import type { ClientScope } from "../../lib/scoped-backend";
import { formatMinorAmount } from "../../lib/money";
import { formatDisplayNumber } from "../../lib/display-number";
import { MemberFinanceScope } from "@/components/member-finance-scope";
import { writablePersonField } from "../studio/instructor-identity";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";

const profileReservationOptions = { includeTitle: true, includeSourceSummary: true } as const;

export function MemberProfileContent({
  scope,
  personId,
  onLockChange,
  preservePending = false,
}: {
  scope: ClientScope;
  personId: string;
  onLockChange: (locked: boolean) => void;
  preservePending?: boolean;
}) {
  const displayTimeZone = useDisplayTimeZone();
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation(),
    router = useRouter(),
    queries = useQueryClient();
  const [tab, setTab] = useState<ProfileTab>("rights"),
    [filter, setFilter] = useState<"all" | "upcoming" | "past">("all"),
    [currency, setCurrency] = useState<string>(),
    [index, setIndex] = useState(0),
    [cursors, setCursors] = useState<(string | undefined)[]>([undefined]),
    [sale, setSale] = useState(false),
    [studentAction, setStudentAction] = useState<"activate" | "deactivate">(),
    [studentDiscipline, setStudentDiscipline] = useState(false),
    [editPerson, setEditPerson] = useState(false),
    [lifecycle, setLifecycle] = useState<{ action: SaleLifecycleAction; saleId?: string }>(),
    [collect, setCollect] = useState(false),
    [locked, setLocked] = useState(false),
    [commandInvalid, setInvalid] = useState(false),
    [editNegative, setEditNegative] = useState<{
      disciplines: { id: string; name: string }[];
      initialDisciplineId?: string;
    }>(),
    [freezeTarget, setFreezeTarget] = useState<{
      action: "freeze" | "unfreeze" | "cancelFreeze";
      saleId: string;
      freezeId?: string;
      label: string;
      timezone: string;
    }>(),
    [rightTarget, setRightTarget] = useState<{
      action: "adjust" | "extend";
      saleId: string;
      label: string;
      available: number;
      endDate: string;
      timezone: string;
    }>(),
    [cancelTarget, setCancelTarget] = useState<{ id: string; sessionId: string; label: string }>(),
    [reservationIndex, setReservationIndex] = useState(0),
    [reservationCursors, setReservationCursors] = useState<
      (ProfileReservationCursor | undefined)[]
    >([undefined]);
  const reservationRegion = useRef<HTMLDivElement>(null);
  const workspace = useWorkspaceQuery(scope.accountId, scope.orgId),
    center = workspace.data?.centers.find((x) => x.id === scope.centerId && x.accessible);
  const can = (permission: Permission) =>
    hasCenterPermission(workspace.data, scope.centerId, permission);
  // Staff sell a package for its own length and list price; dates and discount are the manager's.
  const packageTerms = !hasWorkspaceManagementScope(workspace.data, scope.centerId);
  const canCorrectRights = can("entitlement.correct"),
    canCollect = can("finance.collect"),
    canReadFinance = canCollect || can("finance.read");
  const personKey = ["profile-person", scope.accountId, scope.orgId, scope.centerId, personId],
    rightsKey = profileRightsKey(scope, personId),
    paymentHistoryKey = financeKeys.profileHistory(scope, personId);
  const person = useQuery({
    queryKey: personKey,
    queryFn: (readContext) => readPerson(scope, personId, profilePersonOptions, readContext),
    enabled: Boolean(center),
    ...temporaryReadRetry,
  });
  const rights = useQuery({
    queryKey: rightsKey,
    queryFn: (readContext) => readProfileRights(scope, personId, undefined, readContext),
    enabled: Boolean(center),
    ...temporaryReadRetry,
  });
  const catalog = useQuery({
    queryKey: ["profile-catalog", scope.accountId, scope.orgId, scope.centerId],
    queryFn: (readContext) => readProfileCatalog(scope, readContext),
    enabled: Boolean(center && can("product.read")),
    ...temporaryReadRetry,
  });
  const disciplines = useQuery({
    queryKey: ["profile-disciplines", scope.accountId, scope.orgId, scope.centerId],
    queryFn: (readContext) => readProfileDisciplines(scope, readContext),
    enabled: Boolean(center),
    ...temporaryReadRetry,
  });
  // A temporary failure keeps the verified rows on screen; only their actions wait for a new read.
  const rightsData = keepsReadContent(rights) ? rights.data : undefined,
    catalogData = keepsReadContent(catalog) ? catalog.data : undefined,
    disciplineData = keepsReadContent(disciplines) ? disciplines.data : undefined;
  const negativeDisciplines = disciplineData
    ? disciplineData.filter(
        (row) => row.state === "active" && row.presentation?.center?.state !== "inactive",
      )
    : [];
  const soleDiscipline = negativeDisciplines.length === 1 ? negativeDisciplines[0] : undefined;
  const automaticDiscipline =
    soleDiscipline?.state === "active" &&
    keepsReadContent(person) &&
    person.data?.discipline_relationships.some(
      (row) =>
        row.center_id === scope.centerId &&
        row.discipline_id === soleDiscipline.id &&
        row.kind === "student" &&
        row.state === "active",
    )
      ? soleDiscipline
      : undefined;
  const reservationKey = (cursor?: ProfileReservationCursor, time = filter) => [
    "profile-reservations",
    scope.accountId,
    scope.orgId,
    scope.centerId,
    personId,
    time,
    cursor,
    person.data?.linked_person_ids,
  ];
  const reservations = useQuery({
    queryKey: reservationKey(reservationCursors[reservationIndex]),
    queryFn: (readContext) =>
      readProfileReservations(
        scope,
        person.data!,
        reservationCursors[reservationIndex],
        filter,
        profileReservationOptions,
        readContext,
      ),
    enabled: Boolean(center && person.data && !person.isError && tab === "reservations"),
    placeholderData: keepPreviousData,
    ...temporaryReadRetry,
  });
  // Freezing or ending a right names the reservations it touches in its confirmation.
  const upcoming = useQuery({
    queryKey: reservationKey(undefined, "upcoming"),
    queryFn: (readContext) =>
      readProfileReservations(
        scope,
        person.data!,
        undefined,
        "upcoming",
        profileReservationOptions,
        readContext,
      ),
    enabled: Boolean(
      center &&
      person.data &&
      !person.isError &&
      (freezeTarget || lifecycle?.action === "terminate"),
    ),
    ...temporaryReadRetry,
  });
  const negativeLimit = useQuery({
    ...negativeLimitQuery(scope, personId, automaticDiscipline?.id, true),
    enabled: Boolean(center && automaticDiscipline && canCorrectRights),
    ...temporaryReadRetry,
  });
  const financeKey = (code: string, cursor?: string) => [
    "finance",
    scope.accountId,
    scope.orgId,
    scope.centerId,
    personId,
    code,
    cursor,
  ];
  const finance = useQuery({
    queryKey: financeKey(currency ?? ""),
    queryFn: ({ signal, client }) =>
      readFinancePage(scope, { personId, currency: currency! }, undefined, signal, {
        client,
        signal,
      }),
    enabled: Boolean(center && person.data && currency && canReadFinance),
    ...temporaryReadRetry,
  });
  const paymentOptions = (cursor?: string) =>
    queryOptions({
      queryKey: [...paymentHistoryKey, cursor],
      queryFn: (context) => readProfilePaymentPage(scope, personId, cursor, context),
      retry: false,
    });
  const paymentHistory = useQuery({
    ...paymentOptions(cursors[index]),
    enabled: Boolean(center && canReadFinance),
    placeholderData: keepPreviousData,
    ...temporaryReadRetry,
  });
  const refreshPaymentHistory = async () => {
    if (!canReadFinance) return;
    await queries.cancelQueries({ queryKey: paymentHistoryKey });
    await queries.invalidateQueries({ queryKey: paymentHistoryKey, refetchType: "none" });
    await queries.fetchQuery(paymentOptions());
    setCursors([undefined]);
    setIndex(0);
  };
  const accessLost = useCallback(
    (error: unknown) => {
      if (
        (error instanceof BackendError &&
          ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(error.code)) ||
        (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message))
      ) {
        setInvalid(true);
        void router.invalidate();
        return true;
      }
      return false;
    },
    [router],
  );
  const authLost = (error: unknown) =>
    (error instanceof BackendError && ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(error.code)) ||
    (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message));
  const queryAccessLost =
    authLost(person.error) ||
    (person.error instanceof BackendError && person.error.code === "FORBIDDEN") ||
    [
      workspace.error,
      rights.error,
      catalog.error,
      disciplines.error,
      finance.error,
      paymentHistory.error,
      reservations.error,
      negativeLimit.error,
    ].some(authLost);
  const invalid = commandInvalid || queryAccessLost;
  useEffect(() => {
    if (queryAccessLost) void router.invalidate();
  }, [queryAccessLost, router]);
  const changeLock = useCallback(
    (value: boolean) => {
      setLocked(value);
      onLockChange(value);
    },
    [onLockChange],
  );
  const sourceAvailable = Boolean(
      center && !workspace.isError && person.data && !person.isError && !invalid,
    ),
    p = keepsReadContent(person) ? person.data : undefined,
    f = keepsReadContent(finance) && canReadFinance ? finance.data : undefined,
    paymentPage =
      keepsReadContent(paymentHistory) && canReadFinance ? paymentHistory.data : undefined,
    reservationPage = keepsReadContent(reservations) ? reservations.data : undefined,
    limit = keepsReadContent(negativeLimit) ? negativeLimit.data : undefined,
    currencies = paymentPage?.status === "available" ? paymentPage.currencies : [],
    collectionCurrency = currency ?? (currencies.length === 1 ? currencies[0] : undefined);
  // An open editor keeps its draft through a failed background read; its own actions wait.
  const editable = Boolean(center && p && !invalid) || preservePending;
  const studentRows =
    p?.relationships.filter((row) => row.center_id === scope.centerId && row.kind === "student") ??
    [];
  const activeStudent = studentRows.some((row) => row.state === "active");
  const inactiveStudent = studentRows.length > 0 && !activeStudent;
  const canEditLocalPerson =
    can("person.manage") &&
    Boolean(
      writablePersonField(p?.field_policy?.display_name) ||
      p?.contacts?.some((row) => writablePersonField(row.field_policy)),
    );
  const canManageDiscipline =
    can("person.manage") && activeStudent && negativeDisciplines.length > 0;
  const personEditor = editPerson && (!invalid || preservePending) && (
    <PersonEditor
      key={personId + ":edit"}
      scope={scope}
      personId={personId}
      sourceAvailable={sourceAvailable}
      onClose={() => setEditPerson(false)}
      onLockChange={changeLock}
      onAccessLost={accessLost}
      onRefresh={async (current, assertCurrent) => {
        assertCurrent();
        await invalidatePersonIdentityViews(queries, scope, personId);
        assertCurrent();
        await cacheVerifiedReadback(queries, personKey, current);
      }}
    />
  );
  if (invalid)
    return (
      <>
        <Alert variant="destructive">
          <AlertDescription>{t(($) => $.memberProfile.profileUnavailable)}</AlertDescription>
        </Alert>
        {personEditor}
      </>
    );
  // Without a readable center the disabled reads never start, so nothing is loading.
  const opening = workspace.isPending || Boolean(center);
  // Each unread part carries its own retry, which reads only that part again.
  const retry = (...reads: { isError: boolean; isFetching: boolean; refetch: () => unknown }[]) => {
    const failed = reads.filter((read) => read.isError);
    return (
      failed.length > 0 && (
        <ReadRetryButton
          isDisabled={locked || failed.some((read) => read.isFetching)}
          onPress={() => {
            for (const read of failed) void read.refetch();
          }}
        />
      )
    );
  };
  const contactsAccountManaged = Boolean(
    p?.contacts?.length &&
    p.contacts.every(
      ({ field_policy }) =>
        field_policy?.source === "native_auth" && !field_policy.person_update_writable,
    ),
  );
  const contactRows =
    p?.contacts?.map((row, i) => ({
      id: String(i),
      label: t(($) => $.memberProfile.contactKinds[row.kind]),
      value: row.value,
      verified: Boolean(row.verified_at),
      source: contactsAccountManaged
        ? null
        : t(($) => $.studio.personFieldSource[row.field_policy?.source ?? "unknown"]),
    })) ?? null;
  const presentedRights = rightsData
    ? (entitlementRows(rightsData, catalogData ?? [], t, displayTimeZone)?.map((row) => {
        const source = rightsData.find((x) => x.sale_id === row.id)!;
        const product = catalogData?.find((x) => x.version_id === source.product_version_id);
        const freezeReady =
          sourceAvailable &&
          !locked &&
          !rights.isError &&
          !rights.isFetching &&
          source.state === "active" &&
          source.sale_state === "active" &&
          source.version &&
          source.freezes !== undefined;
        const period = (value: string) =>
          displayDateTime({
            timeZone: source.timezone,
            dateStyle: "medium",
            timeStyle: "short",
          }).format(new Date(value));
        return {
          ...row,
          policyNote:
            product?.terms.freeze.enabled === false
              ? t(($) => $.memberProfile.freezeNotInProduct)
              : undefined,
          freezes: source.freezes?.map((freeze) => {
            const future = Date.parse(freeze.starts_at) > Date.now(),
              open =
                ["scheduled", "active"].includes(freeze.state) &&
                Date.parse(freeze.actual_end ?? freeze.planned_end) > Date.now();
            return {
              id: freeze.id,
              period: `${period(freeze.starts_at)} – ${period(freeze.actual_end ?? freeze.planned_end)}`,
              state: t(($) => $.memberProfile.freezeStates[freeze.state]),
              ...(open && canCorrectRights
                ? {
                    action: {
                      kind: future ? ("cancelFreeze" as const) : ("unfreeze" as const),
                      label: t(($) =>
                        future ? $.memberProfile.cancelFreeze : $.memberProfile.actions.unfreeze,
                      ),
                      disabled:
                        !freezeReady || !freeze.version || (future && freeze.state !== "scheduled"),
                      onPress: () =>
                        setFreezeTarget({
                          action: future ? "cancelFreeze" : "unfreeze",
                          saleId: row.id,
                          freezeId: freeze.id,
                          label: `${row.name} · ${period(freeze.starts_at)} – ${period(freeze.planned_end)}`,
                          timezone: source.timezone,
                        }),
                    },
                  }
                : {}),
            };
          }),
          actions: (canCorrectRights ? row.actions : []).map((action) =>
            action.kind === "freeze"
              ? {
                  ...action,
                  disabled: !freezeReady || product?.terms.freeze.enabled === false,
                  onPress: () =>
                    setFreezeTarget({
                      action: "freeze",
                      saleId: row.id,
                      label: row.name,
                      timezone: source.timezone,
                    }),
                }
              : action.kind === "adjust" || action.kind === "extend"
                ? {
                    ...action,
                    disabled:
                      !sourceAvailable ||
                      locked ||
                      rights.isError ||
                      rights.isFetching ||
                      source.state !== "active" ||
                      source.sale_state !== "active" ||
                      !source.account_id ||
                      !source.version,
                    onPress: () =>
                      setRightTarget({
                        action: action.kind as "adjust" | "extend",
                        saleId: row.id,
                        label: row.name,
                        available: source.available,
                        endDate: source.end_date,
                        timezone: source.timezone,
                      }),
                  }
                : action.kind === "terminate"
                  ? {
                      ...action,
                      disabled:
                        !sourceAvailable ||
                        locked ||
                        rights.isError ||
                        rights.isFetching ||
                        source.sale_state !== "active",
                      onPress: () => setLifecycle({ action: "terminate", saleId: source.sale_id }),
                    }
                  : action,
          ),
        };
      }) ?? null)
    : null;
  const closedSales = new Set(
    rightsData?.filter((x) => x.state === "closed").map((x) => x.sale_id) ?? [],
  );
  const creditRights = presentedRights?.filter((row) => row.kind === "credit") ?? [];
  const valuations = limit?.unit_values ?? [];
  const prices = valuations.map((value) =>
    formatMinorAmount(value.amount_minor, value.currency, { trimZeroFraction: true }),
  );
  const sameUnitValue =
    valuations.length === 2 &&
    valuations[0]?.amount_minor === valuations[1]?.amount_minor &&
    valuations[0]?.currency === valuations[1]?.currency;
  const negativeUnitValue = sameUnitValue
    ? (prices[0] ?? null)
    : valuations
        .map(({ format }, i) => `${t(($) => $.schedule.formats[format])} ${prices[i]}`)
        .join(" · ") || null;
  const openRights = presentedRights?.filter((row) => !closedSales.has(row.id)) ?? null;
  const expiredSale = expiredProfileEntitlement(p, rightsData);
  const expiredRight = presentedRights?.find((row) => row.id === expiredSale?.sale_id);
  const currentCreditRights = creditRights.filter((row) => !closedSales.has(row.id));
  const ledgerRights = currentCreditRights.length
    ? currentCreditRights
    : expiredRight?.kind === "credit"
      ? [expiredRight]
      : creditRights;
  const showNegativeLimit =
    creditRights.some((row) => !closedSales.has(row.id) || row.id === expiredRight?.id) ||
    (presentedRights?.length === 0 && !inactiveStudent && negativeDisciplines.length > 0);
  const reservationRows =
    center && reservationPage
      ? memberReservationRows(
          reservationPage.items,
          displayTimeZone ?? center.timezone,
          disciplineData ?? [],
          t,
        ).map((row) => {
          const source = reservationPage.items.find((x) => x.reservation.id === row.id)!;
          return {
            ...row,
            retry: (!source.session || !source.attendanceAvailable) && (
              <ReadRetryButton
                isDisabled={locked || reservations.isFetching}
                onPress={() => {
                  void reservations.refetch();
                }}
              />
            ),
            ...(source.reservation.state === "active" &&
            source.reservation.person_id === personId &&
            can("reservation.write") &&
            sourceAvailable &&
            !reservations.isError &&
            !reservations.isPlaceholderData &&
            !locked
              ? {
                  onCancel: () =>
                    setCancelTarget({
                      id: row.id,
                      sessionId: source.reservation.session_id,
                      label: `${p?.display_name ?? ""} · ${row.lesson} · ${row.date}`,
                    }),
                }
              : {}),
          };
        })
      : null;
  const reservationLabels =
    center && upcoming.data
      ? memberReservationRows(
          upcoming.data.items,
          displayTimeZone ?? center.timezone,
          disciplineData ?? [],
          t,
        ).map((row) => ({ id: row.id, label: `${row.lesson} · ${row.date}` }))
      : [];
  return (
    <>
      <MemberProfileView
        studentTools={
          (canEditLocalPerson || canManageDiscipline) && (
            <>
              {canEditLocalPerson && (
                <Button
                  variant="outline"
                  isDisabled={locked || !sourceAvailable || !p}
                  onPress={() => setEditPerson(true)}
                >
                  {t(($) => $.personEdit.title)}
                </Button>
              )}
              {canManageDiscipline && (
                <Button
                  variant="outline"
                  isDisabled={
                    locked ||
                    !sourceAvailable ||
                    !p ||
                    disciplines.isError ||
                    disciplines.isFetching
                  }
                  onPress={() => setStudentDiscipline(true)}
                >
                  {t(($) => $.studentDiscipline.title)}
                </Button>
              )}
            </>
          )
        }
        name={p?.display_name ?? t(($) => $.memberProfile.title)}
        initials={
          p?.display_name
            .split(/\s+/)
            .slice(0, 2)
            .map((x) => x[0])
            .join("") ?? ""
        }
        stateLabel={
          p
            ? t(($) =>
                activeStudent
                  ? $.people.states.active
                  : inactiveStudent
                    ? $.people.states.inactive
                    : $.memberProfile.studentUnknown,
              )
            : t(($) => $.memberProfile.readRequired)
        }
        joined={
          p?.membership_started_at && center
            ? displayDateTime({
                dateStyle: "medium",
                timeZone: displayTimeZone ?? center.timezone,
              }).format(new Date(p.membership_started_at))
            : null
        }
        actions={[
          ...(["renew", "change"] as const)
            .filter(
              (action) =>
                !inactiveStudent && can(action === "renew" ? "sale.write" : "entitlement.correct"),
            )
            .map((action) => ({
              kind: action,
              disabled:
                !sourceAvailable ||
                locked ||
                rights.isError ||
                !rights.data?.length ||
                catalog.isError ||
                !catalog.data,
              onPress: () => setLifecycle({ action }),
            })),
          ...(p && can("person.activate")
            ? [
                {
                  kind: activeStudent ? ("deactivate" as const) : ("activate" as const),
                  disabled: !sourceAvailable || locked,
                  onPress: () => setStudentAction(activeStudent ? "deactivate" : "activate"),
                },
              ]
            : []),
          ...(!inactiveStudent && can("sale.write")
            ? [
                {
                  kind: "allocate" as const,
                  disabled:
                    !sourceAvailable ||
                    rights.isError ||
                    !rights.data ||
                    catalog.isError ||
                    !catalog.data ||
                    locked,
                  onPress: () => setSale(true),
                },
              ]
            : []),
          ...(!inactiveStudent && canCollect
            ? [
                {
                  kind: "collect" as const,
                  disabled: !sourceAvailable || locked,
                  onPress: () => {
                    setCurrency(collectionCurrency);
                    setCollect(true);
                  },
                },
              ]
            : []),
        ]}
        metrics={
          p
            ? profileMetrics(p, t, {
                timezone: displayTimeZone ?? center?.timezone,
                finance: f,
                currentRights: rightsData,
                catalog: catalogData,
                currency: collectionCurrency,
              })
            : {
                available: { value: null, detail: null },
                upcoming: { value: null, detail: null },
                debt: { value: null, detail: null },
                attendance: { value: null, detail: null },
              }
        }
        tab={tab}
        onTab={setTab}
        entitlements={
          expiredRight
            ? [
                {
                  ...expiredRight,
                  state:
                    expiredRight.kind === "timed"
                      ? t(($) => $.people.rowSummary.timedExpired)
                      : expiredRight.state,
                },
              ]
            : openRights
        }
        past={
          presentedRights
            ?.filter((x) => closedSales.has(x.id) && x.id !== expiredRight?.id)
            .map((x) => ({
              id: x.id,
              title: x.name,
              date: profileHistoryPeriod(x.validity.start, x.validity.end),
              detail: x.counts
                ? t(($) => $.memberProfile.creditsUsed, { count: x.counts.consumed })
                : x.state,
            })) ?? null
        }
        showLedger={creditRights.length > 0 || presentedRights?.length === 0}
        ledgerPanel={
          center && (
            <ProfileLedger
              scope={scope}
              personId={personId}
              sales={ledgerRights.map((row) => ({
                id: row.id,
                label: `${row.name} · ${row.period}`,
                productName: row.productName,
              }))}
              available={!invalid && Boolean(rightsData)}
              pending={opening && rights.isPending}
              revision={rights.dataUpdatedAt}
              timezone={displayTimeZone ?? center.timezone}
              onAccessLost={accessLost}
            />
          )
        }

        negative={
          showNegativeLimit && canCorrectRights
            ? {
                limit:
                  limit?.effective_limit == null
                    ? t(($) => $.memberProfile.unknown)
                    : formatDisplayNumber(limit.effective_limit),
                used: limit
                  ? formatDisplayNumber(limit.consumed_deficit)
                  : t(($) => $.memberProfile.unknown),
                reserved: limit?.reserved_deficit
                  ? formatDisplayNumber(limit.reserved_deficit)
                  : undefined,
                unitValue: negativeUnitValue,
                action: inactiveStudent
                  ? undefined
                  : {
                      kind: "negative",
                      disabled:
                        !sourceAvailable ||
                        locked ||
                        !negativeDisciplines.length ||
                        (!!automaticDiscipline &&
                          (!negativeLimit.isSuccess ||
                            negativeLimit.isFetching ||
                            negativeLimit.data.personal_override_enabled !== true)),
                      onPress: () =>
                        setEditNegative({
                          disciplines: negativeDisciplines,
                          initialDisciplineId: automaticDiscipline?.id,
                        }),
                    },
                loading: negativeLimit.isLoading,
                retry: retry(negativeLimit, disciplines),
                notice: limit && limit.personal_override_enabled !== true && (
                  <p className="text-sm text-muted-foreground">
                    {t(($) =>
                      limit.personal_override_enabled === false
                        ? $.memberProfile.personalLimitDisabled
                        : $.memberProfile.readRequired,
                    )}
                  </p>
                ),
              }
            : null
        }
        reservations={reservationRows}
        reservationFilter={filter}
        onReservationFilter={(value) => {
          if (locked || value === filter) return;
          setReservationIndex(0);
          setReservationCursors([undefined]);
          // Another partition is read again; its cached rows stay visible meanwhile.
          void queries.invalidateQueries({
            queryKey: [
              "profile-reservations",
              scope.accountId,
              scope.orgId,
              scope.centerId,
              personId,
            ],
            refetchType: "none",
          });
          setFilter(value);
        }}
        reservationFiltersDisabled={locked}
        reservationRegionRef={reservationRegion}
        reservationFooter={
          (reservationIndex > 0 || reservationPage?.nextCursor) && (
            <div className="mt-3">
              <ProfilePagination
                label={t(($) => $.memberProfile.reservationHistory)}
                busy={locked || reservations.isFetching}
                previous={
                  reservationIndex > 0
                    ? {
                        label: t(($) => $.memberProfile.reservationPrevious),
                        onPress: () => setReservationIndex((value) => value - 1),
                      }
                    : undefined
                }
                next={
                  reservationPage?.nextCursor && !reservations.isError
                    ? {
                        label: t(($) => $.memberProfile.reservationNext),
                        onPress: () => {
                          const cursor = reservationPage.nextCursor;
                          if (!cursor) return;
                          setReservationCursors((old) => [
                            ...old.slice(0, reservationIndex + 1),
                            cursor,
                          ]);
                          setReservationIndex((value) => value + 1);
                        },
                      }
                    : undefined
                }
              />
            </div>
          )
        }
        payments={
          paymentPage?.status === "available" && center
            ? profilePaymentRows(paymentPage.items, displayTimeZone ?? center.timezone, t)
            : paymentPage === null && f && center
              ? profilePaymentRows(f.movements.items, displayTimeZone ?? center.timezone, t)
              : null
        }
        paymentsUnavailable={
          center && !canReadFinance
            ? t(($) => $.people.rowSummary.restricted)
            : paymentPage && paymentPage.status !== "available"
              ? summaryUnavailableLabel(paymentPage.status, t)
              : undefined
        }
        debt={
          p?.member_summary?.debt.status === "available"
            ? p.member_summary.debt.by_currency.length
              ? p.member_summary.debt.by_currency
                  .map((x) =>
                    formatMinorAmount(x.remaining_minor, x.currency, { trimZeroFraction: true }),
                  )
                  .join(" · ")
              : collectionCurrency
                ? formatMinorAmount("0", collectionCurrency, { trimZeroFraction: true })
                : "0"
            : f
              ? scopedProfileDebt(f)
              : null
        }
        contacts={contactRows}
        contactsAccountManaged={contactsAccountManaged}
        calendarLink={p?.member_summary?.calendar_link}
        timezone={displayTimeZone ?? center?.timezone}
        scope={scope}
        navigationDisabled={locked}
        sections={{
          person: { loading: opening && person.isPending, retry: retry(workspace, person) },
          rights: { loading: opening && rights.isPending, retry: retry(rights, catalog) },
          reservations: {
            loading: opening && !person.isError && reservations.isPending,
            replacing: reservations.isPlaceholderData,
            retry: retry(reservations),
          },
          payments: {
            loading: opening && paymentHistory.isPending,
            replacing: paymentHistory.isPlaceholderData,
            retry: retry(paymentHistory, finance),
          },
        }}
        paymentPagination={
          paymentPage?.status === "available" && (
            <ProfilePagination
              label={t(($) => $.memberProfile.paymentHistory)}
              busy={locked || paymentHistory.isFetching}
              previous={
                index > 0
                  ? {
                      label: t(($) => $.finance.previous),
                      onPress: () => setIndex((value) => value - 1),
                    }
                  : undefined
              }
              next={
                paymentPage.next_cursor
                  ? {
                      label: t(($) => $.finance.next),
                      onPress: () => {
                        const cursor = paymentPage.next_cursor;
                        if (!cursor) return;
                        setCursors((old) => [...old.slice(0, index + 1), cursor]);
                        setIndex((value) => value + 1);
                      },
                    }
                  : undefined
              }
            />
          )
        }
      />
      {freezeTarget && editable && (
        <FreezeEditor
          key={`${freezeTarget.saleId}:${freezeTarget.freezeId ?? "new"}`}
          scope={scope}
          personId={personId}
          personLabel={p?.display_name ?? ""}
          action={freezeTarget.action}
          saleId={freezeTarget.saleId}
          freezeId={freezeTarget.freezeId}
          sourceLabel={freezeTarget.label}
          reservations={reservationLabels}
          timezone={freezeTarget.timezone}
          sourceAvailable={sourceAvailable}
          onClose={() => setFreezeTarget(undefined)}
          onLockChange={changeLock}
          onAccessLost={accessLost}
          onRefresh={async (result, assertCurrent) => {
            assertCurrent();
            await cacheVerifiedReadback(queries, rightsKey, result.rights);
            await invalidateMemberReservationViews(queries, scope, personId, {
              verifiedProfileRights: true,
            });
            assertCurrent();
            await person.refetch({ throwOnError: true });
          }}
        />
      )}
      {rightTarget && editable && (
        <RightAdjustmentEditor
          key={`${rightTarget.saleId}:${rightTarget.action}`}
          scope={scope}
          personId={personId}
          personLabel={p?.display_name ?? ""}
          action={rightTarget.action}
          saleId={rightTarget.saleId}
          sourceLabel={rightTarget.label}
          available={rightTarget.available}
          endDate={rightTarget.endDate}
          timezone={rightTarget.timezone}
          sourceAvailable={sourceAvailable}
          onClose={() => setRightTarget(undefined)}
          onLockChange={changeLock}
          onAccessLost={accessLost}
          onRefresh={async (result, assertCurrent) => {
            assertCurrent();
            await cacheVerifiedReadback(queries, rightsKey, result.rights);
            await Promise.all([
              invalidateMemberReservationViews(queries, scope, personId, {
                verifiedProfileRights: true,
              }),
              invalidateProductPages(queries, scope),
            ]);
            assertCurrent();
            await person.refetch({ throwOnError: true });
          }}
        />
      )}
      {editNegative && center && editable && (
        <NegativeLimitEditor
          scope={scope}
          personId={personId}
          personLabel={p?.display_name ?? ""}
          disciplines={editNegative.disciplines}
          initialDisciplineId={editNegative.initialDisciplineId}
          timezone={center.timezone}
          sourceAvailable={sourceAvailable}
          onClose={() => setEditNegative(undefined)}
          onLockChange={changeLock}
          onAccessLost={accessLost}
          onRefresh={async (result, assertCurrent) => {
            assertCurrent();
            await Promise.all([
              cacheVerifiedReadback(
                queries,
                negativeLimitQuery(scope, personId, result.limit.discipline_id).queryKey,
                result.limit,
              ),
              cacheVerifiedReadback(queries, rightsKey, result.rights),
            ]);
            await invalidateMemberReservationViews(queries, scope, personId, {
              verifiedProfileRights: true,
            });
            assertCurrent();
            await Promise.all([
              queries.invalidateQueries(
                {
                  queryKey: negativeLimitQuery(scope, personId, result.limit.discipline_id, true)
                    .queryKey,
                  exact: true,
                },
                { throwOnError: true },
              ),
              person.refetch({ throwOnError: true }),
            ]);
          }}
        />
      )}
      {cancelTarget && editable && (
        <CancelReservation
          key={cancelTarget.id}
          scope={scope}
          personId={personId}
          reservationId={cancelTarget.id}
          sessionId={cancelTarget.sessionId}
          label={cancelTarget.label}
          sourceAvailable={sourceAvailable}
          onLockChange={changeLock}
          onAccessLost={accessLost}
          onClose={(saved) => {
            setCancelTarget(undefined);
            if (saved)
              requestAnimationFrame(() =>
                reservationRegion.current?.focus({ preventScroll: true }),
              );
          }}
          onRefresh={async (result, assertCurrent) => {
            if (!p) throw new Error("PROFILE_RESERVATIONS_UNAVAILABLE");
            await queries.fetchQuery({
              queryKey: reservationKey(),
              queryFn: (readContext) =>
                readProfileReservations(
                  scope,
                  p,
                  undefined,
                  filter,
                  profileReservationOptions,
                  readContext,
                ),
              staleTime: 0,
              retry: false,
            });
            assertCurrent();
            await cacheVerifiedReadback(queries, rightsKey, result.rights);
            setReservationCursors([undefined]);
            setReservationIndex(0);
          }}
        />
      )}
      {sale && center && editable && (
        <SaleEditor
          key={`${personId}:sale`}
          scope={scope}
          personId={personId}
          personLabel={p?.display_name ?? t(($) => $.memberProfile.title)}
          timezone={center.timezone}
          products={catalog.isError ? [] : (catalog.data ?? [])}
          productNames={{
            centers: workspace.isError ? [] : (workspace.data?.centers ?? []),
            disciplines: disciplines.isError ? [] : (disciplines.data ?? []),
          }}
          sourceAvailable={sourceAvailable && !catalog.isError && !rights.isError}
          packageTerms={packageTerms}
          canCollect={canCollect}
          onClose={() => setSale(false)}
          onLockChange={changeLock}
          onAccessLost={accessLost}
          onRefresh={async (result, assertCurrent) => {
            await invalidateFinanceViews(queries, scope, personId, result.currency);
            assertCurrent();
            await Promise.all([
              cacheVerifiedReadback(queries, rightsKey, result.entitlements),
              ...(result.finance
                ? [
                    cacheVerifiedReadback(
                      queries,
                      financeKey(result.currency, undefined),
                      result.finance,
                    ),
                  ]
                : []),
            ]);
            const productId = catalog.data?.find(
              (product) => product.version_id === result.entitlement.product_version_id,
            )?.id;
            await Promise.all([
              invalidateMemberReservationViews(queries, scope, personId, {
                verifiedProfileRights: true,
              }),
              invalidateProductSalesViews(queries, scope, productId ? [productId] : undefined),
            ]);
            assertCurrent();
            setCurrency(result.currency);
            await Promise.all([person.refetch({ throwOnError: true }), refreshPaymentHistory()]);
          }}
          onCollect={(code) => {
            setCurrency(code);
            setSale(false);
            setCollect(true);
          }}
        />
      )}
      {personEditor}
      {studentDiscipline && p && disciplines.data && editable && (
        <StudentDisciplineEditor
          scope={scope}
          person={p}
          disciplines={disciplines.data}
          sourceAvailable={sourceAvailable && !disciplines.isError}
          onClose={() => setStudentDiscipline(false)}
          onLockChange={changeLock}
          onAccessLost={accessLost}
          onRefresh={async (current, assertCurrent) => {
            assertCurrent();
            await cacheVerifiedReadback(queries, personKey, current);
            await invalidatePeoplePages(queries, scope);
          }}
        />
      )}
      {studentAction && editable && (
        <StudentStateEditor
          scope={scope}
          personId={personId}
          name={p?.display_name ?? ""}
          action={studentAction}
          sourceAvailable={sourceAvailable}
          onClose={() => setStudentAction(undefined)}
          onLockChange={changeLock}
          onAccessLost={accessLost}
          onRefresh={async (current, assertCurrent) => {
            assertCurrent();
            await cacheVerifiedReadback(queries, personKey, current);
            await Promise.all([
              invalidatePeoplePages(queries, scope),
              invalidateCachedFamilies(queries, [settingsSubscriptionQuery(scope).queryKey]),
            ]);
            void rights.refetch();
          }}
        />
      )}
      {lifecycle && center && editable && (
        <SaleLifecycleEditor
          key={`${personId}:${lifecycle.action}:${lifecycle.saleId ?? "choose"}`}
          scope={scope}
          personId={personId}
          personLabel={p?.display_name ?? ""}
          action={lifecycle.action}
          initialSaleId={lifecycle.saleId}
          sources={
            rights.isError
              ? []
              : (rights.data ?? []).filter(
                  (row) => lifecycle.action === "renew" || row.sale_state === "active",
                )
          }
          sourceNames={Object.fromEntries((presentedRights ?? []).map((row) => [row.id, row.name]))}
          reservations={reservationLabels}
          products={catalog.isError ? [] : (catalog.data ?? [])}
          productNames={{
            centers: workspace.isError ? [] : (workspace.data?.centers ?? []),
            disciplines: disciplines.isError ? [] : (disciplines.data ?? []),
          }}
          sourceAvailable={
            sourceAvailable &&
            !rights.isError &&
            (lifecycle.action === "terminate" || !catalog.isError)
          }
          packageTerms={packageTerms}
          canCollect={canCollect}
          onClose={() => setLifecycle(undefined)}
          onLockChange={changeLock}
          onAccessLost={accessLost}
          onRefresh={async (result, assertCurrent) => {
            assertCurrent();
            await cacheVerifiedReadback(queries, rightsKey, result.rows);
            if (result.finance) {
              await invalidateFinanceViews(queries, scope, personId, result.finance.currency);
              assertCurrent();
              await cacheVerifiedReadback(
                queries,
                financeKey(result.finance.currency, undefined),
                result.finance,
              );
              assertCurrent();
              setCurrency(result.finance.currency);
            }
            await Promise.all([
              invalidateMemberReservationViews(queries, scope, personId, {
                verifiedProfileRights: true,
              }),
              invalidateProductSalesViews(queries, scope),
            ]);
            assertCurrent();
            await Promise.all([person.refetch({ throwOnError: true }), refreshPaymentHistory()]);
          }}
        />
      )}
      {collect && !currency && sourceAvailable && (
        <MemberFinanceScope
          personLabel={p?.display_name ?? t(($) => $.memberProfile.title)}
          currencies={currencies}
          onClose={() => setCollect(false)}
          onSelect={setCurrency}
        />
      )}
      {collect && currency && center && editable && (
        <CollectionEditor
          key={`${personId}:${currency}`}
          scope={scope}
          selection={{ personId, currency }}
          personLabel={p?.display_name ?? t(($) => $.memberProfile.title)}
          profileDescription={
            p?.member_summary?.debt.status === "available" &&
            !p.member_summary.debt.by_currency.length
              ? t(($) => $.memberProfile.collectionNoDebt, { name: p.display_name })
              : (p?.display_name ?? t(($) => $.memberProfile.title))
          }
          timezone={center.timezone}
          canWrite={sourceAvailable}
          onClose={() => setCollect(false)}
          onLockChange={changeLock}
          onAccessLost={accessLost}
          onRefresh={async (firstPage, assertCurrent) => {
            await invalidateFinanceViews(queries, scope, personId, currency!);
            assertCurrent();
            await Promise.all([
              cacheVerifiedReadback(queries, financeKey(currency!, undefined), firstPage),
              person.refetch({ throwOnError: true }),
              refreshPaymentHistory(),
            ]);
            assertCurrent();
          }}
        />
      )}
    </>
  );
}
