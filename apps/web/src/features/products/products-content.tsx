import { affectedProductQueryFamilies, productsKeys } from "./products-query";
import {
  capturePrivateReadback,
  cacheVerifiedReadback,
  invalidateAndReadFirstPage,
} from "../../lib/cache-invalidation";
import { useWorkspaceQuery } from "../workspace/workspace-query";
import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import {
  ProductsView,
  type ProductRow,
  type ProductFilter,
  type ProductSummary,
} from "./products-view";
import { ProductEditor, ProductArchiveDialog, type ProductDraft } from "./product-editor";
import { ProductHistory } from "./product-history";
import {
  productDraft,
  productDraftErrors,
  productDraftFields,
  type ProductDraftField,
  productIntent,
  pricePerLesson,
  productStateIntent,
  productUsage,
  productScopesEditable,
  productDraftIntent,
  readProductDraft,
  readProductsManagementPage,
  type ProductPublishIntent,
} from "./products";
import { useProductCommand, type ProductReadback } from "./use-product-command";
import { readDisciplineCatalog } from "../settings/discipline-reader";
import {
  hasCenterPermission,
  hasWorkspaceManagementScope,
  workspaceRoles,
} from "../workspace/workspace";
import { readProfileCatalog } from "../member-profile/profile-read";
import type { ClientScope } from "../../lib/scoped-backend";
import type { ProductManagementEntry, ProductTerms, ProductView } from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
import { useCompletion } from "@/lib/completion-notice";
import { formatMinorAmount } from "../../lib/money";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";

const emptySummary: ProductSummary = {
  onSale: null,
  live: null,
  recentSales: null,
  recentRevenue: null,
  activeHolders: null,
};

export function ProductsContent({
  scope,
  onLockChange,
  preservePending = false,
}: {
  scope: ClientScope;
  onLockChange: (locked: boolean) => void;
  preservePending?: boolean;
}) {
  const { t } = useTranslation(),
    router = useRouter(),
    queries = useQueryClient();
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]),
    [pageIndex, setPageIndex] = useState(0);
  const [editor, setEditor] = useState<{
    base?: ProductManagementEntry;
    saleAction?: "open" | "close";
  } | null>(null);
  const [search, setSearch] = useState(""),
    [searchQuery, setSearchQuery] = useState("");
  const [filter, setFilter] = useState<ProductFilter>("all");
  useEffect(() => {
    if (search === searchQuery) return;
    const timer = setTimeout(() => {
      setSearchQuery(search);
      setCursors([undefined]);
      setPageIndex(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search, searchQuery]);
  const workspace = useWorkspaceQuery(scope.accountId, scope.orgId, false);
  const current =
    (!workspace.isError || preservePending) &&
    workspace.data?.selected?.id === scope.orgId &&
    workspace.data.centers.some((row) => row.id === scope.centerId && row.accessible)
      ? workspace.data
      : undefined;
  const canWrite = !workspace.isError && hasWorkspaceManagementScope(current, scope.centerId);
  const canManage = hasCenterPermission(current, scope.centerId, "product.manage");
  const catalog = useQuery({
    queryKey: ["profile-catalog", scope.accountId, scope.orgId, scope.centerId],
    queryFn: (context) => readProfileCatalog(scope, context),
    enabled: Boolean(current) && !canManage,
    retry: false,
  });
  const query = useQuery({
    queryKey: [
      "products-management",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      filter,
      searchQuery,
      cursors[pageIndex],
    ],
    queryFn: (context) =>
      readProductsManagementPage(scope, filter, searchQuery, cursors[pageIndex], context),
    enabled: Boolean(current) && canManage,
    retry: false,
  });
  const scopeLabels = (row: ProductView) =>
    row.terms.scopes.map((item) =>
      [
        item.scope_kind.startsWith("organization_")
          ? t(($) => $.products.organizationScope)
          : (current?.centers.find((center) => center.id === item.center_id)?.name ??
            t(($) => $.products.centerScope)),
        item.discipline_id
          ? t(($) => $.products.disciplineScope)
          : t(($) => $.products.allDisciplines),
        ...(item.class_id ? [t(($) => $.products.classRestricted)] : []),
        ...(item.event_id ? [t(($) => $.products.eventRestricted)] : []),
      ].join(" · "),
    );
  const productFacts = (row: ProductView) => {
    const terms = row.terms;
    const unitMinor = pricePerLesson(terms.price_minor, terms.credits);
    return {
      id: row.id,
      name: terms.name,
      kind: terms.kind === "timed" ? t(($) => $.products.timed) : t(($) => $.products.creditKind),
      scope: scopeLabels(row).join("; "),
      usage: productUsage(terms.scopes).map((usage) =>
        usage === "group"
          ? t(($) => $.products.groupBadge)
          : usage === "private"
            ? t(($) => $.products.privateBadge)
            : t(($) => $.products.eventBadge),
      ),
      allowance:
        terms.kind === "credits"
          ? typeof terms.credits !== "number"
            ? t(($) => $.products.unknown)
            : t(($) => $.products.creditAllowance, { count: terms.credits })
          : terms.quota
            ? t(($) => $.products.timed)
            : t(($) => $.products.unlimitedLessons),
      conditions: [
        typeof terms.suggested_validity_days === "number"
          ? t(($) => $.products.validityDays, { count: terms.suggested_validity_days })
          : t(($) => $.products.validityAtSale),
        ...(terms.quota
          ? [
              t(($) => $.products.quotaDisplay, {
                period:
                  terms.quota.period === "week"
                    ? t(($) => $.products.week)
                    : t(($) => $.products.month),
                count: terms.quota.limit,
              }),
            ]
          : []),
        ...(!terms.freeze.enabled ? [t(($) => $.products.noFreeze)] : []),
      ].join(" · "),
      price: formatMinorAmount(terms.price_minor, terms.currency, { trimZeroFraction: true }),
      unitPrice:
        unitMinor === null
          ? null
          : formatMinorAmount(unitMinor, terms.currency, { trimZeroFraction: true }),
    };
  };
  const rows: ProductRow[] =
    !query.isError && query.data
      ? query.data.items.map((row) => ({
          ...productFacts(row),
          activeRights: row.active_right_holders,
          salesState: row.state === "active" ? "on" : row.state === "inactive" ? "off" : "archived",
          versionNumber: row.version_number,
          hasDraft: Boolean(row.draft),
        }))
      : [];
  const accessLost = useCallback(
    (error: unknown) => {
      if (
        (error instanceof BackendError &&
          ["AUTH_REQUIRED", "SESSION_REVOKED", "FORBIDDEN"].includes(error.code)) ||
        (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message))
      ) {
        void router.invalidate();
        return true;
      }
      return false;
    },
    [router],
  );
  const readFailure = (retry: () => void) => (
    <Alert variant="destructive">
      <AlertDescription>
        {t(($) => $.products.readError)}
        <Button variant="outline" onPress={retry}>
          {t(($) => $.products.retry)}
        </Button>
      </AlertDescription>
    </Alert>
  );
  useEffect(() => {
    const error = query.error ?? catalog.error;
    if (error) accessLost(error);
  }, [query.error, catalog.error, accessLost]);
  if (current && !canManage) {
    const products = catalog.isError ? [] : (catalog.data ?? []);
    const term = search.trim().toLocaleLowerCase("tr-TR");
    return (
      <ProductsView
        catalogOnly
        rows={products
          .filter((row) => row.terms.name.toLocaleLowerCase("tr-TR").includes(term))
          .map((row) => ({
            ...productFacts(row),
            activeRights: null,
            salesState: null,
            versionNumber: null,
            hasDraft: false,
          }))}
        summary={emptySummary}
        state={catalog.isError ? "error" : catalog.isPending ? "loading" : "ready"}
        search={search}
        filter="all"
        onSearch={setSearch}
        count={
          catalog.isSuccess ? t(($) => $.products.catalogCount, { count: products.length }) : ""
        }
        notice={catalog.isError && readFailure(() => void catalog.refetch())}
      />
    );
  }
  return (
    <>
      <ProductsView
        rows={rows}
        summary={
          !query.isError && query.data
            ? {
                onSale: query.data.totals.on_sale,
                live: query.data.totals.on_sale + query.data.totals.closed,
                activeHolders: query.data.totals.active_right_holders.toLocaleString("tr-TR"),
                recentSales: query.data.totals.last_30_days
                  .reduce((sum, row) => sum + BigInt(row.sales), 0n)
                  .toLocaleString("tr-TR"),
                recentRevenue:
                  query.data.totals.last_30_days
                    .map((row) => formatMinorAmount(row.net_minor, row.currency))
                    .join(" · ") || null,
              }
            : emptySummary
        }
        state={query.isError ? "error" : query.isPending ? "loading" : "ready"}
        search={search}
        filter={filter}
        filtersAvailable
        onSearch={setSearch}
        onFilter={(next) => {
          setFilter(next);
          setCursors([undefined]);
          setPageIndex(0);
        }}
        count={
          query.data && !query.isError
            ? t(($) => $.products.listCount, {
                count: rows.length,
                active: query.data.totals.on_sale + query.data.totals.closed,
              })
            : ""
        }
        notice={
          query.isError &&
          readFailure(() => {
            void query.refetch();
          })
        }
        onAdd={
          canWrite && !query.isError
            ? () => {
                setEditor({});
              }
            : undefined
        }
        onSelect={(id) => {
          const base = query.data?.items.find((row) => row.id === id);
          if (base) {
            setEditor({ base: structuredClone(base) });
          }
        }}
        onSaleChange={
          canWrite
            ? (id, onSale) => {
                const base = query.data?.items.find((row) => row.id === id);
                if (base && !query.isError)
                  setEditor({ base: structuredClone(base), saleAction: onSale ? "open" : "close" });
              }
            : undefined
        }
        pagination={
          (pageIndex > 0 || Boolean(query.data?.next_cursor)) && (
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                isDisabled={pageIndex === 0 || query.isFetching}
                onPress={() => setPageIndex((index) => index - 1)}
              >
                {t(($) => $.products.previous)}
              </Button>
              <Button
                size="sm"
                variant="outline"
                isDisabled={!query.data?.next_cursor || query.isFetching || query.isError}
                onPress={() => {
                  const next = query.data?.next_cursor;
                  if (next) {
                    setCursors((old) => [...old.slice(0, pageIndex + 1), next]);
                    setPageIndex((index) => index + 1);
                  }
                }}
              >
                {t(($) => $.products.next)}
              </Button>
            </div>
          )
        }
      />
      {editor && (
        <ProductEditorController
          key={editor.base?.version_id ?? "new"}
          scope={scope}
          base={editor.base}
          saleAction={editor.saleAction}
          publishedScopes={editor.base ? scopeLabels(editor.base) : undefined}
          timeZone={current?.centers.find((center) => center.id === scope.centerId)?.timezone}
          canWrite={canWrite && !workspace.isError}
          usageCenters={
            workspaceRoles(current, scope.centerId).some(
              (role) => role === "owner" || role === "org_manager",
            )
              ? (current?.centers.filter((row) => row.state === "active") ?? [])
              : []
          }
          onClose={() => setEditor(null)}
          onLockChange={onLockChange}
          onAccessLost={accessLost}
          onRefresh={async (result, historyPage, assertCurrent) => {
            const updated = result?.terms ?? editor.base?.terms;
            const publishedProductId =
              result && editor.base && result.version_id !== editor.base.version_id
                ? result.id
                : undefined;
            const families = updated
              ? affectedProductQueryFamilies(
                  scope,
                  updated,
                  editor.base?.terms,
                  current?.centers.map((center) => center.id) ?? [],
                  publishedProductId,
                )
              : [productsKeys.management(scope)];
            await invalidateAndReadFirstPage({
              queries,
              families,
              infiniteFamilies: families.filter(
                (key) => key[0] === "event-choices" || key[0] === "business-product-scope",
              ),
              firstPageKey: [
                "products-management",
                scope.accountId,
                scope.orgId,
                scope.centerId,
                filter,
                searchQuery,
                undefined,
              ],
              readFirstPage: () => readProductsManagementPage(scope, filter, searchQuery),
            });
            assertCurrent();
            if (publishedProductId && historyPage)
              await cacheVerifiedReadback(
                queries,
                [...productsKeys.history(scope, publishedProductId), "versions", undefined],
                historyPage,
              );
            setCursors([undefined]);
            setPageIndex(0);
          }}
        />
      )}
    </>
  );
}
function ProductEditorController({
  scope,
  base,
  saleAction,
  publishedScopes,
  timeZone,
  canWrite,
  usageCenters,
  onClose,
  onRefresh,
  onAccessLost,
  onLockChange,
}: {
  scope: ClientScope;
  base?: ProductManagementEntry;
  saleAction?: "open" | "close";
  publishedScopes?: string[];
  timeZone?: string;
  canWrite: boolean;
  usageCenters: { id: string; name: string }[];
  onClose: () => void;
  onRefresh: ProductReadback;
  onAccessLost: (error: unknown) => boolean;
  onLockChange: (locked: boolean) => void;
}) {
  const { t } = useTranslation();
  const queries = useQueryClient();
  // A new package is sold in TRY and freezing extends its validity, as the user decided.
  const [draft, setDraft] = useState<ProductDraft>(() =>
      base ? productDraft(base) : { ...productDraft(), currency: "TRY", extendsValidity: true },
    ),
    [stage, setStage] = useState<"edit" | "review">("edit"),
    [accepted, setAccepted] = useState(false),
    [review, setReview] = useState<ProductPublishIntent>(),
    [invalid, setInvalid] = useState(false),
    [submitCount, setSubmitCount] = useState(0),
    [focusField, setFocusField] = useState<ProductDraftField>();
  const [stateAction, setStateAction] = useState<"open" | "close" | "archive" | undefined>(
    saleAction,
  );
  const [reason, setReason] = useState("");
  const [historyRevision, setHistoryRevision] = useState(0);
  const [currentVersionId, setCurrentVersionId] = useState(base?.version_id);
  // The row's draft reference pins the exact unpublished draft this editor reviews.
  const [savedDraft, setSavedDraft] = useState(base?.draft ?? null),
    [draftApplied, setDraftApplied] = useState(false),
    [lastAction, setLastAction] = useState<"publish" | "save" | "discard" | "state">();
  const draftQuery = useQuery({
    queryKey: [
      ...productsKeys.history(scope, base?.id ?? "new"),
      "draft",
      savedDraft?.id,
      savedDraft?.version,
    ],
    queryFn: (context) => readProductDraft(scope, base!.id, savedDraft!, context),
    enabled: Boolean(base && savedDraft),
    retry: false,
  });
  useEffect(() => {
    if (draftQuery.error) onAccessLost(draftQuery.error);
  }, [draftQuery.error, onAccessLost]);
  // Render-phase adjustment: the loaded draft replaces the published terms once.
  if (draftQuery.data && savedDraft && !draftApplied) {
    setDraft(productDraft(draftQuery.data, draftQuery.data.version_note));
    setDraftApplied(true);
  }
  const draftLoading = Boolean(savedDraft) && !draftApplied && !draftQuery.isError;
  const disciplines = useQuery({
    queryKey: ["product-disciplines", scope.accountId, scope.orgId, scope.centerId],
    queryFn: (context) => readDisciplineCatalog(scope, "center", context),
    enabled: !base,
    retry: false,
  });
  const command = useProductCommand({
    onAccessLost,
    onRefresh: async (result, historyPage, assertCurrent) => {
      await onRefresh(result, historyPage, assertCurrent);
      assertCurrent();
      if (result) setCurrentVersionId(result.version_id);
      setHistoryRevision((value) => value + 1);
    },
  });
  useEffect(() => {
    onLockChange(command.locked);
    return () => onLockChange(false);
  }, [command.locked, onLockChange]);
  const activeDisciplines =
    disciplines.data?.filter(
      (row) => row.state === "active" && row.presentation.center?.state === "active",
    ) ?? [];
  const fieldErrors = productDraftErrors(draft, {
    editing: Boolean(base),
    disciplineIds: activeDisciplines.map((row) => row.id),
    usageCenterIds: usageCenters.map((row) => row.id),
  });
  function changeStage(next: "edit" | "review") {
    if (command.locked) return;
    command.reset();
    setInvalid(false);
    setAccepted(false);
    if (next === "review") {
      const first = productDraftFields.find((field) => fieldErrors[field]);
      if (first) {
        setFocusField(first);
        setSubmitCount((count) => count + 1);
        return;
      }
      try {
        setReview(
          productIntent(
            scope,
            draft,
            base,
            activeDisciplines.map((row) => row.id),
            usageCenters.map((row) => row.id),
            draftApplied && savedDraft ? savedDraft : undefined,
          ),
        );
        setStage(next);
      } catch {
        setInvalid(true);
      }
    } else {
      setReview(undefined);
      setStage(next);
    }
  }
  const status = command.state;
  function completedText() {
    const name = base?.name ?? "";
    switch (lastAction) {
      case "publish":
        return t(($) => $.products.publishedResult, {
          name: review?.request.terms.name ?? draft.name,
          version: (base?.version_number ?? 0) + 1,
        });
      case "save":
        return t(($) => $.products.draftSaved, { version: base?.version_number ?? 1 });
      case "discard":
        return t(($) => $.products.completed.draftDeleted);
      case "state":
        if (stateAction === "open") return t(($) => $.products.completed.opened, { name });
        if (stateAction === "archive") return t(($) => $.products.completed.archived);
        return base?.state === "archived"
          ? t(($) => $.products.completed.restored)
          : t(($) => $.products.completed.closed, { name });
      case undefined:
        return undefined;
    }
  }
  useCompletion(status === "saved" ? completedText() : undefined, () => {
    if (lastAction !== "discard" || !base) {
      onClose();
      return;
    }
    // A deleted draft returns the editor to the published version without closing it.
    command.reset();
    setSavedDraft(null);
    setDraftApplied(false);
    setDraft(productDraft(base));
    setLastAction(undefined);
  });
  function reloadSource() {
    void onRefresh(undefined, undefined, capturePrivateReadback(queries))
      .then(onClose)
      .catch((error: unknown) => {
        if (!onAccessLost(error)) setInvalid(true);
      });
  }
  const stateLabel =
    stateAction === "open"
      ? t(($) => $.products.openAction)
      : stateAction === "close"
        ? base?.state === "archived"
          ? t(($) => $.products.restoreArchive)
          : t(($) => $.products.closeAction)
        : t(($) => $.products.archive);
  const message =
    status === "saved-unread"
      ? stateAction
        ? t(($) => $.products.stateUnread)
        : t(($) => $.products.savedUnread)
      : status === "unknown"
        ? t(($) => $.products.unknownWrite)
        : status === "pending"
          ? t(($) => $.products.pending)
          : ["stale", "rejected"].includes(status)
            ? t(($) => $.products.rejected)
            : undefined;
  function reviewTerms(terms: ProductTerms) {
    const refund = {
      none: "refundNone",
      credit_ratio: "creditRatio",
      used_at_unit_price: "usedUnit",
      time_ratio: "timeRatio",
    } as const;
    return [
      { id: "name", title: t(($) => $.products.name), detail: terms.name },
      {
        id: "allowance",
        title: t(($) => $.products.kind),
        detail:
          typeof terms.credits !== "number"
            ? t(($) => (terms.quota ? $.products.timed : $.products.timedKind))
            : t(($) => $.products.creditAllowance, { count: terms.credits }),
      },
      {
        id: "price",
        title: t(($) => $.products.price),
        detail: formatMinorAmount(terms.price_minor, terms.currency, { trimZeroFraction: true }),
      },
      {
        id: "quota",
        title: t(($) => $.products.quota),
        detail: terms.quota
          ? t(($) => $.products.quotaDisplay, {
              period:
                terms.quota.period === "week"
                  ? t(($) => $.products.week)
                  : t(($) => $.products.month),
              count: terms.quota.limit,
            })
          : t(($) => $.products.none),
      },
      {
        id: "freeze",
        title: t(($) => $.products.allowFreeze),
        detail: terms.freeze.enabled
          ? [
              typeof terms.freeze.max_days !== "number"
                ? t(($) => $.products.allowFreeze)
                : t(($) => $.products.freezeMaximum, { count: terms.freeze.max_days }),
            ].join(" · ")
          : t(($) => $.products.noFreeze),
      },
      {
        id: "validity",
        title: t(($) => $.products.days),
        detail:
          typeof terms.suggested_validity_days === "number"
            ? t(($) => $.products.validityDays, { count: terms.suggested_validity_days })
            : t(($) => $.products.validityAtSale),
      },
      {
        id: "scope",
        title: t(($) => $.products.scope),
        detail: productUsage(terms.scopes)
          .map((usage) =>
            usage === "group"
              ? t(($) => $.products.groupBadge)
              : usage === "private"
                ? t(($) => $.products.privateBadge)
                : t(($) => $.products.eventBadge),
          )
          .join(", "),
      },
      {
        id: "booking",
        title: t(($) => $.products.booking),
        detail: t(($) =>
          terms.booking_mode === "priority" ? $.products.priority : $.products.flexible,
        ),
      },
      {
        id: "refund",
        title: t(($) => $.products.refund),
        detail:
          terms.refund.method === "used_at_unit_price" && terms.refund.used_unit_minor
            ? `${t(($) => $.products.usedUnit)} · ${formatMinorAmount(terms.refund.used_unit_minor, terms.currency)}`
            : t(($) => $.products[refund[terms.refund.method]]),
      },
    ];
  }
  const previousTerms = base ? reviewTerms(base.terms) : [];
  const changedTerms = review
    ? reviewTerms(review.request.terms).flatMap((row) => {
        const previous = previousTerms.find((term) => term.id === row.id)?.detail;
        return previous === row.detail
          ? []
          : [
              {
                ...row,
                detail: previous ? `${previous} → ${row.detail}` : row.detail,
              },
            ];
      })
    : [];
  const lessonMinor =
    draft.kind === "credit" ? pricePerLesson(draft.price, Number(draft.credits)) : null;
  return (
    <>
      <ProductEditor
        // Field text such as the formatted price is local to the form; a loaded or deleted draft remounts it.
        key={draftApplied ? `draft-${savedDraft?.id}` : "published"}
        open={!saleAction}
        editing={Boolean(base)}
        productName={base?.name}
        activeRightHolders={base?.active_right_holders}
        archived={base?.state === "archived"}
        stage={stage}
        draft={{ ...draft, onSale: !base || base.state === "active" }}
        saleStateEditable={Boolean(base && canWrite && base.state !== "archived")}
        scopesEditable={canWrite && (!base || productScopesEditable(base.terms.scopes))}
        versionNumber={base?.version_number}
        draftLoaded={draftApplied}
        errors={fieldErrors}
        submitCount={submitCount}
        focusField={focusField}
        onDiscardDraft={
          base && savedDraft && draftApplied && canWrite && status === "ready"
            ? () => {
                setLastAction("discard");
                void command.start(
                  productDraftIntent(scope, draft, base, "discard", {
                    ...savedDraft,
                    terms: draftQuery.data?.terms,
                  }),
                );
              }
            : undefined
        }
        onSaveDraft={
          base && review && canWrite && status === "ready"
            ? () => {
                setLastAction("save");
                void command.start(
                  productDraftIntent(
                    scope,
                    draft,
                    base,
                    "save",
                    draftApplied && savedDraft ? savedDraft : undefined,
                  ),
                );
              }
            : undefined
        }
        publishedScopes={publishedScopes}
        usageCenters={base ? [] : usageCenters}
        unitPrice={
          lessonMinor !== null && /^[A-Z]{3}$/.test(draft.currency)
            ? formatMinorAmount(lessonMinor, draft.currency, { trimZeroFraction: true })
            : null
        }
        historyControls={
          base && (
            <ProductHistory
              key={historyRevision}
              scope={scope}
              productId={base.id}
              currentVersionId={currentVersionId}
              timeZone={timeZone}
              onAccessLost={onAccessLost}
            />
          )
        }
        changes={
          review
            ? [
                ...changedTerms,
                ...(draft.scopeKind === "selected_centers"
                  ? [
                      {
                        id: "usage-centers",
                        title: t(($) => $.businessCenters.usageCenters),
                        detail: usageCenters
                          .filter((center) =>
                            review.request.terms.scopes.some(
                              (item) => item.center_id === center.id,
                            ),
                          )
                          .map((center) => center.name)
                          .join(", "),
                      },
                    ]
                  : []),
              ]
            : []
        }
        effects={[
          {
            id: "new",
            title: t(($) => $.products.newVersionEffect),
            value: base
              ? t(($) => $.products.versionStep, {
                  from: base.version_number,
                  to: base.version_number + 1,
                })
              : "",
            detail: base
              ? t(($) => $.products.newVersionSales, { version: base.version_number + 1 })
              : t(($) => $.products.newVersionEffectHint),
          },
          ...(base
            ? [
                {
                  id: "rights",
                  title: t(($) => $.products.currentRightsEffect),
                  value: t(($) => $.products.currentRightsEffectValue, {
                    count: base.active_right_holders,
                  }),
                  detail: base.active_right_holders
                    ? t(($) => $.products.currentRightsKeepVersion, {
                        version: base.version_number,
                      })
                    : t(($) => $.products.noRightsEffectHint),
                },
              ]
            : []),
        ]}
        accepted={accepted}
        disciplines={activeDisciplines.map((row) => ({ id: row.id, name: row.name }))}
        pending={command.locked || Boolean(stateAction) || draftLoading}
        busyAction={command.busy ? lastAction : undefined}
        readOnly={!canWrite || status === "saved"}
        hasChanges={
          !base || draftApplied || JSON.stringify(draft) !== JSON.stringify(productDraft(base))
        }
        notice={
          <>
            {draftQuery.isError && (
              <Alert variant="destructive">
                <AlertDescription>
                  {t(($) => $.products.draftReadError)}
                  <Button
                    variant="outline"
                    isDisabled={draftQuery.isFetching}
                    onPress={() => {
                      void draftQuery.refetch();
                    }}
                  >
                    {t(($) => $.products.retry)}
                  </Button>
                </AlertDescription>
              </Alert>
            )}
            {invalid && (
              <Alert variant="destructive">
                <AlertDescription>{t(($) => $.products.invalid)}</AlertDescription>
              </Alert>
            )}
            {message && (
              <Alert>
                <AlertDescription>{message}</AlertDescription>
              </Alert>
            )}
            {["stale", "rejected"].includes(status) && (
              <Button variant="outline" onPress={reloadSource}>
                {t(($) => $.products.readAgain)}
              </Button>
            )}
            {["unknown", "pending", "saved-unread"].includes(status) && (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  isDisabled={command.busy}
                  onPress={() => {
                    void command.readReceipt();
                  }}
                >
                  {t(($) =>
                    status === "saved-unread" ? $.products.readAgain : $.products.readReceipt,
                  )}
                </Button>
                {status === "unknown" && (
                  <Button
                    variant="outline"
                    isDisabled={command.busy}
                    onPress={() => {
                      void command.retry();
                    }}
                  >
                    {t(($) => $.products.retryWrite)}
                  </Button>
                )}
              </div>
            )}
          </>
        }
        onClose={() => {
          if (!command.locked) onClose();
        }}
        onDraft={(value) => {
          if (!command.locked) {
            if (base && value.onSale !== (base.state === "active")) {
              command.reset();
              setReason("");
              setStateAction(value.onSale ? "open" : "close");
              return;
            }
            setDraft(value);
            // Only the version note is editable on the review step; it keeps the reviewed terms.
            if (stage === "review") return;
            setReview(undefined);
            setAccepted(false);
            setInvalid(false);
          }
        }}
        onStage={changeStage}
        onAccepted={setAccepted}
        onArchive={
          base && canWrite && status === "ready"
            ? () => {
                setReason("");
                setStateAction(base.state === "archived" ? "close" : "archive");
              }
            : undefined
        }
        onPublish={
          review && canWrite && status === "ready"
            ? () => {
                if (accepted) {
                  setLastAction("publish");
                  // The note is written on the review step, after the reviewed terms were frozen.
                  const note = draft.versionNote.trim();
                  const { version_note: _previous, ...request } = review.request;
                  void command.start({
                    ...review,
                    request: { ...request, ...(note ? { version_note: note } : {}) },
                  });
                }
              }
            : undefined
        }
        confirmation={
          stateAction &&
          base && (
            <ProductArchiveDialog
              open
              name={base.name}
              title={stateLabel}
              action={stateLabel}
              reason={reason}
              onReason={setReason}
              pending={command.locked}
              busy={command.busy}
              notice={
                <>
                  {message && (
                    <Alert role="status">
                      <AlertDescription>{message}</AlertDescription>
                    </Alert>
                  )}
                  {["stale", "rejected"].includes(status) && (
                    <Button variant="outline" onPress={reloadSource}>
                      {t(($) => $.products.readAgain)}
                    </Button>
                  )}
                  {["unknown", "pending", "saved-unread"].includes(status) && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        isDisabled={command.busy}
                        onPress={() => {
                          void command.readReceipt();
                        }}
                      >
                        {t(($) =>
                          status === "saved-unread" ? $.products.readAgain : $.products.readReceipt,
                        )}
                      </Button>
                      {status === "unknown" && (
                        <Button
                          variant="outline"
                          isDisabled={command.busy}
                          onPress={() => {
                            void command.retry();
                          }}
                        >
                          {t(($) => $.products.retryWrite)}
                        </Button>
                      )}
                    </div>
                  )}
                </>
              }
              onClose={() => {
                if (!command.locked) {
                  setStateAction(undefined);
                  if (saleAction) onClose();
                }
              }}
              onConfirm={
                canWrite && status === "ready" && reason.trim()
                  ? () => {
                      setLastAction("state");
                      void command.start(productStateIntent(scope, base, stateAction, reason));
                    }
                  : undefined
              }
            />
          )
        }
      />
    </>
  );
}
