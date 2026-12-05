import { readTurnstileSiteKey } from "../../lib/public-config";
import { useCallback, useEffect, useRef, useState, type FormEventHandler } from "react";
import { getRouteApi } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { PublicShell } from "./public-shell";
import { PublicUnavailableView } from "./public-unavailable-view";
import { PublicApplicationView } from "./public-application-view";
import { PublicEventApplicationView } from "./public-event-application-view";
import {
  publicCalendarInterval,
  publicProgramRows,
  publicPublicationHeading,
  readPublicCalendar,
  readPublicContext,
} from "./public-calendar-read";
import { PublicTurnstile, type PublicVerification } from "./public-turnstile";
import {
  preparePublicApplication,
  preparePublicEventApplication,
  submitPublicApplication,
  type PublicApplicationAttempt,
  type PublicEventApplicationAttempt,
} from "./public-application-submit";
import { BackendError } from "../../lib/backend";
import { Alert, AlertTitle, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import { Card, CardContent } from "@ftksaas/ui/components/card";

const route = getRouteApi("/public/$slug/apply");
export function PublicApplicationRoutePage() {
  const { slug } = route.useParams();
  const { center_id, event } = route.useSearch();
  return (
    <PublicApplicationPage
      key={`${slug}:${center_id ?? ""}:${event ?? ""}`}
      slug={slug}
      centerId={center_id}
      eventId={event}
    />
  );
}

async function readApplicationContext(
  slug: string,
  centerId: string | undefined,
  eventId: string | undefined,
  signal: AbortSignal,
) {
  const data = await readPublicContext({ slug, centerId, publicationId: eventId }, signal);
  const {
    rows: [event],
  } = await publicProgramRows([data]);
  return { ...data, event };
}

type Attempt = PublicApplicationAttempt | PublicEventApplicationAttempt;
export function PublicApplicationPage({
  slug,
  centerId,
  eventId,
  inline = false,
}: {
  slug: string;
  centerId?: string;
  eventId?: string;
  inline?: boolean;
}) {
  const { t } = useTranslation();
  const [openedAt] = useState(Date.now);
  const incompleteEvent = Boolean(eventId && !centerId);
  const discovery = useQuery({
    queryKey: ["public-application-discovery", slug, centerId, openedAt, eventId],
    queryFn: ({ signal }) => readApplicationContext(slug, centerId, eventId, signal),
    enabled: !incompleteEvent,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const profile = discovery.data?.center_profile ?? discovery.data?.organization_profile;
  const heading = discovery.isSuccess ? publicPublicationHeading(discovery.data) : undefined;
  const path = `/public/${encodeURIComponent(slug)}`;
  const suffix = centerId ? `?${new URLSearchParams({ center_id: centerId })}` : "";
  const calendarHref = `${path}/calendar${suffix}`;
  const unavailable =
    incompleteEvent || (discovery.isSuccess && discovery.data.publication_state === "unavailable");
  const form =
    discovery.data?.application.state === "open" ? discovery.data.application.form : undefined;
  const event = discovery.data?.event;
  const disciplines = profile?.disciplines;
  const catalog = useQuery({
    queryKey: ["public-application-disciplines", slug, centerId, openedAt, form?.form_id],
    enabled: !eventId && !!form && !disciplines?.length && discovery.isSuccess,
    queryFn: async ({ signal }) => {
      const interval = await publicCalendarInterval(openedAt);
      const program = await readPublicCalendar({ slug, centerId, interval, limit: 1 }, signal);
      return (program.center_profile ?? program.organization_profile)?.disciplines ?? [];
    },
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const [verification, setVerification] = useState<PublicVerification>();
  const [needsVerification, setNeedsVerification] = useState(false);
  const [widget, setWidget] = useState(0);
  const [state, setState] = useState<"idle" | "sending" | "uncertain" | "rejected" | "success">(
    "idle",
  );
  const [error, setError] = useState("");
  const [focusName, setFocusName] = useState(false);
  const [received, setReceived] = useState<{ name: string; contact: string }>();
  const proof = verification?.state === "verified" ? verification.proof : undefined;
  const alertMessage =
    needsVerification && !proof ? t(($) => $.publicApplication.botPending) : error;
  const errorSummary = useRef<HTMLDivElement>(null);
  const successHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (alertMessage) errorSummary.current?.focus();
  }, [alertMessage]);
  useEffect(() => {
    if (state === "success") successHeading.current?.focus();
  }, [state]);
  const attempt = useRef<Attempt | undefined>(undefined);
  const busy = useRef(false);
  const enabled =
    !!(eventId ? event : form) &&
    !discovery.isError &&
    !discovery.isFetching &&
    !catalog.isLoading &&
    !!readTurnstileSiteKey();
  const resetVerification = () => {
    setVerification(undefined);
    setWidget((value) => value + 1);
  };
  const reportVerification = useCallback((next: PublicVerification) => {
    setVerification(next);
    if (next.state === "verified") setNeedsVerification(false);
  }, []);
  async function send(prepared: Attempt) {
    if (busy.current) return;
    if (!proof) {
      if ((!eventId || inline) && verification?.state === "failed") resetVerification();
      setNeedsVerification(true);
      return;
    }
    const recovering = state === "uncertain";
    busy.current = true;
    attempt.current = prepared;
    setState("sending");
    setError("");
    try {
      await submitPublicApplication(prepared, proof);
      if ("intake" in prepared) {
        const { display_name, email, phone } = prepared.intake;
        const contact = email || phone;
        if (contact) setReceived({ name: display_name.split(/\s+/)[0] ?? display_name, contact });
      }
      setState("success");
      attempt.current = undefined;
    } catch (cause) {
      // Preserve the immutable intent on any ambiguous result, including malformed success.
      const definitive =
        !recovering &&
        cause instanceof BackendError &&
        !cause.retryable &&
        [
          "VALIDATION_FAILED",
          "BOT_VERIFICATION_FAILED",
          "FORBIDDEN",
          "NOT_FOUND",
          "PLAN_FEATURE_UNAVAILABLE",
          "POLICY_NOT_CONFIGURED",
          "CLIENT_UPDATE_REQUIRED",
          "SERVICE_UNAVAILABLE",
        ].includes(cause.code);
      setState(definitive ? "rejected" : "uncertain");
      setError(
        t(($) => (definitive ? $.publicApplication.rejected : $.publicApplication.uncertain)),
      );
    } finally {
      busy.current = false;
      resetVerification();
    }
  }
  const refresh = () => {
    attempt.current = undefined;
    setReceived(undefined);
    setFocusName(false);
    setState("idle");
    setError("");
    setNeedsVerification(false);
    resetVerification();
    void discovery.refetch();
  };
  const reportInvalidApplication = (cause: unknown) => {
    const message = cause instanceof Error ? cause.message : undefined;
    setError(
      t(($) =>
        message === "CONTACT_REQUIRED"
          ? $.publicApplication.contactError
          : message === "HONEYPOT"
            ? $.publicApplication.honeypotError
            : $.publicApplication.invalid,
      ),
    );
  };
  const handleEventSubmit: FormEventHandler<HTMLFormElement> = (submission) => {
    if (!enabled || busy.current || state !== "idle" || !event) return;
    try {
      const data = new FormData(submission.currentTarget);
      void send(preparePublicEventApplication(event.id, slug, data, centerId));
    } catch (cause) {
      reportInvalidApplication(cause);
    }
  };
  async function handleApplicationSubmit(values: FormData) {
    if (!enabled || busy.current || state !== "idle" || !form) return;
    try {
      await send(preparePublicApplication(form, values, centerId));
    } catch (cause) {
      reportInvalidApplication(cause);
    }
  }
  const botWidget = enabled ? (
    <div className="flex flex-col items-start gap-2">
      <PublicTurnstile
        key={widget}
        appearance={eventId && !inline ? "always" : "interaction-only"}
        onVerification={reportVerification}
      />
      {verification?.state === "failed" && (
        <p role="status" className="text-sm">
          {t(($) => $.publicApplication.botError)}
        </p>
      )}
      {eventId && !inline && (
        <Button type="button" variant="outline" size="sm" onPress={resetVerification}>
          {t(($) => $.publicApplication.retryBot)}
        </Button>
      )}
    </div>
  ) : undefined;
  const notice = (
    <>
      {state === "sending" && <p role="status">{t(($) => $.publicApplication.submitting)}</p>}
      {alertMessage && (
        <Alert role="alert" ref={errorSummary} tabIndex={-1}>
          <AlertTitle>{alertMessage}</AlertTitle>
          <AlertDescription>
            {state === "uncertain" && (
              <Button
                type="button"
                variant="outline"
                onPress={() => {
                  if (attempt.current) void send(attempt.current);
                }}
              >
                {t(($) => $.publicApplication.retry)}
              </Button>
            )}
            {state === "rejected" && (
              <Button type="button" variant="outline" onPress={refresh}>
                {t(($) => $.publicApplication.refresh)}
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}
    </>
  );
  const introduction = (
    <div>
      <h1 id="public-apply-title" className="text-[1.75rem]/tight font-semibold tracking-[-0.02em]">
        {t(($) => $.publicApplication.title)}
      </h1>
      <p className="mt-1 text-muted-foreground">{t(($) => $.publicApplication.description)}</p>
    </div>
  );
  const applyCurrent = !eventId && discovery.isSuccess && !unavailable;
  const SuccessTitle = inline ? "h4" : eventId ? "h1" : "h2";
  const phone = heading?.phone;
  const email = heading?.email;
  const closedHint =
    phone && email
      ? t(($) => $.publicApplication.closedContact, { phone, email })
      : phone
        ? t(($) => $.publicApplication.closedPhone, { phone })
        : email
          ? t(($) => $.publicApplication.closedEmail, { email })
          : t(($) => $.publicApplication.closedHint);
  const unavailableContent = inline ? (
    <Alert>
      <AlertTitle>{t(($) => $.publicApplication.eventUnavailable)}</AlertTitle>
    </Alert>
  ) : (
    <PublicUnavailableView email={heading?.email} />
  );
  const content = (
    <>
      {incompleteEvent ? (
        unavailableContent
      ) : discovery.isPending || catalog.isLoading || (focusName && discovery.isFetching) ? (
        <>
          {!eventId && introduction}
          <p role="status">{t(($) => $.publicApplication.loading)}</p>
        </>
      ) : discovery.isError ? (
        <>
          {!inline && introduction}
          <Alert>
            <AlertTitle>{t(($) => $.publicApplication.readError)}</AlertTitle>
            <AlertDescription>
              <Button type="button" variant="outline" onPress={refresh}>
                {t(($) => $.publicApplication.refresh)}
              </Button>
            </AlertDescription>
          </Alert>
        </>
      ) : discovery.data.publication_state === "unavailable" ? (
        unavailableContent
      ) : state === "success" ? (
        <>
          {!eventId && introduction}
          <Card
            className={inline ? "bg-accent py-0" : "gap-0 rounded-xl border py-0 shadow-xs ring-0"}
          >
            <CardContent className="px-5 pt-3.5 pb-4 leading-normal" role="status">
              <SuccessTitle
                ref={successHeading}
                tabIndex={-1}
                className={
                  eventId && !inline
                    ? "text-2xl font-semibold"
                    : "text-base/[1.4] font-semibold tracking-[-0.01em]"
                }
              >
                {t(($) =>
                  eventId ? $.publicApplication.eventPending : $.publicApplication.success,
                )}
              </SuccessTitle>
              <p className="mt-1 text-muted-foreground wrap-anywhere">
                {eventId
                  ? t(($) => $.publicApplication.eventPendingHint)
                  : received
                    ? t(($) => $.publicApplication.successContactHint, received)
                    : t(($) => $.publicApplication.successHint)}
              </p>
              {!eventId && (
                <Button
                  type="button"
                  variant="outline-subtle"
                  className="mt-3"
                  onPress={() => {
                    refresh();
                    setFocusName(true);
                  }}
                >
                  {t(($) => $.publicApplication.again)}
                </Button>
              )}
            </CardContent>
          </Card>
        </>
      ) : eventId ? (
        event ? (
          <PublicEventApplicationView
            event={event}
            inline={inline}
            locked={state !== "idle"}
            botWidget={botWidget}
            notice={notice}
            onSubmit={enabled ? handleEventSubmit : undefined}
          />
        ) : (
          unavailableContent
        )
      ) : (
        <>
          {introduction}
          {discovery.data.application.state === "closed" ? (
            <Card className="gap-0 rounded-xl border py-0 shadow-xs ring-0">
              <CardContent className="px-5 pt-3.5 pb-4 leading-normal wrap-anywhere">
                <p className="font-semibold">{t(($) => $.publicApplication.closed)}</p>
                <p className="text-muted-foreground">{closedHint}</p>
              </CardContent>
            </Card>
          ) : (
            <PublicApplicationView
              key={form ? JSON.stringify(form) : "unavailable"}
              form={form}
              interests={disciplines?.length ? disciplines : (catalog.data ?? [])}
              locked={state !== "idle"}
              focusName={focusName}
              botWidget={botWidget}
              notice={notice}
              onSubmit={enabled ? handleApplicationSubmit : undefined}
            />
          )}
        </>
      )}
    </>
  );
  if (inline) return content;
  return (
    <PublicShell
      heading={heading}
      calendarHref={calendarHref}
      applyHref={unavailable || applyCurrent ? `${path}/apply${suffix}` : undefined}
      applyCurrent={applyCurrent}
    >
      {content}
    </PublicShell>
  );
}
