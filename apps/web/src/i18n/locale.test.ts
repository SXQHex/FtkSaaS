import { describe, expect, it } from "vitest";
import frontend from "../locales/tr/common.json";
import shared from "@ftksaas/i18n/locales/tr/common.json";
import common from "./common";
import { frontendLocale, mergeLocale } from "./locale";

describe("shared and frontend locale ownership", () => {
  it("unifies resources without duplicating or hiding any key", () => {
    expect(frontendLocale(common, shared)).toEqual(frontend);
    expect(common.audit.actions.series_membership.name).toBe(
      shared.audit.actions.series_membership.name,
    );
    expect(common.audit.actions.series_membership.done).toBe(
      frontend.audit.actions.series_membership.done,
    );
    expect(common.audit.trackingStates.pending).toBe(frontend.audit.trackingStates.pending);
    expect(common.audit.recordStates.pending).toBe(shared.audit.recordStates.pending);
  });

  it("adds frontend-only extraction results without rewriting the shared source", () => {
    const local = { menu: "A", audit: { action: { done: "B" } } };
    const shared = { audit: { action: { name: "C" } } };
    const combined = mergeLocale(local, shared);
    expect(combined).toEqual({ menu: "A", audit: { action: { done: "B", name: "C" } } });
    expect(frontendLocale({ ...combined, newKey: "D" }, shared)).toEqual({ ...local, newKey: "D" });
    expect(shared).toEqual({ audit: { action: { name: "C" } } });
  });

  it("fails closed on duplicate paths, even when the values are equal", () => {
    expect(() => mergeLocale({ a: { b: "x" } }, { a: { b: "x" } })).toThrow(
      "DUPLICATE_LOCALE_KEY: a.b",
    );
    expect(() => mergeLocale({ a: "x" }, { a: { b: "x" } })).toThrow("DUPLICATE_LOCALE_KEY: a");
  });

  it("cannot remove or change shared keys during extraction", () => {
    const shared = { audit: { name: "x" } };
    expect(() => frontendLocale({ audit: {} }, shared)).toThrow(
      "MISSING_SHARED_LOCALE_KEY: audit.name",
    );
    expect(() => frontendLocale({ audit: { name: "y" } }, shared)).toThrow(
      "CHANGED_SHARED_LOCALE_KEY: audit.name",
    );
  });
});
