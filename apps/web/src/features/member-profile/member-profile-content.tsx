import { useWorkspaceQuery } from "../workspace/workspace-query";
import { useCallback, useEffect, useState, useRef } from "react";
import { useRouter } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { MemberProfileView, type ProfileTab } from "@/components/member-profile-view";
import { readMemberReservations, memberReservationRows } from "./reservations";
import { CancelReservation } from "./cancel-reservation";
import { readNegativeLimit } from "./negative-limit";
import { NegativeLimitEditor } from "./negative-limit-editor";
import { RightAdjustmentEditor } from "./right-adjustment-editor";
import { FreezeEditor } from "./freeze-editor";
import { ProfileLedger } from "./profile-ledger";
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
} from "./profile-read";
import {
  entitlementRows,
  profileMetrics,
  profilePaymentRows,
  scopedProfileDebt,
} from "./profile-presentation";
import { readPerson } from "../people/people";

import { readFinancePage } from "../finance/finance";
import { invalidateFinanceViews } from "../finance/finance-query";
import { invalidatePeoplePages, invalidatePersonIdentityViews } from "../people/people-query";
import { invalidateProductPages, invalidateProductSalesViews } from "../products/products-query";
import { invalidateMemberReservationViews } from "../member-reservations/member-reservations-query";
import { cacheVerifiedReadback } from "../../lib/cache-invalidation";
import { CollectionEditor } from "../finance/finance-content";
import { BackendError } from "../../lib/backend";
import type { ClientScope } from "../../lib/scoped-backend";
import { formatMinorAmount } from "../../lib/money";
import { MemberFinanceScope } from "@/components/member-finance-scope";
import { Field, FieldLabel } from "@ftksaas/ui/components/field";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";

const profileReservationOptions = { includeTitle: true } as const;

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
    [negativeDiscipline, setNegativeDiscipline] = useState(""),
    [editNegative, setEditNegative] = useState(false),
    [freezeTarget, setFreezeTarget] = useState<{
      action: "freeze" | "unfreeze" | "cancelFreeze";
      saleId: string;
      freezeId?: string;
      label: string;
      timezone: string;
      endDate: string;
    }>(),
    [rightTarget, setRightTarget] = useState<{
      action: "adjust" | "extend";
      saleId: string;
      label: string;
      endDate: string;
      timezone: string;
    }>(),
    [cancelTarget, setCancelTarget] = useState<{ id: string; sessionId: string; label: string }>(),
    [reservationIndex, setReservationIndex] = useState(0),
    [reservationCursors, setReservationCursors] = useState<(string | undefined)[]>([undefined]);
  const reservationRegion = useRef<HTMLDivElement>(null);
  const workspace = useWorkspaceQuery(scope.accountId, scope.orgId),
    center = workspace.data?.centers.find((x) => x.id === scope.centerId && x.accessible);
  const personKey = ["profile-person", scope.accountId, scope.orgId, scope.centerId, personId],
    rightsKey = profileRightsKey(scope, personId);
  const person = useQuery({
    queryKey: personKey,
    queryFn: (readContext) =>
      readPerson(scope, personId, { membershipDate: true, memberSummary: true }, readContext),
    enabled: Boolean(center),
    retry: false,
  });
  const rights = useQuery({
    queryKey: rightsKey,
    queryFn: (readContext) => readProfileRights(scope, personId, undefined, readContext),
    enabled: Boolean(center && person.data),
    retry: false,
  });
  const catalog = useQuery({
    queryKey: ["profile-catalog", scope.accountId, scope.orgId, scope.centerId],
    queryFn: (readContext) => readProfileCatalog(scope, readContext),
    enabled: Boolean(center && person.data),
    retry: false,
  });
  const disciplines = useQuery({
    queryKey: ["profile-disciplines", scope.accountId, scope.orgId, scope.centerId],
    queryFn: (readContext) => readProfileDisciplines(scope, readContext),
    enabled: Boolean(center && person.data),
    retry: false,
  });
  const reservations = useQuery({
    queryKey: [
      "profile-reservations",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      personId,
      filter,
      reservationCursors[reservationIndex],
    ],
    queryFn: (readContext) =>
      readMemberReservations(
        scope,
        personId,
        reservationCursors[reservationIndex],
        filter,
        profileReservationOptions,
        readContext,
      ),
    enabled: Boolean(center && person.data && tab === "reservations"),
    retry: false,
  });
  const negativeKey = [
    "profile-negative-limit",
    scope.accountId,
    scope.orgId,
    scope.centerId,
    personId,
    negativeDiscipline,
  ];
  const negativeLimit = useQuery({
    queryKey: negativeKey,
    queryFn: (readContext) => readNegativeLimit(scope, personId, negativeDiscipline, readContext),
    enabled: Boolean(center && person.data && negativeDiscipline),
    retry: false,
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
    queryKey: financeKey(currency ?? "", cursors[index]),
    queryFn: ({ signal, client }) =>
      readFinancePage(scope, { personId, currency: currency! }, cursors[index], signal, {
        client,
        signal,
      }),
    enabled: Boolean(center && person.data && currency),
    retry: false,
  });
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
    p = person.isError ? undefined : person.data,
    f = finance.isError ? undefined : finance.data;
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
  const notices = (
    <>
      {(workspace.isError ||
        person.isError ||
        rights.isError ||
        catalog.isError ||
        disciplines.isError ||
        finance.isError) && (
        <Alert variant="destructive">
          <AlertDescription>
            {t(($) => $.memberProfile.profileReadError)}
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                isDisabled={locked}
                onPress={() => {
                  void Promise.allSettled([
                    workspace.refetch(),
                    person.refetch(),
                    rights.refetch(),
                    catalog.refetch(),
                    disciplines.refetch(),
                    ...(currency ? [finance.refetch()] : []),
                  ]);
                }}
              >
                {t(($) => $.finance.retry)}
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}
    </>
  );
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
  const presentedRights =
    !rights.isError && rights.data
      ? (entitlementRows(rights.data, catalog.isError ? [] : (catalog.data ?? []), t)?.map(
          (row) => {
            const source = rights.data.find((x) => x.sale_id === row.id)!;
            const product = catalog.data?.find((x) => x.version_id === source.product_version_id);
            const freezeReady =
              sourceAvailable &&
              !locked &&
              !rights.isFetching &&
              source.state === "active" &&
              source.sale_state === "active" &&
              source.version &&
              source.freezes !== undefined;
            const period = (value: string) =>
              new Intl.DateTimeFormat("tr-TR", {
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
                  ...(open
                    ? {
                        action: {
                          kind: future ? ("cancelFreeze" as const) : ("unfreeze" as const),
                          label: t(($) =>
                            future
                              ? $.memberProfile.cancelFreeze
                              : $.memberProfile.actions.unfreeze,
                          ),
                          disabled:
                            !freezeReady ||
                            !freeze.version ||
                            (future && freeze.state !== "scheduled"),
                          onPress: () =>
                            setFreezeTarget({
                              action: future ? "cancelFreeze" : "unfreeze",
                              saleId: row.id,
                              freezeId: freeze.id,
                              label: row.name,
                              timezone: source.timezone,
                              endDate: "",
                            }),
                        },
                      }
                    : {}),
                };
              }),
              actions: row.actions.map((action) =>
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
                          endDate: "",
                        }),
                    }
                  : action.kind === "adjust" || action.kind === "extend"
                    ? {
                        ...action,
                        disabled:
                          !sourceAvailable ||
                          locked ||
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
                            rights.isFetching ||
                            source.sale_state !== "active",
                          onPress: () =>
                            setLifecycle({ action: "terminate", saleId: source.sale_id }),
                        }
                      : action,
              ),
            };
          },
        ) ?? null)
      : null;
  const closedSales = new Set(
    rights.data?.filter((x) => x.state === "closed").map((x) => x.sale_id) ?? [],
  );
  const selectedNegativeDiscipline = disciplines.data?.find((x) => x.id === negativeDiscipline);
  const reservationRows =
    center && reservations.data && !reservations.isError
      ? memberReservationRows(
          reservations.data.items,
          center.timezone,
          disciplines.isError ? [] : (disciplines.data ?? []),
          t,
        ).map((row) => {
          const source = reservations.data.items.find((x) => x.reservation.id === row.id)!;
          return {
            ...row,
            ...(source.reservation.state === "active" && sourceAvailable && !locked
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
  return (
    <>
      <MemberProfileView
        studentTools={
          <>
            <Button
              variant="outline"
              isDisabled={locked || !sourceAvailable || !p}
              onPress={() => setEditPerson(true)}
            >
              {t(($) => $.personEdit.title)}
            </Button>
            <Button
              variant="outline"
              isDisabled={
                locked ||
                !sourceAvailable ||
                !p ||
                disciplines.isError ||
                disciplines.isFetching ||
                !disciplines.data?.length ||
                (!p.relationships.some(
                  (row) =>
                    row.center_id === scope.centerId &&
                    row.kind === "student" &&
                    row.state === "active",
                ) &&
                  !p.discipline_relationships.some(
                    (row) => row.center_id === scope.centerId && row.kind === "student",
                  ))
              }
              onPress={() => setStudentDiscipline(true)}
            >
              {t(($) => $.studentDiscipline.title)}
            </Button>
          </>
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
                p.relationships.some(
                  (x) =>
                    x.center_id === scope.centerId && x.kind === "student" && x.state === "active",
                )
                  ? $.people.states.active
                  : p.relationships.some(
                        (x) => x.center_id === scope.centerId && x.kind === "student",
                      )
                    ? $.people.states.inactive
                    : $.memberProfile.studentUnknown,
              )
            : t(($) => $.memberProfile.readRequired)
        }
        joined={
          p?.membership_started_at && center
            ? new Intl.DateTimeFormat("tr-TR", {
                dateStyle: "medium",
                timeZone: center.timezone,
              }).format(new Date(p.membership_started_at))
            : null
        }
        actions={[
          ...(["renew", "change"] as const).map((action) => ({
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
          ...(p
            ? [
                {
                  kind: p.relationships.some(
                    (row) =>
                      row.center_id === scope.centerId &&
                      row.kind === "student" &&
                      row.state === "active",
                  )
                    ? ("deactivate" as const)
                    : ("activate" as const),
                  disabled: !sourceAvailable || locked,
                  onPress: () =>
                    setStudentAction(
                      p.relationships.some(
                        (row) =>
                          row.center_id === scope.centerId &&
                          row.kind === "student" &&
                          row.state === "active",
                      )
                        ? "deactivate"
                        : "activate",
                    ),
                },
              ]
            : []),
          {
            kind: "allocate",
            disabled:
              !sourceAvailable ||
              rights.isError ||
              !rights.data ||
              catalog.isError ||
              !catalog.data ||
              locked,
            onPress: () => setSale(true),
          },
          {
            kind: "collect",
            disabled: !sourceAvailable || !currency || locked,
            onPress: () => setCollect(true),
          },
        ]}
        metrics={
          p
            ? profileMetrics(p, t, center?.timezone, f)
            : {
                available: { value: null, detail: null },
                upcoming: { value: null, detail: null },
                debt: { value: null, detail: null },
                attendance: { value: null, detail: null },
              }
        }
        tab={tab}
        onTab={setTab}
        entitlements={presentedRights?.filter((x) => !closedSales.has(x.id)) ?? null}
        past={
          presentedRights
            ?.filter((x) => closedSales.has(x.id))
            .map((x) => ({ id: x.id, title: x.name, date: x.period, detail: x.state })) ?? null
        }
        ledger={null}
        ledgerPanel={
          center && (
            <ProfileLedger
              scope={scope}
              personId={personId}
              sales={
                presentedRights?.map((row) => ({
                  id: row.id,
                  label: `${row.name} · ${row.period}`,
                })) ?? []
              }
              available={!invalid && !rights.isError && Boolean(rights.data)}
              revision={rights.dataUpdatedAt}
              timezone={center.timezone}
              onAccessLost={accessLost}
            />
          )
        }

        negative={{
          limit:
            negativeLimit.isError || negativeLimit.data?.effective_limit == null
              ? t(($) => $.memberProfile.unknown)
              : String(negativeLimit.data.effective_limit),
          used:
            negativeLimit.data && !negativeLimit.isError
              ? t(($) => $.memberProfile.negativeDeficit, {
                  reserved: negativeLimit.data.reserved_deficit,
                  consumed: negativeLimit.data.consumed_deficit,
                })
              : t(($) => $.memberProfile.unknown),
          unitValue: null,
          action: {
            kind: "negative",
            disabled:
              !sourceAvailable ||
              locked ||
              !negativeLimit.data ||
              negativeLimit.isError ||
              negativeLimit.isFetching ||
              negativeLimit.data.personal_override_enabled !== true,
            onPress: () => setEditNegative(true),
          },
          selector: (
            <>
              <Field>
                <FieldLabel htmlFor="profile-negative-discipline">
                  {t(($) => $.memberProfile.fields.disciplineId)}
                </FieldLabel>
                <NativeSelect
                  id="profile-negative-discipline"
                  name="negativeDiscipline"
                  value={negativeDiscipline}
                  disabled={locked || disciplines.isError || !disciplines.data?.length}
                  onChange={(event) => setNegativeDiscipline(event.target.value)}
                >
                  <NativeSelectOption value="">
                    {t(($) => $.memberProfile.choose)}
                  </NativeSelectOption>
                  {(!disciplines.isError ? (disciplines.data ?? []) : []).map((row) => (
                    <NativeSelectOption key={row.id} value={row.id}>
                      {row.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              {negativeLimit.data?.personal_override_enabled !== true &&
                negativeLimit.isSuccess && (
                  <p className="text-sm text-muted-foreground">
                    {t(($) =>
                      negativeLimit.data?.personal_override_enabled === false
                        ? $.memberProfile.personalLimitDisabled
                        : $.memberProfile.negativeReadError,
                    )}
                  </p>
                )}
              {negativeLimit.isFetching && (
                <p role="status">{t(($) => $.memberProfile.negativeReading)}</p>
              )}
              {negativeLimit.isError && (
                <Alert variant="destructive">
                  <AlertDescription>
                    {t(($) => $.memberProfile.negativeReadError)}
                    <Button
                      variant="outline"
                      isDisabled={locked || negativeLimit.isFetching}
                      onPress={() => {
                        void negativeLimit.refetch();
                      }}
                    >
                      {t(($) => $.finance.retry)}
                    </Button>
                  </AlertDescription>
                </Alert>
              )}
            </>
          ),
        }}
        reservations={reservationRows}
        reservationFilter={filter}
        onReservationFilter={(value) => {
          if (locked || value === filter) return;
          setReservationIndex(0);
          setReservationCursors([undefined]);
          queries.removeQueries({
            queryKey: [
              "profile-reservations",
              scope.accountId,
              scope.orgId,
              scope.centerId,
              personId,
            ],
          });
          setFilter(value);
        }}
        reservationFiltersDisabled={locked}
        reservationRegionRef={reservationRegion}
        reservationFooter={
          (reservationIndex > 0 ||
            reservations.data?.nextCursor ||
            reservations.isError ||
            reservations.data?.partial) && (
            <div className="mt-3 flex flex-col gap-3">
              {(reservations.isError || reservations.data?.partial) && (
                <Alert variant={reservations.isError ? "destructive" : "default"}>
                  <AlertDescription>
                    {t(($) =>
                      reservations.isError
                        ? $.memberProfile.reservationReadError
                        : $.memberProfile.reservationPartial,
                    )}
                  </AlertDescription>
                </Alert>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {(reservationIndex > 0 || reservations.data?.nextCursor) && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      isDisabled={locked || reservations.isFetching || reservationIndex === 0}
                      onPress={() => setReservationIndex((i) => i - 1)}
                    >
                      {t(($) => $.memberProfile.reservationPrevious)}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      isDisabled={
                        locked ||
                        reservations.isFetching ||
                        reservations.isError ||
                        !reservations.data?.nextCursor
                      }
                      onPress={() => {
                        const cursor = reservations.data?.nextCursor;
                        if (cursor) {
                          setReservationCursors((old) => [
                            ...old.slice(0, reservationIndex + 1),
                            cursor,
                          ]);
                          setReservationIndex((i) => i + 1);
                        }
                      }}
                    >
                      {t(($) => $.memberProfile.reservationNext)}
                    </Button>
                  </>
                )}
                {(reservations.isError || reservations.data?.partial) && (
                  <Button
                    size="sm"
                    variant="outline"
                    isDisabled={locked || reservations.isFetching}
                    onPress={() => {
                      void reservations.refetch();
                    }}
                  >
                    {t(($) => $.memberProfile.reservationRetry)}
                  </Button>
                )}
              </div>
            </div>
          )
        }
        payments={f && center ? profilePaymentRows(f, center.timezone, t) : null}
        debt={
          p?.member_summary?.debt.status === "available"
            ? p.member_summary.debt.by_currency.length
              ? p.member_summary.debt.by_currency
                  .map((x) => formatMinorAmount(x.remaining_minor, x.currency))
                  .join(" · ")
              : currency
                ? formatMinorAmount("0", currency, { trimZeroFraction: true })
                : t(($) => $.people.rowSummary.noDebt)
            : f
              ? scopedProfileDebt(f)
              : null
        }
        contacts={contactRows}
        contactsAccountManaged={contactsAccountManaged}
        scope={scope}
        navigationDisabled={locked}
        loading={person.isPending}
        notice={notices}
        paymentScope={
          <MemberFinanceScope
            key={currency ?? ""}
            currency={currency ?? ""}
            disabled={!sourceAvailable || locked}
            onRead={(code) => {
              setCurrency(code);
              setIndex(0);
              setCursors([undefined]);
            }}
          />
        }
        paymentPagination={
          currency &&
          (index > 0 || f?.movements.next_cursor) && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                isDisabled={index === 0 || locked || finance.isFetching}
                onPress={() => setIndex((x) => x - 1)}
              >
                {t(($) => $.finance.previous)}
              </Button>
              <Button
                size="sm"
                variant="outline"
                isDisabled={!f?.movements.next_cursor || locked || finance.isFetching}
                onPress={() => {
                  const next = f?.movements.next_cursor;
                  if (next) {
                    setCursors((old) => [...old.slice(0, index + 1), next]);
                    setIndex((x) => x + 1);
                  }
                }}
              >
                {t(($) => $.finance.next)}
              </Button>
            </div>
          )
        }
      />
      {freezeTarget && (sourceAvailable || preservePending) && (
        <FreezeEditor
          key={`${freezeTarget.saleId}:${freezeTarget.freezeId ?? "new"}`}
          scope={scope}
          personId={personId}
          personLabel={p?.display_name ?? ""}
          action={freezeTarget.action}
          saleId={freezeTarget.saleId}
          freezeId={freezeTarget.freezeId}
          sourceLabel={freezeTarget.label}
          endDate={freezeTarget.endDate}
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
      {rightTarget && (sourceAvailable || preservePending) && (
        <RightAdjustmentEditor
          key={`${rightTarget.saleId}:${rightTarget.action}`}
          scope={scope}
          personId={personId}
          personLabel={p?.display_name ?? ""}
          action={rightTarget.action}
          saleId={rightTarget.saleId}
          sourceLabel={rightTarget.label}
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
      {editNegative &&
        center &&
        negativeLimit.data &&
        selectedNegativeDiscipline &&
        (sourceAvailable || preservePending) && (
          <NegativeLimitEditor
            scope={scope}
            personId={personId}
            personLabel={p?.display_name ?? ""}
            discipline={selectedNegativeDiscipline}
            initialLimit={negativeLimit.data.override ?? negativeLimit.data.effective_limit}
            timezone={center.timezone}
            sourceAvailable={sourceAvailable}
            onClose={() => setEditNegative(false)}
            onLockChange={changeLock}
            onAccessLost={accessLost}
            onRefresh={async (result, assertCurrent) => {
              assertCurrent();
              await Promise.all([
                cacheVerifiedReadback(queries, negativeKey, result.limit),
                cacheVerifiedReadback(queries, rightsKey, result.rights),
              ]);
              await invalidateMemberReservationViews(queries, scope, personId, {
                verifiedProfileRights: true,
              });
              assertCurrent();
              await person.refetch({ throwOnError: true });
            }}
          />
        )}
      {cancelTarget && (sourceAvailable || preservePending) && (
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
            await queries.fetchQuery({
              queryKey: [
                "profile-reservations",
                scope.accountId,
                scope.orgId,
                scope.centerId,
                personId,
                filter,
                undefined,
              ],
              queryFn: (readContext) =>
                readMemberReservations(
                  scope,
                  personId,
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
      {sale && center && (sourceAvailable || preservePending) && (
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
          onClose={() => setSale(false)}
          onLockChange={changeLock}
          onAccessLost={accessLost}
          onRefresh={async (result, assertCurrent) => {
            await invalidateFinanceViews(queries, scope, personId, result.finance.currency);
            assertCurrent();
            await Promise.all([
              cacheVerifiedReadback(queries, rightsKey, result.entitlements),
              cacheVerifiedReadback(
                queries,
                financeKey(result.finance.currency, undefined),
                result.finance,
              ),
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
            setCurrency(result.finance.currency);
            setIndex(0);
            setCursors([undefined]);
            await person.refetch({ throwOnError: true });
          }}
          onCollect={(code) => {
            setCurrency(code);
            setSale(false);
            setCollect(true);
          }}
        />
      )}
      {personEditor}
      {studentDiscipline && p && disciplines.data && (sourceAvailable || preservePending) && (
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
      {studentAction && (sourceAvailable || preservePending) && (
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
            await invalidatePeoplePages(queries, scope);
            void rights.refetch();
          }}
        />
      )}
      {lifecycle && center && (sourceAvailable || preservePending) && (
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
              setIndex(0);
              setCursors([undefined]);
            }
            await Promise.all([
              invalidateMemberReservationViews(queries, scope, personId, {
                verifiedProfileRights: true,
              }),
              invalidateProductSalesViews(queries, scope),
            ]);
            assertCurrent();
            await person.refetch({ throwOnError: true });
          }}
        />
      )}
      {collect && currency && center && (sourceAvailable || preservePending) && (
        <CollectionEditor
          key={`${personId}:${currency}`}
          scope={scope}
          selection={{ personId, currency }}
          personLabel={p?.display_name ?? t(($) => $.memberProfile.title)}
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
            ]);
            assertCurrent();
            setCursors([undefined]);
            setIndex(0);
          }}
        />
      )}
    </>
  );
}
