import { describe, expect, it } from "vitest";
import type { TrackingDirectoryItem } from "@ftksaas/api-contracts";
import { isImportRestart, isRetryable } from "./audit-directory";
import { deviceName, inRange, placeName, recordResult } from "./audit-log";

describe("audit log", () => {
  it.each([
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
      "Chrome, Windows",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0",
      "Edge, Windows",
    ],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1",
      "Safari, iPhone",
    ],
    [
      "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36",
      "Chrome, Android",
    ],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:145.0) Gecko/20100101 Firefox/145.0",
      "Firefox, macOS",
    ],
    ["Bilinmeyen istemci", "Bilinmeyen istemci"],
  ])("names the browser and system of %s", (userAgent, name) => {
    expect(deviceName(userAgent)).toBe(name);
  });

  it("does not present a missing device or an unfinished result as known", () => {
    expect(deviceName(null)).toBeUndefined();
    expect(recordResult(null)).toBe("recorded");
    expect(recordResult("failed")).toBe("failed");
    expect(recordResult("failed_final")).toBe("failed");
    expect(recordResult("denied")).toBe("denied");
  });

  it("names the approximate place and adds the country when it matters", () => {
    const location = {
      country: "TR",
      city: "İstanbul",
      asn: 9121,
      provider: "Sentetik Sağlayıcı",
      country_changed: false,
    };
    expect(placeName(location)).toBe("İstanbul");
    expect(placeName({ ...location, city: null })).toBe("Türkiye");
    expect(placeName({ ...location, country: "DE", city: "Berlin", country_changed: true })).toBe(
      "Berlin, Almanya",
    );
    expect(placeName({ ...location, country: null, city: null })).toBeUndefined();
    expect(placeName(null)).toBeUndefined();
  });

  it("keeps the source's half-open interval", () => {
    const range = { starts_at: "2026-11-01T00:00:00Z", ends_at: "2026-11-02T00:00:00Z" };
    expect(inRange({ created_at: "2026-11-01T00:00:00Z" }, range)).toBe(true);
    expect(inRange({ created_at: "2026-11-02T00:00:00Z" }, range)).toBe(false);
    expect(inRange({ created_at: "2026-11-02T00:00:00Z" }, undefined)).toBe(true);
  });
});

describe("retryable operations", () => {
  const job: TrackingDirectoryItem = {
    kind: "job",
    id: "019ab7b0-0000-7000-8000-000000000004",
    created_at: "2026-11-15T12:00:00Z",
    operation: "import_rows_process_v1",
    state: "failed",
    expires_at: null,
    progress_count: null,
    total_count: null,
    safe_error_code: "TEMPORARY_FAILURE",
    next_attempt_at: null,
    result_reference: null,
    retry_mode: "none",
  };
  const result = (outcome: "complete" | "partial" | "not_applied") => ({
    outcome,
    total_rows: 7,
    applied_rows: 0,
    replayed_rows: 0,
    skipped_rows: 0,
    failed_rows: 0,
    unprocessed_rows: 7,
  });
  it.each([
    ["hazırlıkta duran dosya", {}, true],
    ["hiç satır aktarmayan iş", { import_result: result("not_applied") }, true],
    [
      "bitmiş ama satır aktarmayan iş",
      { state: "succeeded", import_result: result("not_applied") },
      true,
    ],
    ["kısmen aktarılan dosya", { state: "succeeded", import_result: result("partial") }, true],
    ["tamamlanan dosya", { state: "succeeded", import_result: result("complete") }, false],
    ["süren iş", { state: "running" }, false],
    [
      "sistemin yeniden deneyeceği iş",
      { state: "retry_wait", retry_mode: "automatic" as const },
      false,
    ],
  ])("offers the import again: %s", (_name, change, expected) => {
    expect(isImportRestart({ ...job, ...change })).toBe(expected);
  });
  it("restarts a failed report only when the source allows it", () => {
    const report = { ...job, operation: "report_build_v1" as const };
    expect(isRetryable({ ...report, retry_mode: "report_export" })).toBe(true);
    expect(isRetryable(report)).toBe(false);
  });
});
