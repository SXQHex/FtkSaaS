import { CommandRecovery } from "./command-recovery";
import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { formatDisplayDateRange, localDay } from "../../lib/display-date-time";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import type { ClientScope } from "../../lib/scoped-backend";
import type { EntitlementView, ProductView, ManagementStateView } from "@ftksaas/api-contracts";
import { readIntoCurrentQuery } from "../../lib/cache-invalidation";
import { invalidateEventViews } from "../events/event-query";
import { invalidateMemberReservationViews } from "../member-reservations/member-reservations-query";
import { formatMinorAmount } from "../../lib/money";
import { SaleEventCancellation } from "./sale-event-cancellation";
import type { Fact } from "@/components/fact-list";
import { MemberActionSheet } from "@/components/member-action-sheet";
import {
  affectedReservations,
  emptyMemberDraft,
  followPackageLength,
  operatorSaleDraft,
  type MemberDraft,
} from "./member-draft";
import { newSaleFacts, saleProductDetail, type SaleProductNames } from "./sale-product-details";
import { readProfileCatalog, readProfileRights } from "./profile-read";
import { useCompletion } from "@/lib/completion-notice";
import { useMemberCommand } from "./use-member-command";
import {
  readSaleInventory,
  sameSaleInventory,
  previewSaleLifecycle,
  saleLifecycleIntent,
  writeSaleLifecycle,
  readSaleLifecycleReceipt,
  readSaleLifecycleResult,
  type SaleLifecycleAction,
  type LifecycleReview,
} from "./sale-lifecycle";
import { Field, FieldLabel, FieldError } from "@ftksaas/ui/components/field";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { ReadRetryButton } from "@/components/read-retry-button";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";

export function SaleLifecycleEditor({
  scope,
  personId,
  personLabel,
  action,
  initialSaleId,
  sources,
  sourceNames,
  reservations,
  products,
  productNames,
  sourceAvailable,
  packageTerms,
  canCollect,
  onClose,
  onLockChange,
  onAccessLost,
  onRefresh,
}: {
  scope: ClientScope;
  personId: string;
  personLabel: string;
  action: SaleLifecycleAction;
  initialSaleId?: string;
  sources: EntitlementView[];
  sourceNames: Record<string, string>;
  /** Reservations the page already shows; an affected one is named from here. */
  reservations: { id: string; label: string }[];
  products: ProductView[];
  productNames: SaleProductNames;
  sourceAvailable: boolean;
  packageTerms: boolean;
  canCollect: boolean;
  onClose: () => void;
  onLockChange: (value: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
  onRefresh: (
    result: Awaited<ReturnType<typeof readSaleLifecycleResult>>,
    assertCurrent: () => void,
  ) => Promise<void>;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation(),
    queries = useQueryClient();
  const firstSale = initialSaleId ?? (sources.length === 1 ? sources[0]!.sale_id : "");
  // A renewal continues where the source ends; the other actions start today.
  const startingDraft = (id: string): MemberDraft => {
    const row = sources.find((item) => item.sale_id === id);
    const today = row ? localDay(new Date(), row.timezone) : "";
    return {
      ...emptyMemberDraft(),
      startDate: action === "renew" && row && row.end_date > today ? row.end_date : today,
    };
  };
  const [saleId, setSaleId] = useState(firstSale),
    [enteredDraft, setDraft] = useState(() => startingDraft(firstSale)),
    [review, setReview] = useState<LifecycleReview>(),
    [preparing, setPreparing] = useState(false),
    [eventLocked, setEventLocked] = useState(false),
    [eventTarget, setEventTarget] = useState<ManagementStateView>(),
    [error, setError] = useState(false),
    [errors, setErrors] = useState<Partial<Record<keyof MemberDraft, string>>>({}),
    [invalidSource, setInvalidSource] = useState(false);
  const selected = products.find((row) => row.version_id === enteredDraft.productVersionId);
  const draft = packageTerms ? operatorSaleDraft(enteredDraft, selected) : enteredDraft;
  const undefinedPeriod =
    packageTerms && selected !== undefined && !selected.terms.suggested_validity_days;
  const sourceInput = useRef<HTMLSelectElement>(null),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const source = sources.find((row) => row.sale_id === saleId);
  const inventoryKey = [
    "sale-lifecycle-inventory",
    scope.accountId,
    scope.orgId,
    scope.centerId,
    personId,
    saleId,
  ];
  const inventory = useQuery({
    queryKey: inventoryKey,
    queryFn: (readContext) => readSaleInventory(scope, saleId, readContext),
    enabled: action === "change" && Boolean(source) && sourceAvailable,
    retry: false,
  });
  useEffect(() => {
    if (inventory.error) onAccessLost(inventory.error);
  }, [inventory.error, onAccessLost]);
  const command = useMemberCommand({
    write: writeSaleLifecycle,
    readReceipt: readSaleLifecycleReceipt,
    readResult: readSaleLifecycleResult,
    onAccessLost,
    onRefresh,
  });
  const locked = preparing || command.locked || eventLocked;
  const commandState = command.state;
  useCompletion(
    commandState === "saved" ? t(($) => $.memberProfile.lifecycle.saved[action]) : undefined,
    onClose,
  );
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  async function prepare() {
    if (
      locked ||
      undefinedPeriod ||
      !sourceAvailable ||
      !["ready", "stale", "rejected"].includes(command.state)
    )
      return;
    setError(false);
    setErrors({});
    if (!source) {
      setInvalidSource(true);
      sourceInput.current?.focus();
      return;
    }
    const shape =
      action === "terminate"
        ? z.object({ reason: z.string().trim().min(1) })
        : z.object({
            productVersionId: z.uuid(),
            startDate: z.iso.date(),
            endDate: z.iso.date(),
            ...(action === "change" ? { reason: z.string().trim().min(1) } : {}),
          });
    const parsed = shape.safeParse(draft);
    if (!parsed.success) {
      const next: Partial<Record<keyof MemberDraft, string>> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as keyof MemberDraft;
        next[key] = t(($) => $.memberProfile.lifecycle.required);
      }
      setErrors(next);
      return;
    }
    if (
      inventory.data?.items.some(
        (row) => row.entity?.type === "reservations" && !draft.reservations[row.entity.id],
      )
    ) {
      setErrors({ reservations: t(($) => $.memberProfile.lifecycle.required) });
      return;
    }
    command.reset();
    setReview(undefined);
    setPreparing(true);
    try {
      const [rights, catalog, currentInventory] = await Promise.all([
        readProfileRights(scope, personId),
        action === "terminate" ? Promise.resolve([]) : readProfileCatalog(scope),
        action === "change" ? readSaleInventory(scope, saleId) : Promise.resolve(undefined),
      ]);
      const current = rights.find((row) => row.sale_id === saleId);
      if (
        !current ||
        current.sale_version !== source.sale_version ||
        current.end_date !== source.end_date ||
        (action === "change" &&
          (!inventory.data ||
            inventory.isError ||
            !currentInventory ||
            !sameSaleInventory(currentInventory, inventory.data)))
      )
        throw new Error("SALE_LIFECYCLE_SOURCE_CHANGED");
      const product = catalog.find((row) => row.version_id === draft.productVersionId);
      const next = await previewSaleLifecycle(
        scope,
        personId,
        current,
        action,
        packageTerms ? operatorSaleDraft(draft, product) : draft,
        product,
        currentInventory,
        canCollect,
      );
      if (!mounted.current) return;
      // Changing or ending a package closes a right, so both always wait for the confirmation.
      if (action !== "renew" || next.preview.blockers.length) setReview(next);
      else void command.start(saleLifecycleIntent(next));
    } catch (failure) {
      if (mounted.current && !onAccessLost(failure)) {
        setError(true);
        if (action === "change") {
          setDraft((value) => ({ ...value, reservations: {} }));
          void inventory.refetch();
        }
      }
    } finally {
      if (mounted.current) setPreparing(false);
    }
  }
  const displayInstant = (value: string) =>
    displayDateTime({
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: source?.timezone,
    }).format(new Date(value));
  const summary: Fact[] = selected ? newSaleFacts(selected, draft, t) : [];
  if (source && action === "renew" && draft.startDate && draft.endDate) {
    const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;
    const gap = days(source.end_date, draft.startDate);
    const overlap = Math.min(
      days(draft.startDate, source.end_date),
      days(source.start_date, source.end_date),
      days(source.start_date, draft.endDate),
      days(draft.startDate, draft.endDate),
    );
    if (gap > 0 || overlap > 0)
      summary.push({
        id: "period",
        label: t(($) =>
          gap > 0 ? $.memberProfile.lifecycle.gap : $.memberProfile.lifecycle.overlap,
        ),
        value: t(($) => $.memberProfile.dayCount, { count: gap > 0 ? gap : overlap }),
      });
  }
  if (source && action !== "renew")
    summary.unshift({
      id: "closing",
      label: sourceNames[source.sale_id] ?? t(($) => $.memberProfile.product),
      value: t(($) => $.memberProfile.lifecycle.closes),
      ...(source.kind === "credits" && source.available
        ? {
            detail: t(($) => $.memberProfile.lifecycle.closingLessons, { count: source.available }),
          }
        : {}),
    });
  const affected: Fact[] = [];
  if (review) {
    const refund = review.preview.sale_lifecycle?.refund;
    affected.push(...summary);
    if (refund)
      affected.push(
        {
          id: "refund",
          label: t(($) => $.memberProfile.lifecycle.debtReduction),
          value: formatMinorAmount(refund.debt_reduction_minor, refund.currency),
        },
        {
          id: "credit",
          label: t(($) => $.memberProfile.lifecycle.creditAdded),
          value: formatMinorAmount(refund.credit_added_minor, refund.currency),
        },
      );
    const named = (kept: boolean) =>
      review.preview.effects
        .filter((row) => row.entity.type === "reservations" && (row.action !== "cancel") === kept)
        .map(({ entity: { id } }) => {
          const starts = review.inventory?.items.find((row) => row.entity?.id === id)
            ?.sale_change_record?.starts_at;
          return starts
            ? { id, label: displayInstant(starts) }
            : (reservations.find((row) => row.id === id) ?? { id });
        });
    const cancelled = named(false),
      kept = named(true);
    if (cancelled.length) affected.push(affectedReservations(t, cancelled, false));
    if (kept.length) affected.push(affectedReservations(t, kept));
  }
  const hasEvents = inventory.data?.items.some((row) => row.entity?.type === "event_registrations");
  return (
    <MemberActionSheet
      action={action}
      personLabel={personLabel}
      sourceLabel={
        source
          ? `${sourceNames[source.sale_id] ?? ""} · ${formatDisplayDateRange(source.start_date, source.end_date)}`
          : ""
      }
      draft={draft}
      onDraft={(value) => {
        if (!locked) {
          setDraft(followPackageLength(value, enteredDraft, products));
          setErrors({});
          setReview(undefined);
          command.reset();
        }
      }}
      sourceSelection={
        !initialSaleId && (
          <Field data-invalid={invalidSource}>
            <FieldLabel htmlFor="lifecycle-sale">
              {t(($) => $.memberProfile.lifecycle.source)}
            </FieldLabel>
            <NativeSelect
              ref={sourceInput}
              id="lifecycle-sale"
              name="sourceSaleId"
              value={saleId}
              disabled={locked}
              required
              aria-invalid={invalidSource}
              aria-describedby={invalidSource ? "lifecycle-source-error" : undefined}
              onChange={(event) => {
                setSaleId(event.target.value);
                setEventTarget(undefined);
                setDraft(startingDraft(event.target.value));
                setInvalidSource(false);
                setReview(undefined);
                command.reset();
              }}
            >
              <NativeSelectOption value="">{t(($) => $.memberProfile.choose)}</NativeSelectOption>
              {sources.map((row) => (
                <NativeSelectOption key={row.sale_id} value={row.sale_id}>
                  {sourceNames[row.sale_id] ? `${sourceNames[row.sale_id]} · ` : ""}
                  {formatDisplayDateRange(row.start_date, row.end_date)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <FieldError id="lifecycle-source-error">
              {invalidSource ? t(($) => $.memberProfile.lifecycle.required) : undefined}
            </FieldError>
          </Field>
        )
      }
      products={products.map((row) => ({
        id: row.version_id,
        name: row.terms.name,
        detail: saleProductDetail(row, productNames, t),
      }))}
      disciplines={[]}
      reservations={
        inventory.isError
          ? []
          : (inventory.data?.items
              .filter((row) => row.entity?.type === "reservations")
              .map((row) => ({
                id: row.entity!.id,
                label: displayInstant(row.sale_change_record!.starts_at),
              })) ?? [])
      }
      inventoryAvailable={!inventory.isError && Boolean(inventory.data) && !hasEvents}
      summary={summary}
      affected={review && !review.preview.blockers.length ? affected : undefined}
      errors={errors}
      pending={command.locked || eventLocked}
      busy={preparing || command.busy}
      readOnly={preparing || !sourceAvailable || command.state === "saved"}
      onClose={() => {
        if (!locked) onClose();
      }}
      packageTerms={packageTerms}
      canCollect={canCollect}
      onSubmit={
        undefinedPeriod || hasEvents
          ? undefined
          : () => {
              void prepare();
            }
      }
      onDismiss={() => setReview(undefined)}
      onConfirm={() => {
        try {
          if (review && sourceAvailable) void command.start(saleLifecycleIntent(review));
        } catch {
          setError(true);
        }
        setReview(undefined);
      }}
      notice={
        <>
          {undefinedPeriod && (
            <Alert>
              <AlertDescription role="status">
                {t(($) => $.memberProfile.packagePeriodMissing)}
              </AlertDescription>
            </Alert>
          )}
          {(error || inventory.isError) && (
            <Alert variant="destructive">
              <AlertDescription>{t(($) => $.memberProfile.lifecycle.sourceError)}</AlertDescription>
            </Alert>
          )}
          {!inventory.isError &&
            inventory.data?.items
              .filter((row) => row.entity?.type === "event_registrations")
              .map((row) => (
                <Button
                  key={row.entity!.id}
                  variant="outline"
                  isDisabled={locked || !sourceAvailable}
                  onPress={() => setEventTarget(structuredClone(row))}
                >
                  {t(($) => $.memberProfile.lifecycle.eventCancellation)} ·{" "}
                  {displayInstant(row.sale_change_record!.starts_at)}
                </Button>
              ))}
          {eventTarget && (
            <>
              <SaleEventCancellation
                key={eventTarget.entity!.id}
                scope={scope}
                row={eventTarget}
                label={displayInstant(eventTarget.sale_change_record!.starts_at)}
                disabled={preparing || command.locked || !sourceAvailable}
                onClose={() => setEventTarget(undefined)}
                onLockChange={setEventLocked}
                onAccessLost={onAccessLost}
                onRefresh={async (target, assertCurrent) => {
                  await Promise.all([
                    invalidateEventViews(queries, target.scope, target.eventId, {
                      finance: true,
                      personId,
                    }),
                    invalidateMemberReservationViews(queries, target.scope, personId),
                  ]);
                  assertCurrent();
                  const [rows] = await Promise.all([
                    readProfileRights(scope, personId),
                    readIntoCurrentQuery(queries, inventoryKey, () =>
                      readSaleInventory(scope, saleId),
                    ),
                  ]);
                  assertCurrent();
                  await onRefresh({ rows, finance: undefined }, assertCurrent);
                }}
              />
            </>
          )}
          {hasEvents && (
            <Alert>
              <AlertDescription>{t(($) => $.memberProfile.lifecycle.eventsBlock)}</AlertDescription>
            </Alert>
          )}
          {review?.preview.blockers.length ? (
            <Alert variant="destructive">
              <AlertDescription>
                {t(($) => $.memberProfile.saleBlocked)}
                {review.preview.blockers.map((row, index) => (
                  <p key={index}>
                    {row.code === "DOCUMENT_REQUIRED"
                      ? t(($) => $.memberProfile.saleDocumentRequired)
                      : t(($) => $.finance.conditionsRejected)}
                  </p>
                ))}
              </AlertDescription>
            </Alert>
          ) : null}
          {commandState !== "ready" && commandState !== "writing" && commandState !== "saved" && (
            <p role="status">{t(($) => $.memberProfile.lifecycle.states[commandState])}</p>
          )}
          <CommandRecovery command={command} />
          {action === "change" && inventory.isError && (
            <ReadRetryButton
              isDisabled={locked || inventory.isFetching}
              onPress={() => {
                setDraft((value) => ({ ...value, reservations: {} }));
                setEventTarget(undefined);
                void inventory.refetch();
              }}
            />
          )}
        </>
      }
    />
  );
}
