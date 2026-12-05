import type { ReactNode } from "react";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PlanLimitRejection } from "@ftksaas/api-contracts";
import { useTranslation } from "react-i18next";
import { Button, LinkButton } from "@ftksaas/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@ftksaas/ui/components/dialog";
import { accountQuery } from "../auth/account-query";
import type { ClientScope } from "../../lib/scoped-backend";
import { workspacePersonalHref } from "../workspace/navigation";
import { hasWorkspaceManagementScope, workspaceRoles } from "../workspace/workspace";
import { useWorkspaceQuery, workspaceKeys } from "../workspace/workspace-query";

type LimitKey = PlanLimitRejection["key"];
type LimitScope = { orgId: string; centerId: string; canManagePlan: boolean };

export function PlanLimitActions({
  limitKey,
  scope,
  fallback,
  membersHref,
  onNavigate,
}: {
  limitKey: LimitKey;
  scope?: LimitScope;
  fallback?: ReactNode;
  membersHref?: string;
  onNavigate?: () => void;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const fromAudit = useRouterState({
    select: (state) => state.location.pathname.endsWith("/audit"),
  });
  if (!scope || (limitKey === "retained_resources" && !scope.canManagePlan)) return fallback;

  const { orgId, centerId, canManagePlan } = scope;
  const params = { orgId, centerId };
  const copy = t(($) => $.states.planLimit.links, { returnObjects: true });
  const people = {
    label: copy.members,
    href: membersHref ?? router.buildLocation({ to: "/o/$orgId/c/$centerId/people", params }).href,
  };
  const resources = {
    label: copy.resources,
    href: router.buildLocation({
      to: "/o/$orgId/c/$centerId/studio",
      params,
      search: { section: "resources" },
    }).href,
  };
  const planHref = router.buildLocation({
    to: "/o/$orgId/c/$centerId/settings",
    params,
    search: { section: "plan" },
  }).href;
  const destinations = {
    active_students: people,
    instructors: {
      label: copy.instructors,
      href: router.buildLocation({
        to: "/o/$orgId/c/$centerId/studio",
        params,
        search: { section: "instructors" },
      }).href,
    },
    centers: {
      label: copy.centers,
      href: workspacePersonalHref("/account", orgId, centerId),
    },
    rooms: resources,
    disciplines: resources,
    max_export_bytes: {
      label: fromAudit ? copy.audit : copy.reports,
      href: router.buildLocation({
        to: fromAudit ? "/o/$orgId/c/$centerId/audit" : "/o/$orgId/c/$centerId/reports",
        params,
      }).href,
    },
    freeze_days: people,
    retained_resources: { label: copy.plan, href: planHref },
  } satisfies Record<LimitKey, { label: string; href: string }>;
  const { label, href } = destinations[limitKey];
  const showUpgrade = canManagePlan && limitKey !== "retained_resources";

  return (
    <>
      {showUpgrade && (
        <DialogTrigger>
          <Button>{t(($) => $.states.planLimit.upgrade)}</Button>
          <Dialog showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>{t(($) => $.states.planLimit.upgrade)}</DialogTitle>
              <DialogDescription>
                {t(($) => $.states.planLimit.upgradePlaceholder)}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose autoFocus>{t(($) => $.states.planLimit.close)}</DialogClose>
            </DialogFooter>
          </Dialog>
        </DialogTrigger>
      )}
      <LinkButton
        href={href}
        onPress={onNavigate}
        variant={showUpgrade ? "outline-subtle" : "default"}
      >
        {label}
      </LinkButton>
    </>
  );
}

export function RoutePlanLimitActions({
  limitKey,
  fallback,
}: {
  limitKey: LimitKey;
  fallback: ReactNode;
}) {
  const match = useRouterState({ select: (state) => state.matches.at(-1) });
  const context: unknown = match?.context;
  const params = match?.params;
  if (
    !context ||
    typeof context !== "object" ||
    !("authUserId" in context) ||
    typeof context.authUserId !== "string" ||
    !params ||
    !("orgId" in params) ||
    !("centerId" in params) ||
    typeof params.orgId !== "string" ||
    typeof params.centerId !== "string"
  )
    return fallback;
  return (
    <VerifiedRoutePlanActions
      limitKey={limitKey}
      nativeId={context.authUserId}
      orgId={params.orgId}
      centerId={params.centerId}
      fallback={fallback}
    />
  );
}

function VerifiedRoutePlanActions({
  limitKey,
  nativeId,
  orgId,
  centerId,
  fallback,
}: {
  limitKey: LimitKey;
  nativeId: string;
  orgId: string;
  centerId: string;
  fallback: ReactNode;
}) {
  const queries = useQueryClient();
  const accountOptions = accountQuery(nativeId);
  const account = useQuery({ ...accountOptions, enabled: false });
  if (!account.isSuccess || queries.getQueryState(accountOptions.queryKey)?.isInvalidated)
    return fallback;
  return (
    <ScopedPlanLimitActions
      limitKey={limitKey}
      scope={{ accountId: account.data.id, orgId, centerId }}
      fallback={fallback}
    />
  );
}

export function ScopedPlanLimitActions({
  limitKey,
  scope,
  fallback,
  onNavigate,
}: {
  limitKey: LimitKey;
  scope: ClientScope;
  fallback?: ReactNode;
  onNavigate?: () => void;
}) {
  const { accountId, orgId, centerId } = scope;
  const queries = useQueryClient();
  const workspace = useWorkspaceQuery(accountId, orgId, false);
  if (
    !workspace.isSuccess ||
    workspace.data.selected?.id !== orgId ||
    queries.getQueryState(workspaceKeys.projection(accountId, orgId))?.isInvalidated ||
    !hasWorkspaceManagementScope(workspace.data, centerId)
  )
    return fallback;

  const canManagePlan = workspaceRoles(workspace.data, centerId).includes("owner");
  return (
    <PlanLimitActions
      limitKey={limitKey}
      scope={{ orgId, centerId, canManagePlan }}
      fallback={fallback}
      onNavigate={onNavigate}
    />
  );
}
