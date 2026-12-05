import { useEffect, useRef } from "react";
import { useRouter, useRouterState, type ErrorComponentProps } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useQueryErrorResetBoundary } from "@tanstack/react-query";
import { Button, LinkButton } from "@ftksaas/ui/components/button";
import { Card } from "@ftksaas/ui/components/card";
import { LoadingProgress } from "../../components/loading-progress";
import { StateView } from "./state-view";
import { routeErrorState } from "./route-state";
import { PlanLimitState } from "./plan-limit-state";
import { RoutePlanLimitActions } from "./plan-limit-actions";

const statePageClass = "w-full max-w-[76rem] px-4 pt-5 pb-12 min-[901px]:px-8 [&_h1]:outline-none";

export function RouteNotFoundPage() {
  const { t } = useTranslation(),
    main = useRef<HTMLElement>(null);
  useEffect(() => {
    main.current?.querySelector<HTMLElement>("h1")?.focus();
  }, []);
  return (
    <main ref={main} className={`mx-auto ${statePageClass}`}>
      <Card className="py-0">
        <StateView
          kind="notFound"
          headingLevel={1}
          actions={
            <>
              <LinkButton href="/account">{t(($) => $.states.home)}</LinkButton>
              <LinkButton href="/help" variant="outline-subtle">
                {t(($) => $.states.help)}
              </LinkButton>
            </>
          }
        />
      </Card>
    </main>
  );
}
export function RouteErrorPage({
  error,
  inPanel = false,
}: ErrorComponentProps & { inPanel?: boolean }) {
  const Container = inPanel ? "div" : "main";
  const { t } = useTranslation(),
    router = useRouter(),
    main = useRef<HTMLElement>(null);
  const loading = useRouterState({ select: (state) => state.isLoading });
  const { reset: resetQueryError } = useQueryErrorResetBoundary();
  const state = routeErrorState(error);
  const canRefresh = state.retryable || state.kind === "conflict" || state.kind === "expired";
  useEffect(() => {
    resetQueryError();
    main.current?.querySelector<HTMLElement>("h1")?.focus();
  }, [error, resetQueryError]);
  async function reload() {
    const errorPage = main.current;
    const locationKey = router.state.location.state.__TSR_key;
    resetQueryError();
    await router.invalidate();
    if (
      errorPage?.isConnected ||
      router.state.location.state.__TSR_key !== locationKey ||
      document.activeElement !== document.body
    )
      return;
    const heading = document.querySelector<HTMLElement>("main h1");
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus();
  }
  const actions = (
    <>
      {canRefresh && (
        <Button
          isDisabled={loading}
          onPress={() => {
            void reload();
          }}
        >
          {state.retryable ? t(($) => $.states.retry) : t(($) => $.states.reload)}
        </Button>
      )}
      <LinkButton href="/account" variant={canRefresh ? "outline-subtle" : "default"}>
        {t(($) => $.states.home)}
      </LinkButton>
      <LinkButton href="/help" variant="outline-subtle">
        {t(($) => $.states.help)}
      </LinkButton>
    </>
  );
  return (
    <Container
      ref={(element) => {
        main.current = element;
      }}
      className={inPanel ? statePageClass : `mx-auto ${statePageClass}`}
    >
      <Card className="py-0">
        {state.planLimit ? (
          <PlanLimitState
            capacity={state.planLimit}
            headingLevel={1}
            traceId={state.traceId}
            actions={<RoutePlanLimitActions limitKey={state.planLimit.key} fallback={actions} />}
          />
        ) : (
          <StateView kind={state.kind} headingLevel={1} traceId={state.traceId} actions={actions} />
        )}
      </Card>
    </Container>
  );
}
export function RoutePendingPage() {
  return (
    <main>
      <PanelPending />
    </main>
  );
}

export function PanelError(props: ErrorComponentProps) {
  return <RouteErrorPage {...props} inPanel />;
}

export function PanelPending() {
  const { t } = useTranslation();
  return <LoadingProgress className="p-6" label={t(($) => $.states.content.loading.title)} />;
}
