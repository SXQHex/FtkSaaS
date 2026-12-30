// Page composition from official @shadcn/sidebar-07.
import { useEffect, useState, type ReactNode } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { BellIcon, MoonIcon, UsersRoundIcon } from "lucide-react";
import {
  hasCenterPermission,
  hasWorkspaceManagementScope,
  readWorkspace,
  workspaceRoles,
} from "./workspace";
import { useWorkspaceQuery } from "./workspace-query";
import {
  workspaceNavigation,
  workspacePersonalHref,
  type NavigationKey,
  type NavigationView,
} from "./navigation";
import { NavigationSearch } from "./navigation-search";
import { BackendError } from "../../lib/backend";
import { AppSidebar } from "../../components/app-sidebar";
import { SidebarTrigger, useSidebar } from "@ftksaas/ui/components/sidebar";
import { WorkspaceFrame } from "./panel-frame";
import { usePanelView, usePanelChrome } from "./panel-context";
import { Button, LinkButton } from "@ftksaas/ui/components/button";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { Separator } from "@ftksaas/ui/components/separator";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbLink,
} from "@ftksaas/ui/components/breadcrumb";
import { StateBanner } from "../states/state-view";
import { settingsSectionHref } from "../settings/settings-pages";
import { settingsSubscriptionQuery } from "../settings/settings-subscription";
import { businessWorkspaceQuery } from "../business/business-workspace";
import { cn } from "@ftksaas/ui/lib/utils";
export interface WorkspaceSelection {
  organizationId?: string;
  centerId?: string;
}
export interface WorkspaceScopeControl extends WorkspaceSelection {
  locked?: boolean;
  onOrganization: (id: string) => void;
  onCenter: (id: string) => void;
  onResolved?: (selection: WorkspaceSelection) => void;
}
function NavigationTrigger() {
  const { t } = useTranslation();
  const { isMobile, openMobile, open } = useSidebar();
  return (
    <SidebarTrigger
      aria-label={t(($) => $.workspace.toggleNavigation)}
      aria-expanded={isMobile ? openMobile : open}
      aria-controls="workspace-sidebar"
    />
  );
}
export function WorkspaceLayout({
  accountId,
  name,
  pending,
  onSignOut,
  children,
  onThemeChange,
  scopeControl,
  scopeLocked = false,
  pageTitle,
}: {
  accountId: string;
  name: string;
  pending: boolean;
  onSignOut: () => void;
  children:
    | ReactNode
    | ((
        selection: WorkspaceSelection & {
          workspace?: Awaited<ReturnType<typeof readWorkspace>>;
          loading: boolean;
          navigationHrefs: ReadonlyMap<NavigationKey, string | undefined>;
        },
      ) => ReactNode);
  scopeControl?: WorkspaceScopeControl;
  scopeLocked?: boolean;
  pageTitle?: string;
  onThemeChange?: () => void;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [localOrganizationId, setOrganizationId] = useState<string>();
  const [localCenterId, setSelectedCenterId] = useState<string>();
  const organizationId = scopeControl ? scopeControl.organizationId : localOrganizationId;
  const selectedCenterId = scopeControl ? scopeControl.centerId : localCenterId;
  const queries = useQueryClient();
  const scope = useWorkspaceQuery(accountId, organizationId);
  useEffect(() => {
    const error = scope.error;
    if (
      (error instanceof BackendError &&
        ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(error.code)) ||
      (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message))
    ) {
      queries.clear();
      void router.invalidate();
    }
  }, [scope.error, queries, router]);
  const view = scope.isError && !scopeLocked ? undefined : scope.data;
  const centerId =
    (selectedCenterId && view?.centers.some((center) => center.id === selectedCenterId)
      ? selectedCenterId
      : undefined) ?? (view?.centers.length === 1 ? view.centers[0]?.id : undefined);
  const resolvedOrganizationId = view?.selected?.id;
  const [preferredView, setPreferredView] = usePanelView(
    accountId,
    resolvedOrganizationId,
    centerId,
  );
  const onResolved = scopeControl?.onResolved;
  useEffect(() => {
    onResolved?.({ organizationId: resolvedOrganizationId, centerId });
  }, [onResolved, resolvedOrganizationId, centerId]);
  const roles = workspaceRoles(view, centerId);
  const modes: NavigationView[] = [];
  if (roles.some((role) => ["owner", "org_manager", "center_manager", "staff"].includes(role)))
    modes.push("management");
  if (roles.includes("instructor")) modes.push("instructor");
  if (!modes.length) modes.push("account");
  const mode =
    preferredView && modes.includes(preferredView)
      ? preferredView
      : pathname.startsWith("/instructor/") && modes.includes("instructor")
        ? "instructor"
        : (modes[0] ?? "account");
  const scopedAccount =
    !scope.isError && resolvedOrganizationId && centerId
      ? { accountId, orgId: resolvedOrganizationId, centerId }
      : undefined;
  const ownerScope = roles.includes("owner") ? scopedAccount : undefined;
  const setupScope = view?.selected?.access_mode === "bootstrap" ? scopedAccount : undefined;
  const subscriptionScope = ownerScope ?? setupScope;
  const subscription = useQuery(
    subscriptionScope
      ? settingsSubscriptionQuery(subscriptionScope)
      : { queryKey: ["settings-subscription-inactive", accountId], queryFn: skipToken },
  );
  const starter =
    !!ownerScope && !subscription.isError && subscription.data?.subscription.plan === "starter";
  const subscriptionPlan = subscription.isError ? undefined : subscription.data?.subscription.plan;
  const manyCenters = (view?.centers.filter((center) => center.state === "active").length ?? 0) > 1;
  const canManageCenters = roles.some(
    (role) => role === "org_manager" || role === "center_manager",
  );
  const businessScope =
    !ownerScope &&
    !scope.isError &&
    resolvedOrganizationId &&
    centerId &&
    canManageCenters &&
    ["/instructors", "/rooms", "/centers"].some((path) => pathname.endsWith(path))
      ? { accountId, orgId: resolvedOrganizationId, centerId }
      : undefined;
  const businessAccess = useQuery(
    businessScope
      ? businessWorkspaceQuery(businessScope)
      : {
          queryKey: ["business-workspace-inactive", accountId],
          queryFn: skipToken,
        },
  );
  const business = ownerScope
    ? subscriptionPlan === "business"
    : businessScope
      ? !businessAccess.isError && businessAccess.data === true
      : canManageCenters && manyCenters;
  const groups = workspaceNavigation(
    mode,
    resolvedOrganizationId,
    centerId,
    starter,
    business,
    (permission) => !!centerId && hasCenterPermission(view, centerId, permission),
    roles,
  );
  const accountHref = workspacePersonalHref("/account", resolvedOrganizationId, centerId);
  const memberSearchScope =
    mode === "management" &&
    view?.selected?.id &&
    centerId &&
    hasCenterPermission(view, centerId, "person.read") &&
    !scope.isError &&
    !scopeLocked &&
    !scopeControl?.locked
      ? { accountId, orgId: view.selected.id, centerId }
      : undefined;
  const manager =
    memberSearchScope && hasWorkspaceManagementScope(view, memberSearchScope.centerId);
  const roleNames = roles.map((role) => t(($) => $.workspace.roles[role]));
  const roleLabel = roleNames.length ? roleNames.join(", ") : t(($) => $.auth.account);
  const caption = t(($) => $.workspace.views[mode]);
  const chooseMode = (value: string) => {
    if (scopeLocked || scopeControl?.locked) return;
    if (value === "management" || value === "instructor" || value === "account")
      setPreferredView(value);
  };
  const renderChrome = (interactive: boolean, checkingAccess = false) => ({
    kind: "workspace" as const,
    sidebar: (
      <AppSidebar
        key={accountId}
        name={name}
        accountHref={accountHref}
        pending={!interactive || pending}
        checkingAccess={checkingAccess}
        scopeLocked={!interactive || scopeLocked || scopeControl?.locked}
        onSignOut={onSignOut}
        view={view}
        loading={scope.isPending}
        failed={scope.isError}
        onRefresh={() => {
          if (interactive) void scope.refetch();
        }}
        centerId={centerId}
        onOrganization={(id) => {
          if (scopeLocked || scopeControl?.locked) return;
          if (scopeControl) scopeControl.onOrganization(id);
          else {
            setOrganizationId(id);
            setSelectedCenterId(undefined);
          }
          setPreferredView(undefined);
        }}
        onCenter={(id) => {
          if (scopeLocked || scopeControl?.locked) return;
          if (scopeControl) scopeControl.onCenter(id);
          else setSelectedCenterId(id);
          setPreferredView(undefined);
        }}
        groups={groups}
        roleLabel={roleLabel}
        pathname={pathname}
      />
    ),
    toolbar: (
      <header
        inert={!interactive}
        className={cn(
          "workspace-topbar @container/workspace sticky top-0 z-10 flex min-h-14 shrink-0 items-center gap-2 border-b bg-background/95 px-4 py-1 backdrop-blur",
          checkingAccess && "*:invisible",
        )}
      >
        <NavigationTrigger />
        <Separator
          orientation="vertical"
          className="mx-1 data-vertical:h-4 data-vertical:self-auto"
        />
        <Breadcrumb
          className="hidden min-w-0 flex-1 min-[361px]:block"
          aria-label={t(($) => $.workspace.breadcrumb)}
        >
          <BreadcrumbList className="flex-nowrap">
            <BreadcrumbItem className="hidden @min-[901px]/workspace:inline-flex">
              <BreadcrumbLink href={groups[0]?.items[0]?.url}>{caption}</BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbItem className="min-w-0">
              <BreadcrumbPage className="block min-w-0 truncate">
                {pageTitle ?? t(($) => $.auth.account)}
              </BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2 min-[641px]:shrink-0 min-[641px]:flex-nowrap">
          {setupScope &&
            !subscription.isError &&
            !subscription.isFetching &&
            subscription.data?.subscription.state === "pending_payment" && (
              <LinkButton
                href={`/o/${setupScope.orgId}/c/${setupScope.centerId}/plan`}
                variant="outline"
                size="sm"
                isDisabled={pending || scopeLocked || scopeControl?.locked}
              >
                {t(($) => $.settings.tabs.plan)}
              </LinkButton>
            )}
          {modes.length > 1 && (
            <>
              <ToggleGroup
                className="flex shrink-0"
                variant="segmented"
                size="segmented"
                selectionMode="single"
                disallowEmptySelection
                isDisabled={scopeLocked || scopeControl?.locked}
                selectedKeys={new Set([mode])}
                aria-label={t(($) => $.workspace.viewMode)}
                onSelectionChange={(keys) => {
                  const first = [...keys][0];
                  if (typeof first === "string") chooseMode(first);
                }}
              >
                {modes.map((value) => (
                  <ToggleGroupItem
                    className="h-6.5 px-2 text-[0.8125rem] min-[641px]:px-2.5"
                    key={value}
                    id={value}
                  >
                    {t(($) => $.workspace.viewLabels[value])}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </>
          )}
          <div className="inline-flex">
            <NavigationSearch
              key={pathname}
              disabled={!interactive}
              settingsHref={
                manager
                  ? (section) => settingsSectionHref(memberSearchScope, section, roles)
                  : undefined
              }
              memberScope={memberSearchScope}
              showActions={
                !pending && !scopeLocked && !scopeControl?.locked && mode === "management"
              }
              managementActions={Boolean(manager)}
              canInvite={Boolean(
                memberSearchScope &&
                hasCenterPermission(view, memberSearchScope.centerId, "person.manage"),
              )}
              onThemeChange={onThemeChange}
              onSignOut={onSignOut}
              groups={[
                ...groups,
                {
                  key: "personal",
                  items: [
                    ...(groups.some((group) => group.items.some((item) => item.key === "account"))
                      ? []
                      : [{ key: "account" as const, url: accountHref, icon: <UsersRoundIcon /> }]),
                    { key: "help", url: "/help", icon: <UsersRoundIcon /> },
                  ],
                },
              ]}
            />
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t(($) => $.workspace.changeTheme)}
            isDisabled={!onThemeChange}
            onPress={onThemeChange}
          >
            <MoonIcon />
          </Button>
          <LinkButton
            href={workspacePersonalHref("/inbox", resolvedOrganizationId, centerId)}
            variant="ghost"
            size="icon-sm"
            aria-label={t(($) => $.workspace.notifications)}
          >
            <BellIcon />
          </LinkButton>
        </div>
      </header>
    ),
    banner: !checkingAccess && view?.selected?.access_mode === "closed" && (
      <StateBanner kind="readOnly" />
    ),
  });
  const shared = usePanelChrome(
    "workspace",
    { organizationId: resolvedOrganizationId, centerId },
    renderChrome,
  );
  const content =
    typeof children === "function"
      ? children({
          organizationId: resolvedOrganizationId,
          centerId,
          workspace: view,
          loading: scope.isPending,
          navigationHrefs: new Map<NavigationKey, string | undefined>([
            ...groups.flatMap(({ items }) => items.map(({ key, url }) => [key, url] as const)),
            ["account", accountHref],
          ]),
        })
      : children;
  const pageContent = (
    <div className="w-full min-w-0 pt-5 pb-12 ps-[max(1rem,env(safe-area-inset-left,0px))] pe-[max(1rem,env(safe-area-inset-right,0px))] min-[901px]:ps-[max(2rem,env(safe-area-inset-left,0px))] min-[901px]:pe-[max(2rem,env(safe-area-inset-right,0px))]">
      {content}
    </div>
  );
  return shared ? (
    pageContent
  ) : (
    <WorkspaceFrame chrome={renderChrome(true)}>{pageContent}</WorkspaceFrame>
  );
}
