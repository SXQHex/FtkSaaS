import {
  Suspense,
  useCallback,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
  type CSSProperties,
} from "react";
import { useRouter } from "@tanstack/react-router";
import { SidebarInset, SidebarProvider, useSidebar } from "@ftksaas/ui/components/sidebar";
import { PanelPending } from "../states/route-state-pages";
import { MemberShellView } from "../member/member-shell-view";
import type { WorkspaceSelection } from "./workspace-layout";

import {
  PanelContext,
  type WorkspaceChrome,
  type MemberChrome,
  type PanelRoute,
  type PanelScope,
  type Registration,
  type PreferredView,
  type RenderChrome,
} from "./panel-context";

function CloseMobileNavigation() {
  const router = useRouter();
  const { setOpenMobile } = useSidebar();
  useLayoutEffect(
    () =>
      router.subscribe("onBeforeNavigate", ({ hrefChanged }) => {
        if (hrefChanged) setOpenMobile(false);
      }),
    [router, setOpenMobile],
  );
  return null;
}

export function WorkspaceFrame({
  chrome,
  children,
}: {
  chrome?: WorkspaceChrome;
  children: ReactNode;
}) {
  return (
    <SidebarProvider style={{ "--sidebar-width-icon": "3.5rem" } as CSSProperties}>
      <CloseMobileNavigation />
      {chrome?.sidebar}
      <SidebarInset className="min-w-0">
        {chrome?.toolbar}
        {chrome?.banner}
        {children}
      </SidebarInset>
    </SidebarProvider>
  );
}

export function MemberFrame({
  chrome,
  contentKey,
  checkingAccess = false,
  children,
}: {
  chrome?: MemberChrome;
  contentKey?: string;
  checkingAccess?: boolean;
  children: ReactNode;
}) {
  return (
    <MemberShellView
      contentKey={contentKey}
      brand={chrome?.brand ?? ""}
      subtitle={chrome?.subtitle ?? ""}
      navigationLabel={chrome?.navigationLabel ?? ""}
      links={chrome?.links ?? []}
      actions={chrome?.actions}
      linksDisabled={chrome?.linksDisabled}
      checkingAccess={checkingAccess}
    >
      <div className={checkingAccess ? "contents invisible" : "contents"} inert={checkingAccess}>
        {chrome?.scopeSelectors}
      </div>
      {children}
    </MemberShellView>
  );
}

function matchesSelection(scope: PanelScope, selection: WorkspaceSelection) {
  return (
    (!scope.organizationId || scope.organizationId === selection.organizationId) &&
    (!scope.centerId || scope.centerId === selection.centerId)
  );
}

export function ActivePanel({
  route,
  pending,
  routeReady,
  children,
}: {
  route: PanelRoute;
  pending?: { restoring: boolean; scope: PanelScope | undefined };
  routeReady: boolean;
  children: ReactNode;
}) {
  const [registration, setRegistration] = useState<Registration>();
  const [preference, setPreference] = useState<PreferredView>();
  const attach = useCallback(
    (owner: string, route: PanelRoute, selection: WorkspaceSelection, render: RenderChrome) => {
      setRegistration({ owner, route, selection, attached: true, render });
    },
    [],
  );
  const detach = useCallback((owner: string) => {
    setRegistration((last) => (last?.owner === owner ? { ...last, attached: false } : last));
  }, []);
  const context = useMemo(
    () => ({ route, preference, setPreference, attach, detach }),
    [route, preference, attach, detach],
  );
  const sameDestination =
    pending?.scope?.kind === route.kind &&
    !!registration &&
    pending.scope.organizationId === registration.selection.organizationId &&
    pending.scope.centerId === registration.selection.centerId;
  // History always rechecks access. A different scope may only render once its guards finish.
  const verifying = !!pending && (pending.restoring || !sameDestination);
  const active = !pending && routeReady && registration?.route === route && registration.attached;
  // A terminal route error never registers new chrome after an access check.
  const concealChrome = verifying || (!pending && !active);
  const sameScope = registration && matchesSelection(route, registration.selection);
  const chrome =
    registration && (active || sameScope || pending)
      ? registration.render(active, concealChrome)
      : undefined;
  const content = verifying ? (
    <PanelPending />
  ) : (
    <Suspense fallback={<PanelPending />}>
      <div className="contents" inert={!!pending}>
        {children}
      </div>
    </Suspense>
  );
  return (
    <PanelContext value={context}>
      {route.kind === "workspace" ? (
        <WorkspaceFrame chrome={chrome?.kind === "workspace" ? chrome : undefined}>
          {content}
        </WorkspaceFrame>
      ) : (
        <MemberFrame
          chrome={chrome?.kind === "member" ? chrome : undefined}
          contentKey={route.id}
          checkingAccess={concealChrome}
        >
          {content}
        </MemberFrame>
      )}
    </PanelContext>
  );
}
