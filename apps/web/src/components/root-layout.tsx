import { PanelOutlet } from "./panel-outlet";
import { CompletionNotice } from "./completion-notice";
import { preloadLinkedRoute } from "./route-code-preload";
import {
  Dialog,
  I18nProvider,
  Modal,
  ModalOverlay,
  RouterProvider as AriaRouterProvider,
} from "react-aria-components";
import { UNSAFE_PortalProvider } from "react-aria/PortalProvider";
import { useTranslation } from "react-i18next";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { Outlet, useRouter, useRouterState } from "@tanstack/react-router";
import { DisplayTimeZone } from "../lib/display-time-zone";
import { accountQuery } from "../features/auth/account-query";
import { settledAccountTimeZone } from "../features/account/appearance";
import { useAccountAppearanceQuery } from "../features/account/use-account-appearance";
import { useAuthSession } from "../features/auth/use-auth-session";
import { calendarSessionReturn } from "../features/auth/calendar-session-return";
import { PrivateSessionRevision } from "../features/auth/private-session-revision";
import { observeQueryAccessFailures } from "../features/auth/query-access-recovery";
import { PanelPending, RoutePendingPage } from "../features/states/route-state-pages";
import { NetworkNotice } from "../features/states/network-notice";
import { isUnscopedPath, usePendingDestination } from "../lib/route-navigation";

const isDevelopment = import.meta.env.DEV && import.meta.env.MODE === "development";
const Devtools = isDevelopment ? lazy(() => import("./devtools")) : () => null;
const FormPreview = isDevelopment ? lazy(() => import("../examples/form-preview")) : () => null;

const StateGallery = isDevelopment ? lazy(() => import("../examples/state-gallery")) : () => null;

export function RootLayout() {
  const { i18n, t } = useTranslation();
  const router = useRouter();
  const queries = useQueryClient();
  const [checkingAccess, setCheckingAccess] = useState(false);
  const [sameActorHandoff, setSameActorHandoff] = useState(false);
  const [sessionRevision, setSessionRevision] = useState(0);
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null);
  const { pathname, privatePagePath, authUserId } = useRouterState({
    select: ({ location, matches }) => {
      const match = matches.at(-1);
      const context: unknown = match?.context;
      return {
        authUserId:
          context &&
          typeof context === "object" &&
          "authUserId" in context &&
          typeof context.authUserId === "string"
            ? context.authUserId
            : undefined,
        pathname: location.pathname,
        privatePagePath:
          match && !match.staticData.panel && !isUnscopedPath(match.pathname)
            ? match.pathname
            : undefined,
      };
    },
    structuralSharing: true,
  });
  const pendingLocation = usePendingDestination();
  const anonymousProgram = pathname.startsWith("/public/");
  const onSessionHandoff = useCallback((pending: boolean) => {
    setSameActorHandoff(pending);
    if (pending) setSessionRevision((value) => value + 1);
  }, []);
  const authReady = useAuthSession(!anonymousProgram, onSessionHandoff);
  const accountId = useQueries({
    queries: ([false, true] as const).map((platform) => ({
      ...accountQuery(authUserId ?? "", platform),
      enabled: false,
    })),
    combine: (results) => results.find((result) => result.data)?.data?.id,
  });
  const appearance = useAccountAppearanceQuery(authReady && authUserId ? accountId : undefined);
  const displayTimeZone =
    authUserId && accountId ? (settledAccountTimeZone(appearance) ?? null) : undefined;
  // These screens have no domain account Query; MFA/recovery still enforce
  // native session and assurance in their own Router beforeLoad guards.
  const unscopedRoute = isUnscopedPath(pathname);
  useEffect(() => {
    if (unscopedRoute) return;
    return observeQueryAccessFailures(queries, {
      onChecking: setCheckingAccess,
      invalidateRoute: () => router.invalidate({ sync: true }),
      showLogin: () => {
        const next = calendarSessionReturn(router.latestLocation.pathname);
        return router.navigate({
          to: "/login",
          ...(next ? { search: { next } } : {}),
          replace: true,
        });
      },
    });
  }, [unscopedRoute, queries, router]);
  const privateAuthPending = !authReady && !unscopedRoute;
  const privatePresentationHidden = (checkingAccess || privateAuthPending) && !unscopedRoute;
  // The hidden overlay cannot take focus back itself when its focused button was disabled meanwhile.
  useEffect(() => {
    if (privatePresentationHidden || !portalContainer) return;
    // The loading dialog restores the previous field in the next frame; act only if that found none.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if (document.activeElement === document.body)
          [
            ...portalContainer.querySelectorAll<HTMLElement>(
              '[role="dialog"], [role="alertdialog"]',
            ),
          ]
            .at(-1)
            ?.focus();
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [privatePresentationHidden, portalContainer]);
  // Preserve in-flight native commands without exposing any old private UI.
  // Queries were already evicted and Router guards must finish before reveal.
  const preserveCommandTree = privateAuthPending && sameActorHandoff;
  const showExample =
    isDevelopment && new URLSearchParams(window.location.search).has("__form_example");
  const showStates =
    isDevelopment && new URLSearchParams(window.location.search).has("__states_example");
  const holdingPrivatePage = !!(pendingLocation && privatePagePath && !showExample && !showStates);
  // Preserve local state during search changes on the same private page.
  const keepRouteMounted = !holdingPrivatePage || pendingLocation.pathname === privatePagePath;
  const presentationHidden = privatePresentationHidden || holdingPrivatePage;
  const routePending = unscopedRoute ? <RoutePendingPage /> : <PanelPending />;
  return (
    <I18nProvider locale={i18n.resolvedLanguage ?? i18n.language}>
      <AriaRouterProvider
        navigate={(href) => {
          const url = new URL(href, window.location.href);
          void router.navigate({ href: `${url.pathname}${url.search}${url.hash}` });
        }}
      >
        <NetworkNotice />
        <div
          className="contents"
          onPointerOver={(event) => {
            void preloadLinkedRoute(router, event.target, event.relatedTarget);
          }}
          onFocusCapture={(event) => {
            void preloadLinkedRoute(router, event.target, event.relatedTarget);
          }}
          style={{ display: presentationHidden ? "none" : undefined }}
          inert={presentationHidden}
          aria-hidden={presentationHidden}
        >
          <UNSAFE_PortalProvider getContainer={() => portalContainer}>
            {portalContainer && keepRouteMounted && (
              <Suspense fallback={presentationHidden ? null : routePending}>
                {privateAuthPending && !preserveCommandTree ? null : showStates ? (
                  <StateGallery />
                ) : showExample ? (
                  <FormPreview />
                ) : (
                  <PrivateSessionRevision value={sessionRevision}>
                    <DisplayTimeZone value={displayTimeZone}>
                      <PanelOutlet pendingLocation={pendingLocation}>
                        <Outlet />
                      </PanelOutlet>
                    </DisplayTimeZone>
                  </PrivateSessionRevision>
                )}
              </Suspense>
            )}
          </UNSAFE_PortalProvider>
          {/* Mount open overlays only once their native focus/aria hooks have a connected host. */}
          <div
            ref={setPortalContainer}
            className={pendingLocation ? "contents invisible" : "contents"}
            inert={!!pendingLocation}
          />
          <CompletionNotice hidden={privateAuthPending} />
        </div>
        {holdingPrivatePage && !privatePresentationHidden && <RoutePendingPage />}
        <ModalOverlay
          isOpen={privatePresentationHidden}
          isDismissable={false}
          isKeyboardDismissDisabled
          className="fixed inset-0 z-50 bg-background"
        >
          <Modal className="size-full outline-none">
            <Dialog
              aria-label={t(($) => $.states.content.loading.title)}
              className="size-full outline-none"
            >
              <PanelPending />
            </Dialog>
          </Modal>
        </ModalOverlay>
        <Suspense fallback={null}>
          <Devtools />
        </Suspense>
      </AriaRouterProvider>
    </I18nProvider>
  );
}
