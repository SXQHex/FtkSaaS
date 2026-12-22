import { describe, expect, test, vi } from "vitest";
import { mergeNewest, readNewest, type AuditRange } from "./audit-newest";

const start = Date.parse("2026-11-01T00:00:00Z");
const as_of = "2026-11-30T00:00:00Z";
const rows = Array.from({ length: 50 }, (_, index) => ({
  id: index,
  created_at: new Date(start + index * 13 * 3_600_000).toISOString(),
}));
function source(all = rows, limit = 10) {
  return vi.fn((range?: AuditRange, cursor?: string) => {
    const from = range?.starts_at ? Date.parse(range.starts_at) : -Infinity;
    const to = range ? Date.parse(range.ends_at) : Infinity;
    const matched = all
      .filter(({ created_at }) => {
        const at = Date.parse(created_at);
        return at >= from && at < to;
      })
      .toReversed();
    const offset = Number(cursor ?? 0);
    return Promise.resolve({
      items: matched.slice(offset, offset + limit),
      as_of,
      next_cursor: offset + limit < matched.length ? String(offset + limit) : null,
    });
  });
}

describe("readNewest", () => {
  test("tek sayfaya sığan kümeyi yeniden eskiye, eksiksiz döndürür", async () => {
    const read = source(rows.slice(0, 8));
    const result = await readNewest(read);
    expect(read).toHaveBeenCalledTimes(1);
    expect(result.items.map(({ id }) => id)).toEqual([7, 6, 5, 4, 3, 2, 1, 0]);
    expect(result.rest).toBeUndefined();
  });
  test("uzun kümede en yeniden başlar ve kalan aralıkla her kaydı bir kez okur", async () => {
    const seen: number[] = [];
    let range: AuditRange | undefined;
    do {
      const result = await readNewest(source(), range);
      seen.push(...result.items.map(({ id }) => id));
      range = result.rest;
    } while (range);
    expect(seen).toEqual(rows.map(({ id }) => id).reverse());
  });
  test("aynı ana yığılan kayıtlarda kaynağın sayfalarını izler", async () => {
    const same = Array.from({ length: 25 }, (_, id) => ({ id, created_at: rows[0]!.created_at }));
    const seen: number[] = [];
    let range: AuditRange | undefined;
    do {
      const result = await readNewest(source(same), range);
      seen.push(...result.items.map(({ id }) => id));
      range = result.rest;
    } while (range);
    expect(seen.toSorted((a, b) => a - b)).toEqual(same.map(({ id }) => id));
  });
});

test("mergeNewest geride kalan kaynağın satırlarını sıra kesinleşene kadar bekletir", () => {
  const at = (day: number) => ({ created_at: `2026-11-${String(day).padStart(2, "0")}T00:00:00Z` });
  const merged = mergeNewest(
    { items: [at(20), at(15)], more: true },
    { items: [at(18), at(10)], more: true },
  );
  expect(merged).toEqual({ items: [at(20), at(18), at(15)], fetchLeft: true, fetchRight: false });
  expect(
    mergeNewest({ items: [at(20), at(15)], more: false }, { items: [at(18)], more: false }).items,
  ).toHaveLength(3);
});
