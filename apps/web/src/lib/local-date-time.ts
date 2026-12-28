import { z } from "zod";
import { getTemporal } from "./temporal";

const localDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/);

export function resolveLocalDateTime(
  temporal: Awaited<ReturnType<typeof getTemporal>>,
  value: string,
  timeZone: string,
) {
  return temporal.PlainDateTime.from(value, { overflow: "reject" }).toZonedDateTime(timeZone, {
    disambiguation: "reject",
  });
}

export async function localDateTimeWithOffset(value: string, timeZone: string) {
  const temporal = await getTemporal();
  const zoned = resolveLocalDateTime(temporal, localDateTime.parse(value), timeZone);
  // Some historic offsets contain seconds, which RFC 3339 cannot express.
  return /^[-+]\d{2}:\d{2}$/.test(zoned.offset)
    ? zoned.toString({ timeZoneName: "never", smallestUnit: "second" })
    : zoned.toInstant().toString();
}
