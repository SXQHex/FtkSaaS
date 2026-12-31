import { CommandRecovery } from "./command-recovery";
import { localDay } from "../../lib/display-date-time";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { MemberActionSheet } from "@/components/member-action-sheet";
import {
  emptyMemberDraft,
  followPackageLength,
  operatorSaleDraft,
  type MemberDraft,
} from "./member-draft";
import { previewSale, saleIntent, type SaleReview, type SaleResult } from "./sale";
import { saleProductDetail, newSaleFacts, type SaleProductNames } from "./sale-product-details";
import { readProfileCatalog } from "./profile-read";
import { useCompletion } from "@/lib/completion-notice";
import { useMemberCommand } from "./use-member-command";
import { writeSale, readSaleReceipt, readSaleResult } from "./sale";
import type { ClientScope } from "../../lib/scoped-backend";
import type { ProductView } from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
import { parseMajorAmount } from "../../lib/money";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
export function SaleEditor({
  scope,
  personId,
  personLabel,
  timezone,
  products,
  productNames,
  sourceAvailable,
  packageTerms,
  canCollect,
  onClose,
  onRefresh,
  onCollect,
  onLockChange,
  onAccessLost,
}: {
  scope: ClientScope;
  personId: string;
  personLabel: string;
  timezone: string;
  products: ProductView[];
  productNames: SaleProductNames;
  sourceAvailable: boolean;
  packageTerms: boolean;
  canCollect: boolean;
  onClose: () => void;
  onRefresh: (result: SaleResult, assertCurrent: () => void) => Promise<void>;
  onCollect?: (currency: string) => void;
  onLockChange: (locked: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
}) {
  const { t } = useTranslation(),
    [enteredDraft, setDraft] = useState<MemberDraft>(() => ({
      ...emptyMemberDraft(),
      startDate: localDay(new Date(), timezone),
    })),
    [review, setReview] = useState<SaleReview>(),
    [collects, setCollects] = useState(false),
    [preparing, setPreparing] = useState(false),
    [error, setError] = useState<string>(),
    [errors, setErrors] = useState<Partial<Record<keyof MemberDraft, string>>>({});
  const selected = products.find((row) => row.version_id === enteredDraft.productVersionId);
  const draft = packageTerms ? operatorSaleDraft(enteredDraft, selected) : enteredDraft;
  const undefinedPeriod =
    packageTerms && selected !== undefined && !selected.terms.suggested_validity_days;
  const purchase = useRef<SaleReview | undefined>(undefined);
  const mounted = useRef(true),
    executing = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const command = useMemberCommand({
    write: writeSale,
    readReceipt: readSaleReceipt,
    readResult: readSaleResult,
    onAccessLost,
    onRefresh,
  });
  const locked = preparing || command.locked;
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  async function prepare() {
    if (
      executing.current ||
      command.locked ||
      !sourceAvailable ||
      undefinedPeriod ||
      !["ready", "stale", "rejected"].includes(command.state)
    )
      return;
    command.reset();
    executing.current = true;
    setPreparing(true);
    setReview(undefined);
    setErrors({});
    setError(undefined);
    try {
      const catalog = await readProfileCatalog(scope);
      if (!mounted.current) return;
      const product = catalog.find((x) => x.version_id === draft.productVersionId);
      if (!product) {
        setErrors({ productVersionId: t(($) => $.memberProfile.saleErrors.productVersionId) });
        return;
      }
      const input = packageTerms ? operatorSaleDraft(draft, product) : draft;
      const netMinor =
        input.netMinor === "" ? "" : parseMajorAmount(input.netMinor, product.terms.currency);
      if (netMinor === undefined) {
        setErrors({ netMinor: t(($) => $.memberProfile.saleErrors.netMinor) });
        setError(t(($) => $.memberProfile.saleInvalid));
        return;
      }
      const next = await previewSale(
        scope,
        personId,
        timezone,
        product,
        { ...input, netMinor },
        purchase.current,
        canCollect,
      );
      if (mounted.current) {
        purchase.current =
          next.request.document_purchase_id ||
          next.preview.blockers.some((blocker) => blocker.code === "DOCUMENT_REQUIRED")
            ? next
            : undefined;
        if (next.preview.sale.deficits.length || next.preview.blockers.length) setReview(next);
        else apply(next);
      }
    } catch (failure) {
      if (!mounted.current) return;
      if (failure instanceof z.ZodError) {
        const fields: Partial<Record<keyof MemberDraft, string>> = {};
        for (const issue of failure.issues) {
          const field = issue.path[0];
          if (
            field === "productVersionId" ||
            field === "startDate" ||
            field === "endDate" ||
            field === "netMinor"
          )
            fields[field] = t(($) => $.memberProfile.saleErrors[field]);
        }
        setErrors(fields);
        setError(t(($) => $.memberProfile.saleInvalid));
      } else if (failure instanceof BackendError && failure.code === "FORBIDDEN")
        setError(t(($) => $.memberProfile.saleAuthorityUnavailable));
      else if (
        packageTerms &&
        failure instanceof BackendError &&
        failure.code === "POLICY_NOT_CONFIGURED"
      )
        setError(t(($) => $.memberProfile.packagePeriodMissing));
      else if (!onAccessLost(failure)) setError(t(($) => $.memberProfile.salePreviewError));
    } finally {
      executing.current = false;
      if (mounted.current) setPreparing(false);
    }
  }
  function apply(value: SaleReview) {
    setReview(undefined);
    if (!sourceAvailable) return;
    try {
      const intent = saleIntent(value);
      setCollects(value.collectAfterSale);
      void command.start(intent);
    } catch {
      setError(t(($) => $.memberProfile.saleStale));
    }
  }
  const summary = selected ? newSaleFacts(selected, draft, t) : [];
  const state = command.state;
  useCompletion(state === "saved" ? t(($) => $.memberProfile.saleSaved) : undefined, () => {
    if (collects && selected && onCollect) onCollect(selected.terms.currency);
    else onClose();
  });
  const message =
    state === "saved-unread"
      ? t(($) => $.memberProfile.saleUnread)
      : state === "unknown"
        ? t(($) => $.finance.unknownWrite)
        : state === "pending"
          ? t(($) => $.finance.pending)
          : state === "stale"
            ? t(($) => $.memberProfile.saleStale)
            : state === "rejected"
              ? t(($) => $.memberProfile.saleRejected)
              : undefined;
  return (
    <MemberActionSheet
      action="allocate"
      personLabel={personLabel}
      sourceLabel=""
      draft={draft}
      priceCurrency={selected?.terms.currency}
      products={products.map((row) => ({
        id: row.version_id,
        name: row.terms.name,
        detail: saleProductDetail(row, productNames, t),
      }))}
      disciplines={[]}
      reservations={[]}
      inventoryAvailable={false}
      summary={summary}
      affected={
        review && !review.preview.blockers.length
          ? [
              ...summary,
              ...review.preview.sale.deficits.map((row) => ({
                id: row.deficit_id,
                label: t(($) =>
                  row.state === "consumed"
                    ? $.memberProfile.saleConsumedDeficit
                    : $.memberProfile.saleReservedDeficit,
                ),
                value: `${row.quantity} · ${t(($) => (row.settles ? $.memberProfile.saleSettles : $.memberProfile.saleUnsettled))}`,
              })),
            ]
          : undefined
      }
      errors={errors}
      pending={command.locked}
      busy={preparing || command.busy}
      readOnly={preparing || !sourceAvailable || state === "saved"}
      packageTerms={packageTerms}
      canCollect={canCollect}
      notice={
        <>
          {undefinedPeriod && (
            <Alert>
              <AlertDescription role="status">
                {t(($) => $.memberProfile.packagePeriodMissing)}
              </AlertDescription>
            </Alert>
          )}
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {review && review.preview.blockers.length > 0 && (
            <Alert variant="destructive">
              <AlertDescription>
                <p>{t(($) => $.memberProfile.saleBlocked)}</p>
                {review.preview.blockers.map((blocker, index) => (
                  <p key={index}>
                    {t(($) =>
                      blocker.code === "DOCUMENT_REQUIRED"
                        ? $.memberProfile.saleDocumentRequired
                        : [
                              "PLAN_FEATURE_UNAVAILABLE",
                              "SUBSCRIPTION_RESTRICTED",
                              "BILLING_OPERATION_RESTRICTED",
                            ].includes(blocker.code)
                          ? $.finance.planRestricted
                          : $.finance.conditionsRejected,
                    )}
                  </p>
                ))}
              </AlertDescription>
            </Alert>
          )}
          {message && (
            <Alert>
              <AlertDescription>{message}</AlertDescription>
            </Alert>
          )}
          <CommandRecovery command={command} />
        </>
      }
      onClose={() => {
        if (!command.locked) onClose();
      }}
      onDraft={(value) => {
        if (!locked) {
          setDraft(followPackageLength(value, enteredDraft, products));
          setReview(undefined);
          setErrors({});
          setError(undefined);
        }
      }}
      onSubmit={
        sourceAvailable && !undefinedPeriod
          ? () => {
              void prepare();
            }
          : undefined
      }
      onDismiss={() => setReview(undefined)}
      onConfirm={() => {
        if (review) apply(review);
      }}
    />
  );
}
