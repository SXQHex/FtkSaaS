import { useEffect, useRef } from "react";
import { useRouter, useRouterState, type ErrorComponentProps } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useQueryErrorResetBoundary } from "@tanstack/react-query";
import { Button, LinkButton } from "@ftksaas/ui/components/button";
import { Card } from "@ftksaas/ui/components/card";
import { StateView } from "./state-view";
import { routeErrorState } from "./route-state";
export function RouteNotFoundPage() {
  const { t } = useTranslation(),
    main = useRef<HTMLElement>(null);
  useEffect(() => {
    main.current?.querySelector<HTMLElement>("h1")?.focus();
  }, []);
  return (
    <main
      ref={main}
      className="mx-auto flex min-h-[50dvh] w-full max-w-2xl items-center p-4 [&_h1]:outline-none [&_h1]:focus-visible:underline"
    >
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
  const content = (
    <StateView
      kind={state.kind}
      headingLevel={1}
      traceId={state.traceId}
      actions={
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
      }
    />
  );
  return (
    <Container
      ref={(element) => {
        main.current = element;
      }}
      className={
        inPanel
          ? "w-full max-w-[76rem] px-4 pt-5 pb-12 min-[901px]:px-8 [&_h1]:outline-none [&_h1]:focus-visible:underline"
          : "mx-auto flex min-h-[50dvh] w-full max-w-2xl items-center p-4 [&_h1]:outline-none [&_h1]:focus-visible:underline"
      }
    >
      {inPanel ? <Card className="rounded-[0.75rem] py-0">{content}</Card> : content}
    </Container>
  );
}
export function RoutePendingPage() {
  return (
    <main className="mx-auto mt-10 w-full max-w-2xl p-4">
      <StateView kind="loading" headingLevel={1} />
    </main>
  );
}

export function PanelError(props: ErrorComponentProps) {
  return <RouteErrorPage {...props} inPanel />;
}

export function PanelPending() {
  return (
    <div className="mx-auto mt-10 w-full max-w-2xl p-4">
      <StateView kind="loading" headingLevel={1} />
    </div>
  );
}
