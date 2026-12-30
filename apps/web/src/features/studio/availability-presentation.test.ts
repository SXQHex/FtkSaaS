import { expect, test } from "vitest";
import { formatClosurePeriod } from "./availability-presentation";

const show = (value: string) => value;
const period = (starts_at: string, ends_at: string) =>
  formatClosurePeriod({ starts_at, ends_at }, "Europe/Istanbul", show);

test("whole center days end on the last closed day", () => {
  expect(period("2030-05-31T21:00:00Z", "2030-06-02T21:00:00Z")).toBe("1 Haz 2030 – 2 Haz 2030");
  expect(period("2030-05-31T21:00:00Z", "2030-06-01T21:00:00Z")).toBe("1 Haz 2030");
});

test("a partial day keeps its exact instants", () => {
  expect(period("2030-06-01T07:00:00Z", "2030-06-01T21:00:00Z")).toBe(
    "2030-06-01T07:00:00Z – 2030-06-01T21:00:00Z",
  );
});
