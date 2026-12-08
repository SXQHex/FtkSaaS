import { describe, expect, it } from "vitest";
import type { AutomationDefinition, AutomationJobView } from "@ftksaas/api-contracts";
import type { AutomationRecord, SegmentRecord } from "./automation";
import {
  automationActionCell,
  automationDirectorySummary,
  automationJobTone,
  automationLastJobCell,
  automationRowModel,
  automationSegmentCell,
  automationTriggerCell,
  automationUnsupported,
  formatAutomationJobTime,
} from "./automation-presentation";

const id = (n: number) => `019ab7b0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const center = id(3);
const timeZone = "Europe/Istanbul";
const definition = (patch: Partial<AutomationDefinition> = {}): AutomationDefinition => ({
  name: "Sentetik otomasyon",
  segment_id: id(20),
  trigger: { kind: "entitlement_expiring", offset_days: 7 },
  action: { kind: "send_reminder", channel: "in_app", template_key: "synthetic-key" },
  execution_center_ids: [center],
  enabled: true,
  ...patch,
});
const job = (n: number, patch: Partial<AutomationJobView> = {}): AutomationJobView => ({
  id: id(100 + n),
  version: 1,
  center_id: center,
  person_id: id(200 + n),
  state: "succeeded",
  attempts: 1,
  next_attempt_at: null,
  safe_error_code: null,
  result_reference: { type: "notifications", id: id(300 + n) },
  retry_available: false,
  ...patch,
});
const record = (
  n: number,
  patch: Partial<AutomationDefinition> = {},
  jobs: AutomationJobView[] = [],
): AutomationRecord => ({
  id: id(n),
  version: 1,
  state: "active",
  definition: definition(patch),
  jobs,
});
const segment = (n: number, name: string): SegmentRecord => ({
  id: id(n),
  version: 1,
  state: "active",
  name,
  definition: { all: [{ field: "remaining_credits", operator: "lte", value: 2 }] },
});

describe("automation row presentation", () => {
  it("formats native instants as day, short month and 24h time in the center zone", () => {
    expect(formatAutomationJobTime("2026-11-04T05:02:00.200000Z", timeZone)).toBe("4 Kas 08:02");
    expect(formatAutomationJobTime("2026-11-04T05:00:00Z", timeZone)).toBe("4 Kas 08:00");
    expect(formatAutomationJobTime("2026-11-01T06:15:00Z", timeZone)).toBe("1 Kas 09:15");
    expect(formatAutomationJobTime("2026-11-03T21:30:00Z", "UTC")).toBe("3 Kas 21:30");
  });
  it("maps every native job state to a tone without inventing a partial state", () => {
    expect(automationJobTone).toEqual({
      succeeded: "ok",
      failed: "bad",
      pending: "soft",
      retry_wait: "soft",
      running: "neutral",
      cancelled: "neutral",
    });
  });
  it("names segments only from the read page and keeps a safe placeholder otherwise", () => {
    const page = { items: [segment(20, "Hakkı azalanlar")], next_cursor: null };
    expect(automationSegmentCell(null, page, "success")).toEqual({ kind: "none" });
    expect(automationSegmentCell(id(20), page, "success")).toEqual({
      kind: "named",
      name: "Hakkı azalanlar",
    });
    expect(automationSegmentCell(id(21), page, "success")).toEqual({ kind: "unresolved" });
    expect(automationSegmentCell(id(20), undefined, "pending")).toEqual({ kind: "loading" });
    expect(automationSegmentCell(id(20), page, "error")).toEqual({ kind: "unresolved" });
    expect(automationSegmentCell(id(20), undefined, "idle")).toEqual({ kind: "unresolved" });
  });
  it("drops offset days for work alert triggers whose timing is center managed", () => {
    expect(automationTriggerCell(record(1))).toEqual({
      kind: "entitlement_expiring",
      offsetDays: 7,
    });
    expect(
      automationTriggerCell(
        record(1, {
          segment_id: null,
          trigger: { kind: "pending_request", offset_days: 0, recipient_person_ids: [id(9)] },
        }),
      ),
    ).toEqual({ kind: "pending_request", offsetDays: null });
  });
  it("shows the followup text but never exposes a reminder source key as a title", () => {
    expect(
      automationActionCell(
        record(1, {
          action: {
            kind: "create_followup",
            channel: "in_app",
            template_key: "Paket yenilemesi için ara",
          },
        }),
      ),
    ).toEqual({ kind: "followup", text: "Paket yenilemesi için ara" });
    expect(automationActionCell(record(1))).toEqual({ kind: "inbox" });
    expect(
      automationActionCell(
        record(1, { action: { kind: "send_reminder", channel: "email", template_key: "x" } }),
      ),
    ).toEqual({ kind: "email" });
  });
  it("separates an unprojected job list, an empty one and the newest native job", () => {
    expect(automationLastJobCell({ ...record(1), jobs: undefined }, timeZone)).toEqual({
      kind: "unknown",
    });
    expect(automationLastJobCell(record(1, {}, []), timeZone)).toEqual({ kind: "never" });
    expect(
      automationLastJobCell(
        record(1, {}, [job(1, { state: "failed", retry_available: true }), job(2)]),
        timeZone,
      ),
    ).toEqual({ kind: "job", state: "failed", tone: "bad", at: null, retryAvailable: true });
    expect(
      automationLastJobCell(
        record(1, {}, [job(1, { created_at: "2026-11-04T05:00:00.300000Z" })]),
        timeZone,
      ),
    ).toEqual({
      kind: "job",
      state: "succeeded",
      tone: "ok",
      at: "4 Kas 08:00",
      retryAvailable: false,
    });
  });
  it("builds a full row from native values", () => {
    const page = { items: [segment(20, "Hakkı azalanlar")], next_cursor: null };
    expect(automationRowModel(record(1, { enabled: false }), page, "success", timeZone)).toEqual({
      id: id(1),
      name: "Sentetik otomasyon",
      segment: { kind: "named", name: "Hakkı azalanlar" },
      trigger: { kind: "entitlement_expiring", offsetDays: 7 },
      action: { kind: "inbox" },
      lastJob: { kind: "never" },
      enabled: false,
    });
  });
});

describe("automation directory summary", () => {
  const segments = {
    items: [1, 2, 3, 4, 5].map((n) => segment(20 + n, `Segment ${n}`)),
    next_cursor: null,
  };
  const items = [
    record(1, {}, [job(1), job(2)]),
    record(2, {}, [job(3)]),
    record(3, { enabled: false }, [job(4, { state: "failed" })]),
    record(4, {}, [job(5, { state: "failed", retry_available: true }), job(6)]),
  ];
  it("counts only from a single complete native page", () => {
    expect(
      automationDirectorySummary({
        page: { items, next_cursor: null },
        pageIndex: 0,
        invalidated: false,
        segmentPage: segments,
        segmentStatus: "success",
      }),
    ).toEqual({
      automations: { exact: true, value: 4 },
      enabledAutomations: { exact: true, value: 3 },
      segments: { exact: true, value: 5 },
      retryableJobs: { exact: true, value: 1 },
      hasMultiplePages: false,
    });
  });
  it("never presents a page total as the scope total", () => {
    const paged = automationDirectorySummary({
      page: { items, next_cursor: "next" },
      pageIndex: 0,
      invalidated: false,
      segmentPage: { ...segments, next_cursor: "more" },
      segmentStatus: "success",
    });
    expect(paged).toEqual({
      automations: { exact: false },
      enabledAutomations: { exact: false },
      segments: { exact: false },
      retryableJobs: { exact: false },
      hasMultiplePages: true,
    });
    expect(
      automationDirectorySummary({
        page: { items, next_cursor: null },
        pageIndex: 1,
        invalidated: false,
        segmentPage: undefined,
        segmentStatus: "idle",
      }).automations,
    ).toEqual({ exact: false });
  });
  it("hides the retryable count when a recent job list may be truncated, missing or stale", () => {
    const full = record(
      5,
      {},
      Array.from({ length: 20 }, (_, n) => job(10 + n)),
    );
    const base = {
      pageIndex: 0,
      invalidated: false,
      segmentPage: undefined,
      segmentStatus: "idle" as const,
    };
    expect(
      automationDirectorySummary({ ...base, page: { items: [...items, full] } }).retryableJobs,
    ).toEqual({ exact: false });
    expect(
      automationDirectorySummary({ ...base, page: { items: [{ ...record(6), jobs: undefined }] } })
        .retryableJobs,
    ).toEqual({ exact: false });
    const stale = automationDirectorySummary({ ...base, invalidated: true, page: { items } });
    expect(stale.retryableJobs).toEqual({ exact: false });
    expect(stale.automations).toEqual({ exact: true, value: 4 });
    expect(stale.segments).toEqual({ exact: false });
  });
  it("reports zero retryable jobs exactly so the banner and pill stay hidden", () => {
    expect(
      automationDirectorySummary({
        page: { items: [record(1, {}, [job(1, { state: "failed" })])], next_cursor: null },
        pageIndex: 0,
        invalidated: false,
        segmentPage: undefined,
        segmentStatus: "idle",
      }).retryableJobs,
    ).toEqual({ exact: true, value: 0 });
  });
});

describe("native WF16 limits", () => {
  it("marks every target-only control unsupported without a native path", () => {
    expect(Object.keys(automationUnsupported).sort()).toEqual([
      "delete",
      "emailAction",
      "runNow",
      "taskAssignee",
      "triggerSegmentEntry",
      "triggerWeekly",
    ]);
    for (const feature of Object.values(automationUnsupported)) {
      expect(feature.supported).toBe(false);
      expect(feature.reason).toBe("WF16");
      expect(feature.targetLabel.length).toBeGreaterThan(0);
    }
    expect(automationUnsupported.runNow.targetLabel).toBe("Şimdi çalıştır");
  });
});
