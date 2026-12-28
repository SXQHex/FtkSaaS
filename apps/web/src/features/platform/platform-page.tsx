import { useCallback, useEffect, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useAccountProjection } from "../auth/use-account-projection";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Badge } from "@ftksaas/ui/components/badge";
import { Button, LinkButton } from "@ftksaas/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@ftksaas/ui/components/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@ftksaas/ui/components/table";
import type { AccountView } from "@ftksaas/api-contracts";
import {
  platformAccessDenied,
  platformOrganizationsKey,
  readPlatformOrganizations,
} from "./platform-directory";
import { PlatformOrganizationDetail } from "./platform-organization-detail";
import { PlatformGrace } from "./platform-grace";
import { accountTimeZone } from "../account/appearance";
import { useAccountAppearanceQuery } from "../account/use-account-appearance";
import { paymentHref } from "./platform-payment";
import { PlatformPaymentDetail, PlatformPayments } from "./platform-payments";
import { PlatformStudioQueue } from "./platform-studio-queue";
import { PlatformCreate } from "./platform-create";
import { PlatformOperators } from "./platform-operators";
import { PlatformPlanSales } from "./platform-plan-sales";
import { PlatformReadError } from "./platform-read-error";
import { PlatformShell, type PlatformSection } from "./platform-shell";
import { PlatformActivityLog } from "./platform-activity";
import { PlatformActivityContext, type PlatformActivityEntry } from "./platform-activity-context";

const route = getRouteApi("/platform");
export function PlatformRoutePage() {
  const account = useAccountProjection(true);
  const { organization_id, section, payment_id, studio_request_id } = route.useSearch();
  return (
    <PlatformPage
      key={`${account.id}:${account.platform_scope?.organizations === true}`}
      account={account}
      organizationId={organization_id}
      section={section}
      paymentId={payment_id}
      studioRequestId={studio_request_id}
    />
  );
}

function PlatformPage({
  account,
  organizationId,
  section,
  paymentId,
  studioRequestId,
}: {
  account: AccountView;
  organizationId?: string;
  section?: PlatformSection;
  paymentId?: string;
  studioRequestId?: string;
}) {
  const { t } = useTranslation();
  const appearance = useAccountAppearanceQuery(account.id);
  const timezone = accountTimeZone(appearance.data);
  const [denied, setDenied] = useState(false);
  const allowed = !denied && account.platform_scope?.organizations === true;
  const canVerify = allowed && account.platform_scope?.payment_verify === true;
  const canGrace = allowed && account.platform_scope?.grace_extend === true;
  const canReadQueue = allowed && account.platform_scope?.organization_create === true;
  const canManageOperators = allowed && account.platform_scope?.operator_manage === true;
  const payments = section === "payments";
  const studioRequests = section === "studio-requests";
  const create = section === "create";
  const operators = section === "operators";
  const plans = section === "plans";
  const unavailable =
    !allowed ||
    (payments && !canVerify) ||
    ((studioRequests || create) && !canReadQueue) ||
    ((operators || plans) && !canManageOperators);
  const [entries, setEntries] = useState<PlatformActivityEntry[]>([]);
  const clear = useCallback(() => setEntries([]), []);
  const record = useCallback(
    ({ kind, key, subject }: Omit<PlatformActivityEntry, "verifiedAt">) => {
      const entry = { verifiedAt: new Date().toISOString(), kind, key, subject };
      setEntries((current) =>
        current.some((row) => row.key === key) ? current : [entry, ...current],
      );
    },
    [],
  );
  const deny = () => {
    clear();
    setDenied(true);
  };
  const title = t(($) => $.platform.title);
  useEffect(() => {
    const previous = document.title;
    document.title = `${title} · Fethiye Tango`;
    return () => {
      document.title = previous;
    };
  }, [title]);
  return (
    <PlatformShell
      account={account}
      section={section}
      access={{
        organizations: allowed,
        payments: canVerify,
        operators: canManageOperators,
        studioRequests: canReadQueue,
      }}
    >
      <PlatformActivityContext value={{ record, clear }}>
        {unavailable ? (
          <Alert variant="destructive">
            <AlertDescription>{t(($) => $.platform.denied)}</AlertDescription>
          </Alert>
        ) : studioRequests ? (
          <PlatformStudioQueue accountId={account.id} />
        ) : create ? (
          <PlatformCreate
            key={studioRequestId ?? "direct"}
            accountId={account.id}
            requestId={studioRequestId}
            onDenied={deny}
          />
        ) : operators ? (
          <PlatformOperators currentAccount={account} onDenied={deny} />
        ) : plans ? (
          <PlatformPlanSales accountId={account.id} onDenied={deny} />
        ) : payments ? (
          paymentId ? (
            organizationId ? (
              <PlatformPaymentDetail
                key={organizationId + paymentId}
                accountId={account.id}
                orgId={organizationId}
                timezone={timezone}
                paymentId={paymentId}
                onDenied={deny}
              />
            ) : (
              <Alert variant="destructive">
                <AlertDescription>{t(($) => $.platform.billing.missing)}</AlertDescription>
              </Alert>
            )
          ) : (
            <PlatformPayments
              key={organizationId ?? "all"}
              accountId={account.id}
              orgId={organizationId}
              timezone={timezone}
            />
          )
        ) : organizationId ? (
          <>
            <PlatformOrganizationDetail
              key={organizationId}
              accountId={account.id}
              organizationId={organizationId}
              timezone={timezone}
              canSuspend={account.platform_scope?.organization_suspend === true}
              paymentsHref={canVerify ? paymentHref(organizationId) : undefined}
              onDenied={deny}
            />
            {canGrace && !appearance.isPending && (
              <PlatformGrace
                key={"grace-" + organizationId}
                accountId={account.id}
                orgId={organizationId}
                timezone={timezone}
                onDenied={deny}
              />
            )}
          </>
        ) : (
          <>
            {canReadQueue && <PlatformStudioQueue accountId={account.id} />}
            <PlatformOrganizationList accountId={account.id} canCreate={canReadQueue} />
          </>
        )}
        {!unavailable && <PlatformActivityLog actor={account.display_name} entries={entries} />}
      </PlatformActivityContext>
    </PlatformShell>
  );
}

function PlatformOrganizationList({
  accountId,
  canCreate,
}: {
  accountId: string;
  canCreate: boolean;
}) {
  const { t } = useTranslation();
  const query = useInfiniteQuery({
    queryKey: platformOrganizationsKey(accountId),
    initialPageParam: undefined as string | undefined,
    queryFn: (context) => readPlatformOrganizations(accountId, context.pageParam, context),
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    retry: false,
    refetchOnMount: "always",
    gcTime: 0,
  });
  const rows = query.data?.pages.flatMap((page) => page.items) ?? [];
  const cursor = query.data?.pages.at(-1)?.next_cursor;
  const invalid =
    new Set(rows.map((row) => row.id)).size !== rows.length ||
    (!!cursor && query.data?.pageParams.includes(cursor));
  const title = t(($) => $.platform.organizations);
  if (platformAccessDenied(query.error))
    return <PlatformReadError error={query.error} onRetry={() => void query.refetch()} />;
  return (
    <Card className="min-w-0">
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle>
          <h2>{title}</h2>
        </CardTitle>
        {canCreate && (
          <LinkButton href="/platform?section=create">
            {t(($) => $.platform.create.title)}
          </LinkButton>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {query.isPending ? (
          <p role="status">{t(($) => $.platform.loading)}</p>
        ) : query.isError || invalid ? (
          <Alert variant="destructive">
            <AlertDescription className="space-y-2">
              <p>{t(($) => $.platform.readError)}</p>
              <Button variant="outline" onPress={() => void query.refetch()}>
                {t(($) => $.auth.retry)}
              </Button>
            </AlertDescription>
          </Alert>
        ) : rows.length === 0 ? (
          <p>{t(($) => $.platform.empty)}</p>
        ) : (
          <>
            <Table aria-label={title} scrollRegionLabel={title} className="min-w-xl">
              <TableHeader>
                <TableHead isRowHeader>{t(($) => $.platform.organization)}</TableHead>
                <TableHead>{t(($) => $.platform.lifecycle)}</TableHead>
                <TableHead>{t(($) => $.platform.subscription)}</TableHead>
                <TableHead>{t(($) => $.platform.access)}</TableHead>
              </TableHeader>
              <TableBody items={rows}>
                {(row) => (
                  <TableRow id={row.id}>
                    <TableCell>
                      <LinkButton
                        variant="ghost"
                        size="sm"
                        className="max-w-64 whitespace-normal wrap-break-word"
                        href={`/platform?organization_id=${row.id}`}
                      >
                        {row.name}
                      </LinkButton>
                    </TableCell>
                    <TableCell>{t(($) => $.platform.states[row.state])}</TableCell>
                    <TableCell>
                      {row.subscription_state
                        ? t(($) => $.platform.subscriptions[row.subscription_state!])
                        : t(($) => $.platform.noSubscription)}
                    </TableCell>
                    <TableCell className="space-x-2">
                      <Badge variant="outline">
                        {t(($) => $.platform.accessModes[row.access_mode])}
                      </Badge>
                      {row.platform_suspended && (
                        <Badge variant="destructive">{t(($) => $.platform.suspended)}</Badge>
                      )}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
            {query.hasNextPage && (
              <Button
                variant="outline"
                isDisabled={query.isFetching}
                onPress={() => void query.fetchNextPage()}
              >
                {t(($) => $.platform.more)}
              </Button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
