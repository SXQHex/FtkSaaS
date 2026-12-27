import { z } from "zod";
import { getTemporal } from "./temporal";

const localDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/);

export async function localDateTimeWithOffset(value: string, timeZone: string) {
  const temporal = await getTemporal();
  const local = temporal.PlainDateTime.from(localDateTime.parse(value), {
    overflow: "reject",
  });
  const zoned = local.toZonedDateTime(timeZone, { disambiguation: "reject" });
  // Some historic offsets contain seconds, which RFC 3339 cannot express.
  return /^[-+]\d{2}:\d{2}$/.test(zoned.offset)
    ? zoned.toString({ timeZoneName: "never", smallestUnit: "second" })
    : zoned.toInstant().toString();
}
