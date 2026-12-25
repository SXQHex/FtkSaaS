import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import {
  ArrowLeftRightIcon,
  Building2Icon,
  ClipboardListIcon,
  CreditCardIcon,
  PackageIcon,
  ServerCogIcon,
  ShieldIcon,
  XIcon,
} from "lucide-react";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button, LinkButton } from "@ftksaas/ui/components/button";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@ftksaas/ui/components/sidebar";
import type { AccountView } from "@ftksaas/api-contracts";
import { NavMain } from "../../components/nav-main";
import { NavUser } from "../../components/nav-user";
import { getSupabaseClient } from "../../lib/supabase";
import { WorkspaceFrame } from "../workspace/panel-frame";
import { paymentHref } from "./platform-payment";

const sidebarId = "platform-sidebar";
export type PlatformSection = "payments" | "studio-requests" | "create" | "operators" | "plans";
export interface PlatformSectionAccess {
  organizations: boolean;
  payments: boolean;
  operators: boolean;
  studioRequests: boolean;
}

function PlatformNavigation({
  section,
  access,
}: {
  section?: PlatformSection;
  access: PlatformSectionAccess;
}) {
  const { t } = useTranslation();
  const { isMobile, setOpenMobile } = useSidebar();
  if (!access.organizations) return null;
  return (
    <nav aria-label={t(($) => $.platform.sections)} className="py-2">
      <NavMain
        onNavigate={() => {
          if (isMobile) setOpenMobile(false);
        }}
        items={[
          {
            title: t(($) => $.platform.organizations),
            url: "/platform",
            icon: <Building2Icon />,
            isActive: !section,
            isCurrentSection: section === "create",
          },
          ...(access.payments
            ? [
                {
                  title: t(($) => $.platform.billing.payments),
                  url: paymentHref(),
                  icon: <CreditCardIcon />,
                  isActive: section === "payments",
                },
              ]
            : []),
          ...(access.operators
            ? [
                {
                  title: t(($) => $.platform.operators.title),
                  url: "/platform?section=operators",
                  icon: <ShieldIcon />,
                  isActive: section === "operators",
                },
                {
                  title: t(($) => $.platform.planSales.title),
                  url: "/platform?section=plans",
                  icon: <PackageIcon />,
                  isActive: section === "plans",
                },
              ]
            : []),
          ...(access.studioRequests
            ? [
                {
                  title: t(($) => $.platform.studioRequests.title),
                  url: "/platform?section=studio-requests",
                  icon: <ClipboardListIcon />,
                  isActive: section === "studio-requests",
                },
              ]
            : []),
        ]}
      />
    </nav>
  );
}

function PlatformSidebar({
  name,
  pending,
  onSignOut,
  children,
}: {
  name: string;
  pending: boolean;
  onSignOut: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { isMobile, openMobile, setOpenMobile } = useSidebar();
  // Same WebKit guard as the studio sidebar: a closed drawer must not stay over the page.
  if (isMobile && !openMobile) return null;
  return (
    <Sidebar
      id={sidebarId}
      collapsible="icon"
      mobileTitle={t(($) => $.platform.sections)}
      mobileDescription={t(($) => $.platform.navigationDescription)}
    >
      <SidebarHeader className="pb-1">
        {isMobile && (
          <Button
            autoFocus
            variant="ghost"
            size="icon-sm"
            aria-label={t(($) => $.workspace.closeNavigation)}
            onPress={() => setOpenMobile(false)}
          >
            <XIcon />
          </Button>
        )}
        <header className="flex h-12 items-center gap-2 px-2 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
          <div
            aria-hidden
            className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-primary text-primary-foreground [&>svg]:size-4"
          >
            <ServerCogIcon />
          </div>
          <span className="truncate text-sm font-medium group-data-[collapsible=icon]:hidden">
            {t(($) => $.platform.title)}
          </span>
        </header>
      </SidebarHeader>
      <SidebarContent>{children}</SidebarContent>
      <SidebarFooter className="border-t p-2">
        <NavUser
          name={name}
          accountHref="/account?personal=true"
          detail={t(($) => $.auth.account)}
          pending={pending}
          onSignOut={onSignOut}
        />
      </SidebarFooter>
      <SidebarRail
        aria-label={t(($) => $.workspace.toggleNavigation)}
        title={t(($) => $.workspace.toggleNavigation)}
      />
    </Sidebar>
  );
}

function PlatformTopbar() {
  const { t } = useTranslation();
  const { isMobile, openMobile, open } = useSidebar();
  return (
    <header className="sticky top-0 z-10 flex min-h-14 shrink-0 items-center gap-3 border-b bg-background/95 px-4 py-1 backdrop-blur">
      <SidebarTrigger
        aria-label={t(($) => $.workspace.toggleNavigation)}
        aria-expanded={isMobile ? openMobile : open}
        aria-controls={sidebarId}
      />
      <h1 className="min-w-0 flex-1 truncate text-base font-semibold">
        {t(($) => $.platform.title)}
      </h1>
      <LinkButton href="/account/workspace" variant="outline" size="sm">
        <ArrowLeftRightIcon />
        {t(($) => $.platform.switchWorkspace)}
      </LinkButton>
    </header>
  );
}

/** Platform console chrome: its own sections, never the studio menu or scope switcher. */
export function PlatformShell({
  account,
  section,
  access,
  children,
}: {
  account: AccountView;
  section?: PlatformSection;
  access: PlatformSectionAccess;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const queries = useQueryClient();
  const navigate = useNavigate();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutFailed(false);
    const { error } = await getSupabaseClient().auth.signOut({ scope: "local" });
    if (error) {
      setSignOutFailed(true);
      setSigningOut(false);
      return;
    }
    queries.clear();
    await navigate({ to: "/login", replace: true });
    await router.invalidate();
  }
  return (
    <WorkspaceFrame
      chrome={{
        sidebar: (
          <PlatformSidebar
            name={account.display_name}
            pending={signingOut}
            onSignOut={() => void signOut()}
          >
            <PlatformNavigation section={section} access={access} />
          </PlatformSidebar>
        ),
        toolbar: <PlatformTopbar />,
        banner: null,
      }}
    >
      <div className="mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-5 px-4 py-6 md:px-8">
        {signOutFailed && (
          <Alert variant="destructive">
            <AlertDescription>{t(($) => $.auth.readError)}</AlertDescription>
          </Alert>
        )}
        {children}
      </div>
    </WorkspaceFrame>
  );
}
