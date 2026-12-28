import { readPublicGatewayUrl } from "../../lib/public-config";
import { z } from "zod";
import { v7 as uuidv7 } from "uuid";
import type { Interval, RequestPublicCalendarGet } from "@ftksaas/api-contracts";
import { publicApplicationDiscovery } from "./public-discovery";
import { readEnvelope } from "../../lib/backend";
import { getTemporal } from "../../lib/temporal";
import { formatMinorAmount } from "../../lib/money";
import type { PublicProgramRow } from "./public-calendar-view";

const instant = z.iso.datetime({ offset: true });
const profile = z.object({
  name: z.string().optional(),
  description: z.string().optional(),
  address: z.string().optional(),
  contact: z.object({ phone: z.string(), email: z.string().nullish() }).optional(),
  timezone: z.string().optional(),
  disciplines: z.array(z.object({ id: z.uuid(), name: z.string() })).optional(),
});
const calendar = z.object({
  items: z.array(
    z.object({
      publication_id: z.uuid(),
      title: z.string(),
      interval: z.object({ starts_at: instant, ends_at: instant }),
      venue_public_label: z.string(),
      fee_minor: z.string().regex(/^\d+$/),
      currency: z.string().regex(/^[A-Z]{3}$/),
      public_conditions: z.string(),
      discipline_ids: z.array(z.uuid()),
      kind: z.enum(["lesson", "event"]),
      timezone: z.string().min(1),
      occupancy: z
        .object({
          registered: z.number().int().nonnegative().safe(),
          capacity: z.number().int().nonnegative().safe().nullable(),
        })
        .nullable(),
      instructors: z.array(z.string()).nullable(),
    }),
  ),
  next_cursor: z.string().min(1).nullable().optional(),
  as_of: instant,
  publication_state: z.enum(["available", "unavailable"]),
  application: publicApplicationDiscovery,
  organization_profile: profile.nullish(),
  center_profile: profile.nullish(),
});
export type PublicCalendarPage = z.infer<typeof calendar>;

const closedProfile = profile.pick({ name: true, contact: true }).strict().nullish().catch(null);
const calendarResponse = z.discriminatedUnion("publication_state", [
  calendar.extend({ publication_state: z.literal("available") }),
  calendar.extend({
    publication_state: z.literal("unavailable"),
    organization_profile: closedProfile,
    center_profile: closedProfile,
  }),
]);

export function publicPublicationHeading({
  organization_profile: organization,
  center_profile: center,
}: Pick<PublicCalendarPage, "organization_profile" | "center_profile">) {
  const organizationName = organization?.name?.trim();
  const centerName = center?.name?.trim();
  const profile = center ?? organization;
  if (!profile) return undefined;
  const phone = profile.contact?.phone.trim() || undefined;
  return {
    name: organizationName || centerName,
    subtitle: (organizationName && centerName) || (phone ? undefined : profile.description),
    phone,
    email: profile.contact?.email?.trim() || undefined,
  };
}

type CalendarTemporal = Awaited<ReturnType<typeof getTemporal>>;
type FormattedPublicRow = PublicProgramRow & { timezone: string };

export function publicCalendarIntervalAt(T: CalendarTemporal, now: number): Interval {
  const start = T.Instant.fromEpochMilliseconds(now);
  return { starts_at: start.toString(), ends_at: start.add({ hours: 14 * 24 }).toString() };
}

export async function publicCalendarInterval(now = Date.now()): Promise<Interval> {
  return publicCalendarIntervalAt(await getTemporal(), now);
}

export async function readPublicCalendar(
  input: {
    slug: string;
    centerId?: string;
    disciplineId?: string;
    interval: Interval;
    cursor?: string | null;
    limit?: number;
  },
  signal?: AbortSignal,
) {
  const data = await fetchPublicCalendar(
    {
      client_api_version: 1,
      request_id: uuidv7(),
      slug: input.slug,
      interval: input.interval,
      page: {
        limit: input.limit ?? 50,
        sort: "starts_at_asc",
        ...(input.cursor ? { cursor: input.cursor } : {}),
      },
      ...(input.centerId ? { center_id: input.centerId } : {}),
      include_disciplines: true,
      include_details: true,
      ...(input.disciplineId ? { discipline_id: z.uuid().parse(input.disciplineId) } : {}),
    },
    signal,
  );
  const ids = new Set<string>();
  const T = await getTemporal();
  let previous: string | undefined;
  for (const item of data.items) {
    if (
      ids.has(item.publication_id) ||
      (input.disciplineId && !item.discipline_ids.includes(input.disciplineId)) ||
      T.Instant.compare(item.interval.starts_at, item.interval.ends_at) >= 0 ||
      T.Instant.compare(item.interval.starts_at, input.interval.starts_at) < 0 ||
      T.Instant.compare(item.interval.starts_at, input.interval.ends_at) >= 0 ||
      (previous && T.Instant.compare(previous, item.interval.starts_at) > 0)
    )
      throw new Error("Geçersiz public program yanıtı.");
    ids.add(item.publication_id);
    previous = item.interval.starts_at;
  }
  if (input.cursor && input.cursor === data.next_cursor)
    throw new Error("Geçersiz program cursor yanıtı.");
  return data;
}

async function fetchPublicCalendar(
  request: RequestPublicCalendarGet,
  signal?: AbortSignal,
): Promise<PublicCalendarPage> {
  // Let a removed Query observer cancel before the request reaches the Worker.
  await Promise.resolve();
  signal?.throwIfAborted();
  const base = readPublicGatewayUrl();
  if (!base) throw new Error("Public gateway yapılandırması eksik.");
  const response = await fetch(`${base}/api/public/calendar`, {
    method: "POST",
    credentials: "omit",
    cache: "no-store",
    signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  });
  const data = calendarResponse.parse(await readEnvelope(response, signal));
  if (data.publication_state === "unavailable") {
    if (data.items.length || data.next_cursor || data.application.state === "open")
      throw new Error("Geçersiz public yayın durumu.");
    if (request.mode === "event")
      return { ...data, organization_profile: null, center_profile: null };
  }
  return data;
}

export async function readPublicContext(
  input: { slug: string; centerId?: string; publicationId?: string },
  signal?: AbortSignal,
) {
  const { slug, centerId, publicationId } = input;
  if (publicationId && !centerId) throw Error("PUBLIC_EVENT_CENTER_REQUIRED");
  const data = await fetchPublicCalendar(
    {
      client_api_version: 1,
      request_id: uuidv7(),
      slug,
      ...(centerId ? { center_id: z.uuid().parse(centerId) } : {}),
      page: {},
      ...(publicationId
        ? { mode: "event", publication_id: z.uuid().parse(publicationId) }
        : { mode: "context" }),
    },
    signal,
  );
  if (data.next_cursor || data.items.length > (publicationId ? 1 : 0))
    throw Error("PUBLIC_CONTEXT_UNAVAILABLE");
  const event = data.items[0];
  if (
    (publicationId && !event && data.application.state === "open") ||
    (event &&
      (event.kind !== "event" ||
        event.publication_id !== publicationId ||
        Date.parse(event.interval.starts_at) >= Date.parse(event.interval.ends_at)))
  )
    throw Error("PUBLIC_CONTEXT_UNAVAILABLE");
  return data;
}

function formatProgramRows(
  T: CalendarTemporal,
  { items, as_of }: Pick<PublicCalendarPage, "items" | "as_of">,
  displayTimeZone?: string,
): FormattedPublicRow[] {
  const asOf = T.Instant.from(as_of);
  return items.map((item) => {
    const original = T.Instant.from(item.interval.starts_at).toZonedDateTimeISO(item.timezone);
    const timezone = displayTimeZone ?? item.timezone;
    const start = displayTimeZone ? original.withTimeZone(timezone) : original;
    const end = T.Instant.from(item.interval.ends_at).toZonedDateTimeISO(timezone);
    const day = start.toPlainDate();
    const time: Intl.DateTimeFormatOptions = {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    };
    return {
      id: item.publication_id,
      title: item.title,
      day: day.toString(),
      dayLabel: start.toLocaleString("tr-TR", {
        weekday: "long",
        day: "numeric",
        month: "short",
        year: "numeric",
      }),
      weekday: start.toLocaleString("tr-TR", { weekday: "long" }),
      shortDate: start.toLocaleString("tr-TR", {
        day: "numeric",
        month: "short",
        year: "numeric",
      }),
      today: day.equals(asOf.toZonedDateTimeISO(timezone).toPlainDate()),
      durationMinutes: Math.round((end.epochMilliseconds - start.epochMilliseconds) / 60_000),
      start: start.toLocaleString("tr-TR", time),
      end: end.toLocaleString(
        "tr-TR",
        day.equals(end.toPlainDate())
          ? time
          : { ...time, day: "numeric", month: "short", year: "numeric" },
      ),
      startsAt: item.interval.starts_at,
      endsAt: item.interval.ends_at,
      venue: item.venue_public_label,
      conditions: item.public_conditions,
      fee: formatMinorAmount(item.fee_minor, item.currency, {
        trimZeroFraction: item.kind === "event",
      }),
      free: /^0+$/.test(item.fee_minor),
      kind: item.kind,
      timezone: item.timezone,
      instructor: item.instructors?.join(" · ") || undefined,
      occupancy: item.occupancy ?? undefined,
    };
  });
}

export async function readPublicProgramPage(
  T: CalendarTemporal,
  input: Parameters<typeof readPublicCalendar>[0],
  signal?: AbortSignal,
  displayTimeZone?: string,
) {
  const source = await readPublicCalendar(input, signal);
  const profile = source.center_profile ?? source.organization_profile;
  return {
    rows: formatProgramRows(T, source, displayTimeZone),
    timezone: source.center_profile?.timezone ?? source.organization_profile?.timezone,
    nextCursor: source.next_cursor,
    publicationState: source.publication_state,
    applicationState: source.application.state,
    profile: profile
      ? { ...publicPublicationHeading(source), address: profile.address }
      : undefined,
    disciplines:
      source.center_profile?.disciplines ?? source.organization_profile?.disciplines ?? [],
  };
}

export function combinePublicProgramRows(
  T: CalendarTemporal,
  pages: { rows: FormattedPublicRow[]; timezone?: string }[],
): { rows: PublicProgramRow[]; timezone?: string } {
  const rows = pages.flatMap((page) => page.rows);
  const ids = new Set<string>();
  const zones = new Set<string>();
  for (const row of rows) {
    if (ids.has(row.id)) throw new Error("Yinelenen public program kaydı.");
    ids.add(row.id);
    zones.add(row.timezone);
  }
  const timezone =
    zones.size === 1 ? rows[0]?.timezone : rows.length ? undefined : pages[0]?.timezone;
  return {
    rows: rows.sort(
      (a, b) => a.day.localeCompare(b.day) || T.Instant.compare(a.startsAt, b.startsAt),
    ),
    timezone,
  };
}

export async function publicProgramRows(pages: PublicCalendarPage[]) {
  const T = await getTemporal();
  return combinePublicProgramRows(
    T,
    pages.map((page) => ({
      rows: formatProgramRows(T, page),
      timezone: page.center_profile?.timezone ?? page.organization_profile?.timezone,
    })),
  );
}
