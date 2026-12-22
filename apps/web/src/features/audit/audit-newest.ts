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
/**
 * En yeni sayfayı okur. Kalan eski aralık `rest` ile döner; imleç yerine aralık kullanıldığı için
 * iki okuma arasında eklenen kayıt devam sayfasını bozmaz. `rest` yoksa küme eksiksizdir.
 */
export async function readNewest<Page extends SourcePage<{ created_at: string }>>(
  read: (range: AuditRange | undefined, cursor?: string) => Promise<Page>,
  range?: AuditRange,
): Promise<{ first: Page; items: Page["items"]; rest?: AuditRange }> {
  const { Instant } = await getTemporal();
  const time = (value: string) => Instant.from(value).epochMilliseconds;
  const first = await read(range);
  const items: Page["items"] = [...first.items];
  let cursor = first.next_cursor;
  for (;;) {
    const last = items.at(-1);
    if (!cursor || !last) return { first, items };
    // Sınırdaki ana ait satırlar bölünmez, tümü sonraki aralıkta okunur.
    const boundary = time(last.created_at);
    const complete = items.filter((row) => time(row.created_at) > boundary);
    if (complete.length)
      return {
        first,
        items: complete,
        rest: {
          starts_at: range?.starts_at ?? Instant.fromEpochMilliseconds(0).toString(),
          ends_at: Instant.fromEpochMilliseconds(boundary + 1).toString(),
        },
      };
    // Bütün sayfa aynı ana yığılmışsa aralık ilerletemez; kaynağın imleci izlenir.
    const next: Page = await read(range, cursor);
    if (next.next_cursor === cursor) throw Error("AUDIT_SOURCE_INVALID");
    items.push(...next.items);
    cursor = next.next_cursor;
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
