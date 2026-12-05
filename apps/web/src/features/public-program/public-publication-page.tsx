import { useState } from "react";
import { getRouteApi } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { PublicShell } from "./public-shell";
import { PublicUnavailableView } from "./public-unavailable-view";
import { publicPublicationHeading, readPublicContext } from "./public-calendar-read";
import { Alert, AlertTitle, AlertDescription } from "@ftksaas/ui/components/alert";
import { LinkButton } from "@ftksaas/ui/components/button";
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
  EmptyContent,
} from "@ftksaas/ui/components/empty";

const route = getRouteApi("/public/$slug/unavailable");
export function PublicPublicationRoutePage() {
  const { slug } = route.useParams();
  const { center_id } = route.useSearch();
  return (
    <PublicPublicationPage key={`${slug}:${center_id ?? ""}`} slug={slug} centerId={center_id} />
  );
}
function PublicPublicationPage({ slug, centerId }: { slug: string; centerId?: string }) {
  const { t } = useTranslation();
  const [openedAt] = useState(Date.now);
  const publication = useQuery({
    queryKey: ["public-publication-state", slug, centerId, openedAt],
    queryFn: ({ signal }) => readPublicContext({ slug, centerId }, signal),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const path = `/public/${encodeURIComponent(slug)}`;
  const suffix = centerId ? `?${new URLSearchParams({ center_id: centerId })}` : "";
  const calendarHref = `${path}/calendar${suffix}`;
  const unavailable = publication.isSuccess && publication.data.publication_state === "unavailable";
  const profile = publication.isSuccess ? publicPublicationHeading(publication.data) : undefined;
  return (
    <PublicShell
      heading={profile}
      calendarHref={calendarHref}
      applyHref={unavailable ? `${path}/apply${suffix}` : undefined}
    >
      {publication.isPending ? (
        <>
          <h1 className="text-3xl font-semibold">{t(($) => $.publicProgram.stateTitle)}</h1>
          <p role="status">{t(($) => $.publicProgram.loading)}</p>
        </>
      ) : publication.isError ? (
        <>
          <h1 className="text-3xl font-semibold">{t(($) => $.publicProgram.stateTitle)}</h1>
          <Alert>
            <AlertTitle>{t(($) => $.publicProgram.stateError)}</AlertTitle>
            <AlertDescription>{t(($) => $.publicProgram.stateErrorHint)}</AlertDescription>
          </Alert>
        </>
      ) : publication.data.publication_state === "unavailable" ? (
        <PublicUnavailableView email={profile?.email} />
      ) : (
        <Empty className="py-12">
          <EmptyHeader>
            <EmptyTitle>
              <h1>{t(($) => $.publicProgram.available)}</h1>
            </EmptyTitle>
            <EmptyDescription>{t(($) => $.publicProgram.availableHint)}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <LinkButton href={calendarHref}>{t(($) => $.publicProgram.program)}</LinkButton>
          </EmptyContent>
        </Empty>
      )}
    </PublicShell>
  );
}
