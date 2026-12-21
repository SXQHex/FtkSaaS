import { getTemporal } from "../../lib/temporal";

export interface AuditRange {
  starts_at: string;
  ends_at: string;
}
interface SourcePage<Item> {
  items: Item[];
  as_of: string;
  next_cursor?: string | null;
}
const maxPages = 20;

/**
 * Denetim dizinleri yalnız eskiden yeniye sayfalanır. En yeni kayıtlar için aralık, tek sayfaya sığana
 * kadar sona doğru daraltılır. Kalan eski aralık `rest` ile döner; `rest` yoksa küme eksiksizdir.
 */
export async function readNewest<Page extends SourcePage<{ created_at: string }>>(
  read: (range: AuditRange | undefined, cursor?: string) => Promise<Page>,
  range?: AuditRange,
): Promise<{ first: Page; items: Page["items"]; rest?: AuditRange }> {
  const { Instant } = await getTemporal();
  const time = (value: string) => Instant.from(value).epochMilliseconds;
  let current = range;
  let first: Page | undefined;
  let start = range?.starts_at;
  for (;;) {
    const page = await read(current);
    first ??= page;
    const items: Page["items"] = [...page.items];
    const oldest = current?.starts_at ?? items[0]?.created_at;
    const newest = items.at(-1)?.created_at;
    if (page.next_cursor && oldest && newest) {
      const end = current?.ends_at ?? Instant.from(page.as_of).add({ milliseconds: 1 }).toString();
      start ??= oldest;
      // İlk sayfa en eski kayıtlardır; daha yeniler son kaydından sonradır.
      const middle = Math.max(time(newest), Math.floor((time(oldest) + time(end)) / 2));
      if (middle > time(oldest) && middle < time(end)) {
        current = {
          starts_at: Instant.fromEpochMilliseconds(middle).toString(),
          ends_at: end,
        };
        continue;
      }
      let cursor: string | null | undefined = page.next_cursor;
      for (let count = 1; cursor; count += 1) {
        if (count > maxPages) throw Error("AUDIT_SOURCE_INVALID");
        const next: Page = await read(current, cursor);
        items.push(...next.items);
        cursor = next.next_cursor;
      }
    }
    const windowStart = current?.starts_at;
    const rest =
      start && windowStart && time(windowStart) > time(start)
        ? { starts_at: start, ends_at: windowStart }
        : undefined;
    if (!items.length && rest) {
      current = rest;
      continue;
    }
    return { first, items: items.reverse(), rest };
  }
}

/** İki kaynağı zamana göre birleştirir; daha eski sayfası olan kaynağın gerisindeki satırlar bekletilir. */
export function mergeNewest<
  Left extends { created_at: string },
  Right extends { created_at: string },
>(left: { items: Left[]; more: boolean }, right: { items: Right[]; more: boolean }) {
  const time = (row: { created_at: string }) => Date.parse(row.created_at);
  const reach = (source: { items: { created_at: string }[]; more: boolean }) => {
    const last = source.items.at(-1);
    return source.more ? (last ? time(last) : Infinity) : -Infinity;
  };
  const leftReach = reach(left);
  const rightReach = reach(right);
  const limit = Math.max(leftReach, rightReach);
  return {
    items: [...left.items, ...right.items]
      .filter((row) => time(row) >= limit)
      .sort((a, b) => time(b) - time(a)),
    fetchLeft: left.more && leftReach === limit,
    fetchRight: right.more && rightReach === limit,
  };
}
