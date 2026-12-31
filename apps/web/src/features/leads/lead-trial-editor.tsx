import { limitedCategories } from "@/lib/booking-categories";
import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { useCallback, useEffect, useRef, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker, useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { ClientScope } from "../../lib/scoped-backend";
import { BackendError, temporaryReadRetry } from "../../lib/backend";
import { cacheVerifiedReadback, invalidateCachedFamilies } from "../../lib/cache-invalidation";
import { formatMinorAmount } from "../../lib/money";
import type { LeadDetail } from "./leads-read";
import { leadDraft } from "./leads-command";
import type { LeadDraft } from "./lead-draft";
import { LeadSheet } from "@/components/lead-sheet";
import { LeadsPagination } from "@/components/leads-view";
import { SectionLoading } from "@/components/section-loading";
import { UnreadRow } from "@/components/unread-row";
import { TrialSessionFields, TrialProductTerms, TrialHistory } from "./lead-trial-view";
import {
  readTrialProducts,
  readTrialHistory,
  readTrialSessions,
  trialOfferIntent,
  trialConfirmIntent,
  writeTrial,
  readTrialReceipt,
  readTrialResult,
} from "./lead-trial";
import { useMemberCommand } from "../member-profile/use-member-command";
import { useCompletion } from "@/lib/completion-notice";
import { invalidateMemberReservationViews } from "../member-reservations/member-reservations-query";
import { LeadCommandNotice } from "./lead-command-notice";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";

export function LeadTrialEditor({
  scope,
  lead,
  mode,
  name,
  timezone,
  onClose,
  onSaved,
  onLockChange,
}: {
  scope: ClientScope;
  lead: LeadDetail;
  mode: "offer" | "confirm";
  name?: string;
  timezone: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onLockChange: (locked: boolean) => void;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation(),
    router = useRouter(),
    queries = useQueryClient();
  const [draft, setDraft] = useState<LeadDraft>(() => leadDraft(lead)),
    [day, setDay] = useState(""),
    [category, setCategory] = useState(""),
    [categoryError, setCategoryError] = useState(""),
    [preparing, setPreparing] = useState(false),
    [error, setError] = useState(""),
    [errors, setErrors] = useState<Partial<Record<keyof LeadDraft, string>>>({});
  const busy = useRef(false),
    active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const tenant = [scope.accountId, scope.orgId, scope.centerId] as const;
  const productsKey = ["lead-trial-products", ...tenant, lead.id] as const;
  const historyKey = ["lead-trial-history", ...tenant, lead.id] as const;
  const products = useInfiniteQuery({
    queryKey: productsKey,
    queryFn: (context) => readTrialProducts(scope, lead.id, context.pageParam, context),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    enabled: mode === "offer",
    ...temporaryReadRetry,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const history = useInfiniteQuery({
    queryKey: historyKey,
    queryFn: (context) => readTrialHistory(scope, lead.id, context.pageParam, context),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    ...temporaryReadRetry,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const sessions = useQuery({
    queryKey: ["lead-trial-sessions", scope.accountId, scope.orgId, scope.centerId, timezone, day],
    queryFn: (context) => readTrialSessions(scope, timezone, day, context),
    enabled: mode === "offer",
    ...temporaryReadRetry,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const accessLost = useCallback(
    (cause: unknown) => {
      const lost =
        (cause instanceof Error && ["ACCOUNT_CHANGED", "AUTH_REQUIRED"].includes(cause.message)) ||
        (cause instanceof BackendError &&
          ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(cause.code));
      if (lost) void router.invalidate();
      return lost;
    },
    [router],
  );
  const command = useMemberCommand({
    write: writeTrial,
    readReceipt: readTrialReceipt,
    readResult: readTrialResult,
    onAccessLost: accessLost,
    onRefresh: async ({ firstPage }, assertCurrent) => {
      if (mode === "confirm") await invalidateMemberReservationViews(queries, scope, lead.personId);
      assertCurrent();
      await cacheVerifiedReadback(queries, historyKey, {
        pages: [firstPage],
        pageParams: [undefined],
      });
      if (mode === "offer") {
        await invalidateCachedFamilies(queries, [productsKey], [productsKey]);
        assertCurrent();
        await products.refetch({ throwOnError: true });
      }
      assertCurrent();
      await onSaved();
    },
  });
  const locked = preparing || command.locked;
  useBlocker({
    shouldBlockFn: () => busy.current,
    enableBeforeUnload: preparing,
    disabled: !preparing,
  });
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  useCompletion(
    command.state === "saved" ? t(($) => $.leads.completed.trial[mode]) : undefined,
    onClose,
  );
  useEffect(() => {
    for (const cause of [products.error, history.error, sessions.error])
      if (cause) accessLost(cause);
  }, [products.error, history.error, sessions.error, accessLost]);
  const productRows =
      !products.isError && !products.isFetching
        ? (products.data?.pages.flatMap((page) => page.items) ?? [])
        : [],
    historyRows =
      !history.isError && !history.isFetching
        ? (history.data?.pages.flatMap((page) => page.items) ?? [])
        : [],
    sessionRows =
      !sessions.isError && !sessions.isFetching
        ? (sessions.data?.entries.flatMap((entry) => (entry.type === "session" ? [entry] : [])) ??
          [])
        : [];
  const product = productRows.find((row) => row.product_version_id === draft.productVersionId),
    offer = historyRows.find((row) => row.offer_id === draft.offerId),
    session = sessionRows.find((row) => row.session.id === draft.sessionId)?.session,
    categories = limitedCategories(session?.capacity.category_remaining);
  const readError = history.isError || (mode === "offer" && products.isError);
  const ready =
    !readError &&
    history.isFetchedAfterMount &&
    !history.isFetching &&
    (mode === "confirm" ||
      (products.isFetchedAfterMount &&
        !products.isFetching &&
        sessions.isFetched &&
        !sessions.isFetching));
  const date = (value: string) =>
    displayDateTime({
      dateStyle: "short",
      timeStyle: "short",
      timeZone: timezone,
    }).format(new Date(value));
  async function submit() {
    if (!ready || locked || busy.current || command.state !== "ready") return;
    if (mode === "offer" && !product) {
      setErrors({ productVersionId: t(($) => $.leads.required) });
      return;
    }
    if (mode === "confirm" && !offer) {
      setErrors({ offerId: t(($) => $.leads.required) });
      return;
    }
    if (mode === "offer" && draft.sessionId && !session) {
      setErrors({ sessionId: t(($) => $.leads.readFailed) });
      return;
    }
    if (
      mode === "offer" &&
      categories.length > 0 &&
      !categories.some((item) => item === category)
    ) {
      setCategoryError(t(($) => $.leads.required));
      return;
    }
    busy.current = true;
    setPreparing(true);
    setError("");
    setErrors({});
    setCategoryError("");
    try {
      const intent =
        mode === "offer"
          ? await trialOfferIntent(scope, lead, product!, session, category)
          : await trialConfirmIntent(scope, lead, offer!);
      if (active.current) await command.start(intent);
    } catch (cause) {
      if (active.current && !accessLost(cause))
        setError(
          t(($) =>
            cause instanceof Error && cause.message === "TRIAL_SOURCE_CHANGED"
              ? $.leads.sourceChanged
              : $.leads.validationFailed,
          ),
        );
    } finally {
      busy.current = false;
      if (active.current) setPreparing(false);
    }
  }
  return (
    <LeadSheet
      mode={mode}
      name={name}
      draft={draft}
      onDraft={(value) => {
        if (locked || command.state !== "ready") return;
        if (value.sessionId !== draft.sessionId) setCategory("");
        setDraft(value);
        setErrors({});
        setError("");
      }}
      stages={[]}
      tags={[]}
      owners={[]}
      products={productRows.map((row) => ({
        id: row.product_version_id,
        name: `${row.product_name} · ${formatMinorAmount(row.price_minor, row.currency)}`,
      }))}
      sessions={sessionRows.map((row) => ({
        id: row.session.id,
        name: `${date(row.session.starts_at)} · ${row.item.title}`,
      }))}
      offers={historyRows
        .filter((row) => row.state === "active" && row.session_id !== null)
        .map((row) => ({
          id: row.offer_id,
          name: `${formatMinorAmount(row.price_minor, row.currency)} · ${date(row.expires_at)}`,
        }))}
      disabled={locked}
      pending={preparing || command.busy}
      readOnly={!command.busy && (!ready || command.state !== "ready" || command.unavailable)}
      errors={errors}
      sessionContent={
        <>
          {products.isError && (
            <UnreadRow
              isDisabled={locked || products.isFetching}
              onRetry={() => void products.refetch()}
            >
              {t(($) => $.leads.trialProductsUnread)}
            </UnreadRow>
          )}
          <TrialSessionFields
            day={day || sessions.data?.day || ""}
            onDay={(value) => {
              setDay(value);
              setCategory("");
              setDraft((value) => ({ ...value, sessionId: "" }));
            }}
            category={category}
            onCategory={(value) => {
              setCategory(value);
              setCategoryError("");
            }}
            categories={categories}
            error={categoryError}
            disabled={locked || command.state !== "ready"}
          />
          <p className="text-sm text-muted-foreground">{t(($) => $.leads.trialNoSessionHint)}</p>
          {sessions.isError && (
            <UnreadRow
              isDisabled={locked || sessions.isFetching}
              onRetry={() => void sessions.refetch()}
            >
              {t(($) => $.leads.trialSessionReadFailed)}
            </UnreadRow>
          )}
        </>
      }
      trialContent={
        mode === "offer" ? (
          <>
            <TrialProductTerms product={product} />
            {products.hasNextPage && (
              <LeadsPagination
                label={t(($) => $.leads.recordPagination)}
                busy={locked || products.isFetching}
                onNext={() => void products.fetchNextPage()}
              />
            )}
          </>
        ) : offer ? (
          <div className="flex flex-col gap-2 text-sm">
            <p>{formatMinorAmount(offer.price_minor, offer.currency)}</p>
            <p>
              {t(($) =>
                BigInt(offer.price_minor) > 0n ? $.leads.trialPaidRequired : $.leads.trialFree,
              )}
            </p>
            <p>{t(($) => $.leads.trialChecks)}</p>
          </div>
        ) : undefined
      }
      history={
        <>
          {history.isSuccess &&
            !history.isFetching &&
            !history.isError &&
            history.isFetchedAfterMount && <TrialHistory rows={historyRows} timezone={timezone} />}
          {history.isPending && <SectionLoading label={t(($) => $.leads.loading)} />}
          {history.isError && (
            <UnreadRow
              isDisabled={locked || history.isFetching}
              onRetry={() => void history.refetch()}
            >
              {t(($) => $.leads.trialHistoryUnread)}
            </UnreadRow>
          )}
          {history.hasNextPage && (
            <LeadsPagination
              label={t(($) => $.leads.trialHistory)}
              busy={locked || history.isFetching}
              onNext={() => void history.fetchNextPage()}
            />
          )}
        </>
      }
      onClose={() => {
        if (!locked) onClose();
      }}
      onSubmit={
        ready &&
        command.state === "ready" &&
        (mode !== "offer" || !product || product.offer_policy_state === "available")
          ? () => void submit()
          : undefined
      }
      recovery={
        <>
          {error && (
            <Alert role="alert" variant="destructive">
              <AlertDescription>
                {error}{" "}
                <Button variant="outline" isDisabled={locked} onPress={onClose}>
                  {t(($) => $.leads.reload)}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          <LeadCommandNotice command={command} onReload={onClose} />
        </>
      }
    />
  );
}
