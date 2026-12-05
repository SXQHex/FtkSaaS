import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertTitle, AlertDescription } from "@ftksaas/ui/components/alert";
import { Badge } from "@ftksaas/ui/components/badge";
import { Button, LinkButton } from "@ftksaas/ui/components/button";
import { Card, CardContent } from "@ftksaas/ui/components/card";
import { Collapsible, CollapsibleContent } from "@ftksaas/ui/components/collapsible";
import { Field, FieldLabel } from "@ftksaas/ui/components/field";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Skeleton } from "@ftksaas/ui/components/skeleton";

export interface PublicProgramRow {
  id: string;
  title: string;
  day: string;
  dayLabel: string;
  weekday: string;
  shortDate: string;
  today: boolean;
  durationMinutes: number;
  start: string;
  end: string;
  startsAt: string;
  endsAt: string;
  venue: string;
  fee: string;
  free: boolean;
  conditions: string;
  kind: "lesson" | "event";
  instructor?: string;
  occupancy?: { registered: number; capacity: number | null };
  timezone: string;
}

type Occupancy = PublicProgramRow["occupancy"];

function isFull(occupancy: Occupancy) {
  return Boolean(
    occupancy && occupancy.capacity !== null && occupancy.registered >= occupancy.capacity,
  );
}

function AvailabilityBadge({
  occupancy,
  className,
  soft = false,
}: {
  occupancy: Occupancy;
  className?: string;
  soft?: boolean;
}) {
  const { t } = useTranslation();
  if (!occupancy) return null;
  const full = isFull(occupancy);
  return (
    <Badge
      variant={soft || full ? "secondary" : "outline"}
      className={className}
      title={t(($) => $.publicProgram.occupancyHint)}
    >
      {t(($) => (full ? $.publicProgram.full : $.publicProgram.availablePlaces))}
    </Badge>
  );
}

function EventRegistration({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);
  return (
    <Collapsible
      className="group/event-registration"
      onExpandedChange={(expanded) => {
        if (expanded) setOpened(true);
      }}
    >
      <Button
        type="button"
        slot="trigger"
        variant="outline-subtle"
        size="sm"
        aria-label={t(($) => $.publicProgram.registerFor, { title })}
      >
        {t(($) => $.publicProgram.register)}
      </Button>
      <CollapsibleContent className="group-data-expanded/event-registration:mt-2">
        {opened && children}
      </CollapsibleContent>
    </Collapsible>
  );
}

export function PublicCalendarView({
  rows,
  events,
  address,
  timezone,
  disciplines,
  selected,
  onSelect,
  loading,
  error,
  onRetry,
  hasNext,
  onNext,
  loadingNext,
  nextError,
  refreshError,
  applyHref,
  applicationUnavailable,
  renderEventApplication,
}: {
  rows: PublicProgramRow[];
  events: PublicProgramRow[];
  address?: string;
  timezone?: string;
  disciplines: { id: string; name: string }[];
  selected: string;
  onSelect: (value: string) => void;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  hasNext?: boolean;
  onNext?: () => void;
  loadingNext?: boolean;
  nextError?: boolean;
  refreshError?: boolean;
  applyHref?: string;
  applicationUnavailable?: boolean;
  renderEventApplication?: (event: PublicProgramRow) => ReactNode;
}) {
  const { t } = useTranslation();
  const groups = Map.groupBy(rows, (row) => row.day);
  const showTimezone = timezone ? timezone !== "Europe/Istanbul" : rows.length + events.length > 0;
  const showEmpty =
    rows.length === 0 && (events.length === 0 || disciplines.length > 0 || selected);
  const localZone = (row: PublicProgramRow) =>
    row.timezone === timezone ? undefined : row.timezone;
  const dayLabel = (row: PublicProgramRow) =>
    row.today
      ? t(($) => $.publicProgram.today, { date: row.shortDate })
      : row.weekday + ", " + row.shortDate;

  return (
    <>
      <div>
        <h1 className="text-[1.75rem]/tight font-semibold tracking-[-0.02em]">
          {t(($) => $.publicProgram.title)}
        </h1>
        {address && <p className="mt-1 text-muted-foreground wrap-anywhere">{address}</p>}
      </div>
      {(disciplines.length > 0 || Boolean(selected)) && (
        <search aria-label={t(($) => $.publicProgram.filterLabel)}>
          <Field>
            <FieldLabel htmlFor="public-discipline" className="sr-only">
              {t(($) => $.publicProgram.discipline)}
            </FieldLabel>
            <NativeSelect
              id="public-discipline"
              name="discipline"
              value={selected}
              onChange={(event) => onSelect(event.target.value)}
              className="w-full max-w-64 [--input:var(--control-outline-border)] *:data-[slot=native-select]:rounded-lg *:data-[slot=native-select]:pl-3"
            >
              <NativeSelectOption value="">
                {t(($) => $.publicProgram.allLessons)}
              </NativeSelectOption>
              {disciplines.map((discipline) => (
                <NativeSelectOption key={discipline.id} value={discipline.id}>
                  {discipline.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        </search>
      )}
      {applicationUnavailable && (
        <Alert>
          <AlertTitle>{t(($) => $.publicProgram.applicationUnavailable)}</AlertTitle>
          <AlertDescription>
            {t(($) => $.publicProgram.applicationUnavailableHint)}
          </AlertDescription>
        </Alert>
      )}
      {showTimezone && !error && (
        <p className="text-sm text-muted-foreground">
          {timezone
            ? t(($) => $.publicProgram.timezone, { timezone })
            : t(($) => $.publicProgram.mixedTimezones)}
        </p>
      )}
      {loading ? (
        <div aria-busy="true" aria-label={t(($) => $.publicProgram.loading)} className="grid gap-4">
          <Skeleton className="h-5 w-36" />
          <Skeleton className="h-38 w-full" />
        </div>
      ) : error ? (
        <Alert variant="destructive">
          <AlertTitle>{t(($) => $.publicProgram.failed)}</AlertTitle>
          <AlertDescription>{t(($) => $.publicProgram.failedHint)}</AlertDescription>
          <Button variant="outline" onPress={onRetry}>
            {t(($) => $.publicProgram.retry)}
          </Button>
        </Alert>
      ) : (
        <>
          {refreshError && (
            <Alert variant="destructive">
              <AlertTitle>{t(($) => $.publicProgram.refreshFailed)}</AlertTitle>
              <AlertDescription>{t(($) => $.publicProgram.refreshHint)}</AlertDescription>
              <Button variant="outline" onPress={onRetry}>
                {t(($) => $.publicProgram.retry)}
              </Button>
            </Alert>
          )}
          {showEmpty && (
            <Card>
              <CardContent className="text-muted-foreground">
                {selected
                  ? t(($) => $.publicProgram.emptyDiscipline)
                  : disciplines.length
                    ? t(($) => $.publicProgram.emptyLessons)
                    : t(($) => $.publicProgram.empty)}
              </CardContent>
            </Card>
          )}
          {[...groups].map(([day, entries]) => {
            const label = dayLabel(entries[0]!);
            return (
              <section key={day} aria-label={label} className="grid gap-1.5">
                <h2 className="text-[0.8125rem]/normal font-medium text-muted-foreground">
                  <time dateTime={day}>{label}</time>
                </h2>
                <Card className="py-0">
                  <CardContent className="px-0">
                    <ul role="list" className="divide-y">
                      {entries.map((row) => (
                        <li
                          key={row.id}
                          className="grid min-w-0 grid-cols-[4rem_minmax(0,1fr)_auto] items-center gap-4 px-5 py-4 max-[900px]:grid-cols-[3.5rem_minmax(0,1fr)]"
                        >
                          <div className="tabular-nums">
                            <time
                              dateTime={row.startsAt}
                              className="block text-base/[1.2] font-semibold"
                            >
                              {row.start}
                            </time>
                            <span className="text-xs/normal text-muted-foreground">
                              {t(($) => $.publicProgram.duration, { minutes: row.durationMinutes })}
                            </span>
                          </div>
                          <div className="min-w-0 wrap-anywhere">
                            <h3 className="text-sm/normal font-medium">{row.title}</h3>
                            <p className="mt-0.5 text-[0.8125rem]/normal text-muted-foreground">
                              {[row.venue, row.instructor, localZone(row)]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                            {row.conditions && (
                              <p className="mt-0.5 text-[0.8125rem]/normal">{row.conditions}</p>
                            )}
                          </div>
                          <AvailabilityBadge
                            occupancy={row.occupancy}
                            className="min-w-25 max-[900px]:col-start-2"
                          />
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              </section>
            );
          })}
        </>
      )}
      {events.length > 0 && (
        <section className="mt-2 grid gap-1.5" aria-labelledby="public-program-events">
          <h2
            id="public-program-events"
            className="text-[0.8125rem]/normal font-medium text-muted-foreground"
          >
            {t(($) => $.publicProgram.events)}
          </h2>
          <Card className="py-0">
            <CardContent className="px-0">
              <ul role="list" className="divide-y">
                {events.map((event) => (
                  <li
                    key={event.id}
                    className="grid min-w-0 gap-1 px-4 pt-3.5 pb-4.5 wrap-anywhere"
                  >
                    <h3 className="text-sm/normal font-medium">{event.title}</h3>
                    <p className="text-muted-foreground">
                      <time dateTime={event.startsAt}>
                        {event.weekday}, {event.shortDate} · {event.start}
                      </time>
                      {" - "}
                      <time dateTime={event.endsAt}>{event.end}</time>
                      {[event.venue, event.instructor, localZone(event)]
                        .filter(Boolean)
                        .map((part) => " · " + part)
                        .join("")}
                    </p>
                    {event.conditions && <p>{event.conditions}</p>}
                    <div className="flex min-h-6 flex-wrap items-end gap-1">
                      <Badge variant="outline">
                        {event.free ? t(($) => $.publicProgram.free) : event.fee}
                      </Badge>
                      <AvailabilityBadge occupancy={event.occupancy} soft />
                    </div>
                    {renderEventApplication && !isFull(event.occupancy) && (
                      <EventRegistration title={event.title}>
                        {renderEventApplication(event)}
                      </EventRegistration>
                    )}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </section>
      )}
      {!error && !loading && (
        <>
          {nextError && (
            <Alert variant="destructive">
              <AlertTitle>{t(($) => $.publicProgram.moreFailed)}</AlertTitle>
            </Alert>
          )}
          {hasNext && (
            <Button variant="outline-subtle" onPress={onNext} isDisabled={loadingNext}>
              {loadingNext ? t(($) => $.publicProgram.loading) : t(($) => $.publicProgram.more)}
            </Button>
          )}
          {applyHref && (
            <Card className="mt-2 mb-3 bg-accent py-0">
              <CardContent className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
                <p className="max-w-[62ch]">
                  <strong className="font-semibold">{t(($) => $.publicProgram.cta)}</strong>{" "}
                  {t(($) => $.publicProgram.ctaHint)}
                </p>
                <LinkButton href={applyHref}>{t(($) => $.publicProgram.apply)}</LinkButton>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </>
  );
}
