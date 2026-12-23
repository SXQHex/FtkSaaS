import { expectCompletion } from "./completion.js";
import { openWorkspaceNavigation, restoreAuthState } from "./auth-fixture.js";
import { activate, hasTouchInput } from "./device-input.js";
import { test, expect } from "./test.js";
import type { Page } from "@playwright/test";
import type {
  AutomationDefinition,
  AutomationJobView,
  SegmentDefinition,
} from "@ftksaas/api-contracts";
import { mockStudio, studioIds as I } from "./studio-fixture.js";
import { origin } from "./auth-fixture.js";
import { at, nativePage } from "./pro-completion-fixture.js";
const autoId = "019ab7b0-0000-7000-8000-000000000201",
  segmentId = "019ab7b0-0000-7000-8000-000000000202",
  jobId = "019ab7b0-0000-7000-8000-000000000203",
  createdId = "019ab7b0-0000-7000-8000-000000000204",
  secondSegmentId = "019ab7b0-0000-7000-8000-000000000206";
async function fixture(
  page: Page,
  mode:
    | "normal"
    | "unknown"
    | "stale"
    | "segment"
    | "paged"
    | "older"
    | "starter"
    | "choices" = "normal",
) {
  await mockStudio(page);
  const state = {
    version: 7,
    definition: {
      name: "Örnek takip",
      segment_id: null,
      trigger: { kind: "entitlement_expiring", offset_days: 3 },
      action: { kind: "create_followup", channel: "in_app", template_key: "Üyeyle görüş" },
      execution_center_ids: [I.center],
      enabled: true,
    } as AutomationDefinition,
    jobs: [
      {
        id: jobId,
        version: 12,
        center_id: I.center,
        person_id: I.self,
        state: "failed",
        attempts: 3,
        next_attempt_at: null,
        safe_error_code: "SERVICE_UNAVAILABLE",
        result_reference: null,
        retry_available: true,
      },
    ] as AutomationJobView[],
    writes: [] as Record<string, unknown>[],
    segment: undefined as { name: string; definition: SegmentDefinition } | undefined,
    segmentVersion: 4,
    created: false,
    reads: 0,
    discoveries: [] as Record<string, unknown>[],
    denied: false,
  };
  if (mode === "segment" || mode === "choices")
    state.segment = {
      name: "Hakkı azalanlar",
      definition: {
        all: [
          { field: "active_student", operator: "eq", value: true },
          { field: "remaining_credits", operator: "lte", value: 2 },
        ],
      },
    };
  const source = { scope: "center", key: "work-alert", version: 4, center_id: I.center },
    defaults = {
      trigger: { kind: "pending_request", offset_days: 0 },
      action: { kind: "send_reminder", channel: "in_app", template_key: "actual-alert-template" },
    };
  await page.route("**/functions/v1/backend-v1/*", async (route) => {
    const op = new URL(route.request().url()).pathname.split("/").at(-1),
      r = route.request().postDataJSON();
    const send = (data: unknown) => route.fulfill({ json: { ok: true, data, trace_id: I.role } });
    if (op === "settings_catalog_get_v1")
      return send({
        scope: "center",
        preparation_templates: {
          automations: [
            { source, template: { key: "work-alert", name: "Bekleyen ders uyarısı", defaults } },
          ],
        },
      });
    if (op === "settings_preparation_resolve_v1") {
      expect(r.source).toEqual(source);
      return send({ kind: "automation", source, defaults });
    }
    // XREQ-089: the editor reads the CRM assignee catalog for the followup assignee.
    if (
      op === "management_state_get_v1" &&
      r.operation === "lead_save_v1" &&
      r.selector?.key?.directory === "assignees"
    )
      return send({ items: [], next_cursor: null, as_of: "2026-11-17T12:00:00Z" });
    if (
      op === "management_state_get_v1" &&
      ["automation_save_v1", "segment_save_v1"].includes(r.operation)
    ) {
      expect(r.selector.key.scope).toEqual({ kind: "center", center_id: I.center });
      if (mode === "starter")
        return route.fulfill({
          status: 403,
          json: {
            ok: false,
            error: { code: "PLAN_FEATURE_UNAVAILABLE", retryable: false, trace_id: I.role },
          },
        });
      // XREQ-089: the editor reads the e-mail template catalog; it is not a queue/segment read.
      if (r.selector.key.discovery === "templates")
        return send({
          items: [],
          next_cursor: null,
          as_of: "2026-11-17T12:00:00Z",
          automation_templates: [],
        });
      // XREQ-089 #13: this fixture has no runs; the run list stays empty and unrecorded.
      if (r.selector.key.discovery === "runs")
        return send({ items: [], next_cursor: null, as_of: "2026-11-17T12:00:00Z" });
      if (r.selector.key.discovery) {
        state.discoveries.push(r);
        if (state.denied)
          return route.fulfill({
            status: 403,
            json: { ok: false, error: { code: "FORBIDDEN", retryable: false, trace_id: I.role } },
          });
        if (r.selector.key.discovery === "matches")
          return send({
            items: [
              {
                operation: r.operation,
                entity: { type: "people", id: r.page.cursor ? I.instructor : I.self },
                exists: true,
                state: "active",
                versions: [],
                current: null,
                segment_match: {
                  person_id: r.page.cursor ? I.instructor : I.self,
                  display_name: r.page.cursor ? "İkinci örnek üye" : "Örnek eşleşen üye",
                },
              },
            ],
            segment_summary: { audience_count: 24, matched_count: 3, using_automations: 7 },
            next_cursor: r.page.cursor ? null : "segment-next",
            as_of: "2026-11-17T12:00:00Z",
          });
        if (r.selector.key.discovery === "automations")
          return send({
            items: [
              {
                operation: "automation_save_v1",
                entity: { type: "automations", id: autoId },
                exists: true,
                state: "active",
                versions: [{ entity: { type: "automations", id: autoId }, version: state.version }],
                current: null,
                automation_reference: {
                  id: autoId,
                  version: state.version,
                  name: state.definition.name,
                  enabled: state.definition.enabled,
                },
              },
            ],
            next_cursor: null,
            as_of: "2026-11-17T12:00:00Z",
          });
        const jobs = state.jobs.map((job) => ({
          ...job,
          created_at: "2026-11-16T12:00:00.123456Z",
          automation_id: autoId,
          automation_version: state.version,
          automation_name:
            r.page.cursor === "queue-next" ? "İkinci sayfa işi" : state.definition.name,
          configuration_creator_person_id: I.self,
          initiator_kind: "automation",
        }));
        return send({
          items: jobs
            .filter((job) => r.selector.key.state === "all" || job.state === r.selector.key.state)
            .map((job) => ({
              operation: r.operation,
              exists: true,
              entity: { type: "outbox_jobs", id: job.id },
              state: job.state,
              versions: [{ entity: { type: "outbox_jobs", id: job.id }, version: job.version }],
              current: null,
              automation_job: job,
            })),
          next_cursor:
            mode === "paged" && !r.page.cursor && !r.selector.key.interval ? "queue-next" : null,
          as_of: "2026-11-17T12:00:00Z",
          automation_queue_summary: {
            total: 90,
            pending: 20,
            running: 10,
            retry_wait: 10,
            succeeded: 30,
            failed: 10,
            cancelled: 10,
            notifications_created: 7,
            followups_created: 8,
            email_delivery: "not_supported",
            retry_available: state.jobs.filter((job) => job.retry_available).length,
          },
        });
      }

      expect(r.page.limit).toBe(10);
      const automation = r.operation === "automation_save_v1",
        type = automation ? "automations" : "segments",
        choicePage = mode === "choices" && !automation && !r.selector.key.segment_id,
        second = choicePage && r.page.cursor === "choices-next",
        target = automation
          ? state.created
            ? createdId
            : autoId
          : second
            ? secondSegmentId
            : segmentId;
      if (automation && mode === "stale" && r.selector.key.automation_id && !state.writes.length)
        state.version = 8;
      if (automation) state.reads++;
      const rows =
        !automation && !state.segment
          ? []
          : [
              {
                operation: r.operation,
                exists: true,
                entity: { type, id: target },
                state: "active",
                versions: [
                  {
                    entity: { type, id: target },
                    version: automation ? state.version : second ? 4 : state.segmentVersion,
                  },
                ],
                current: {
                  operation: r.operation,
                  values: automation
                    ? {
                        automation_id: target,
                        scope: r.selector.key.scope,
                        definition: state.definition,
                        recent_jobs: mode === "older" ? [] : state.jobs,
                      }
                    : {
                        segment_id: target,
                        scope: r.selector.key.scope,
                        name: second ? "İkinci sentetik segment" : state.segment!.name,
                        definition: state.segment!.definition,
                      },
                },
              },
            ];
      return send({
        items: rows,
        next_cursor: choicePage && !r.page.cursor ? "choices-next" : null,
        as_of: "2026-11-16T12:00:00Z",
      });
    }
    if (op === "automation_save_v1" || op === "segment_save_v1") {
      state.writes.push(r);
      if (op === "automation_save_v1") {
        if (r.automation_id) expect(r.expected_version).toBe(state.version);
        if (r.retry_job) {
          expect(r.retry_job).toEqual({ id: jobId, version: 12 });
          expect(r.definition).toEqual(state.definition);
          state.jobs = [
            {
              ...state.jobs[0]!,
              version: 13,
              state: "pending",
              attempts: 0,
              retry_available: false,
            },
          ];
        } else {
          state.definition = r.definition;
          state.version++;
          if (!r.automation_id) state.created = true;
        }
      } else {
        if (r.segment_id) {
          expect(r.expected_version).toBe(state.segmentVersion);
          state.segmentVersion++;
        }
        state.segment = { name: r.name, definition: r.definition };
      }
      if (mode === "unknown") return route.abort("failed");
      return send({
        operation_id: I.role,
        primary_id: op === "segment_save_v1" ? segmentId : state.created ? createdId : autoId,
        version: op === "segment_save_v1" ? state.segmentVersion : state.version,
        replayed: false,
        related: [],
      });
    }
    if (
      op === "operation_status_get_v1" &&
      ["automation_save_v1", "segment_save_v1"].includes(r.operation)
    )
      return send({
        operation: r.operation,
        key: r.key,
        status: "succeeded",
        result_available: true,
        result_reference: {
          type: r.operation === "segment_save_v1" ? "segments" : "automations",
          id: r.operation === "segment_save_v1" ? segmentId : state.created ? createdId : autoId,
        },
      });
    return route.fallback();
  });
  await restoreAuthState(page);
  await page.goto(`${origin}/account`);
  await expect(page).toHaveURL(`${origin}/account`);
  await expect(page.getByRole("heading", { name: "Hesabım", exact: true })).toBeVisible();
  await page.goto(`${origin}/o/${I.org}/c/${I.center}/automation`);
  await expect(page.getByRole("heading", { name: "Otomasyon", exact: true })).toBeVisible();
  if (mode !== "starter")
    await expect(
      page.getByRole("grid", { name: "Otomasyonlar", exact: true }).getByText("Örnek takip", {
        exact: true,
      }),
    ).toBeVisible();
  return state;
}
// Tab triggers carry a count pill ("Son işler 1"); the pill value depends on the fixture.
const tabNamed = (page: Page, name: string) =>
  page.getByRole("tab", { name: new RegExp(`^${name}( \\d+)?$`) });
const review = "Tanımı ve etkilerini inceledim, kaydetmeyi onaylıyorum.";
// XREQ-089: the page also reads the scope job summary (discovery:jobs) for the retry banner and
// pill; segment insight assertions count only segment discoveries.
const segmentDiscoveries = (state: { discoveries: Record<string, unknown>[] }) =>
  state.discoveries.filter((read) => read.operation === "segment_save_v1");
test("Starter keeps automation and segment creation disabled after native plan denial", async ({
  page,
}) => {
  const state = await fixture(page, "starter");
  await expect(page.getByRole("button", { name: "Otomasyon ekle", exact: true })).toBeDisabled();
  await activate(tabNamed(page, "Segmentler"));
  await expect(page.getByRole("button", { name: "Segment ekle", exact: true })).toBeDisabled();
  expect(state.writes).toHaveLength(0);
});
test("automation native directory omits unsupported worker actions and reads the scope queue by default", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 950 });
  const state = await fixture(page);
  await expect(page.getByRole("button", { name: "Elle çalıştır", exact: true })).toHaveCount(0);
  await activate(tabNamed(page, "Son işler"));
  await expect(page.getByRole("grid", { name: "Son işler", exact: true })).toContainText(
    "Başarısız",
  );
  expect(state.discoveries.at(-1)).toMatchObject({
    selector: {
      key: { scope: { kind: "center", center_id: I.center }, discovery: "jobs", state: "all" },
    },
  });
  expect((state.discoveries.at(-1)!.selector as { key: object }).key).not.toHaveProperty(
    "automation_id",
  );
  const grid = page.getByRole("grid", { name: "Son işler", exact: true });
  await expect(page.getByRole("tabpanel", { name: /^Son işler/ }).getByRole("grid")).toHaveCount(1);
  await expect(grid.getByRole("columnheader")).toHaveCount(8);
  await expect(grid.getByRole("gridcell", { name: "–", exact: true })).toHaveCount(2);
  await expect(page.getByRole("navigation", { name: "Son işler" })).toHaveCount(0);
  expect(state.writes).toHaveLength(0);
});
test("automation creates a low-credit segment after explicit save without invented match totals", async ({
  page,
}) => {
  const state = await fixture(page);
  await activate(tabNamed(page, "Segmentler"));
  await activate(page.getByRole("button", { name: "Segment ekle", exact: true }));
  const d = page.getByRole("dialog");
  const save = d.getByRole("button", { name: "Kaydet", exact: true });
  await expect(d.getByLabel("Segment adı", { exact: true })).toBeFocused();
  await expect(d.getByText("Segment adı gerekli.", { exact: true })).toBeVisible();
  await expect(save).toBeDisabled();
  await d.getByLabel("Segment adı", { exact: true }).fill("Az hak");
  await expect(d.getByText("En az bir koşul ekle.", { exact: false })).toBeVisible();
  await expect(save).toBeDisabled();
  await d.getByLabel("Koşul ekle", { exact: true }).selectOption("remaining");
  await d.getByLabel("Kalan hak", { exact: true }).fill("2");
  await expect(d.getByRole("checkbox", { name: review, exact: true })).toHaveCount(0);
  expect(state.writes).toHaveLength(0);
  await activate(d.getByRole("button", { name: "Kaydet", exact: true }));
  await expectCompletion(page, "Segment kaydedildi");
  expect(state.segment!.definition).toEqual({
    all: [
      { field: "active_student", operator: "eq", value: true },
      { field: "remaining_credits", operator: "lte", value: 2 },
    ],
  });
  await expect(d).toHaveCount(0);
  await expect(page.getByRole("grid", { name: "Segmentler", exact: true })).toContainText("Az hak");
  const segments = page.getByRole("tabpanel", { name: /^Segmentler/ });
  await expect(segments.getByRole("button", { name: /^(Önceki|Sonraki)$/ })).toHaveCount(0);
});
test("automation saves a native member followup with the selected weekly segment and leaves it disabled", async ({
  page,
}) => {
  const state = await fixture(page, "segment");
  await activate(page.getByRole("button", { name: "Otomasyon ekle", exact: true }));
  const d = page.getByRole("dialog");
  await d.getByLabel("Otomasyon adı", { exact: true }).fill("Yeni takip");
  await d.getByLabel("Segment", { exact: true }).selectOption(segmentId);
  await d.getByLabel("Ne zaman", { exact: true }).selectOption("weekly");
  await expect(d.getByLabel("Gün eşiği", { exact: true })).toHaveCount(0);
  await d.getByLabel("Ne yapar", { exact: true }).selectOption("followup");
  await d.getByLabel("Görev metni", { exact: true }).fill("Üyeyle görüş");
  await expect(d.getByRole("checkbox", { name: review, exact: true })).toHaveCount(0);
  expect(state.writes).toHaveLength(0);
  await activate(d.getByRole("button", { name: "Kaydet", exact: true }));
  await expectCompletion(page, "Otomasyon kaydedildi, kapalı");
  expect(state.definition).toMatchObject({
    name: "Yeni takip",
    enabled: false,
    segment_id: segmentId,
    trigger: { kind: "weekly" },
    action: { kind: "create_followup", channel: "in_app", template_key: "Üyeyle görüş" },
  });
  expect(state.writes[0]).not.toHaveProperty("expected_version");
  await expect(d).toHaveCount(0);
});

test("automation segment chooser reads a valid continuation again after a segment edit", async ({
  page,
}) => {
  const state = await fixture(page, "choices");
  const dialog = page.getByRole("dialog");
  const create = page.getByRole("button", { name: "Otomasyon ekle", exact: true });
  const close = dialog.getByRole("button", { name: "Vazgeç", exact: true });
  const more = dialog.getByRole("button", { name: "Daha fazla segment göster", exact: true });
  const segment = dialog.getByLabel("Segment", { exact: true });
  const second = segment.locator(`option[value="${secondSegmentId}"]`);

  await activate(create);
  await expect(segment).toContainText("Hakkı azalanlar");
  await activate(more);
  await expect(second).toHaveText("İkinci sentetik segment");
  const readsBeforeClose = state.reads;
  await activate(close);
  await expect(dialog).toHaveCount(0);
  expect(state.reads).toBe(readsBeforeClose);

  await activate(tabNamed(page, "Segmentler"));
  const grid = page.getByRole("grid", { name: "Segmentler", exact: true });
  const pagination = page.getByRole("navigation", { name: "Segmentler", exact: true });
  const previous = pagination.getByRole("button", { name: "Önceki", exact: true });
  const next = pagination.getByRole("button", { name: "Sonraki", exact: true });
  await expect(previous).toBeDisabled();
  await activate(next);
  await expect(grid).toContainText("İkinci sentetik segment");
  await expect(next).toBeDisabled();
  await activate(previous);
  await expect(grid).toContainText("Hakkı azalanlar");
  await activate(next);
  await expect(grid).toContainText("İkinci sentetik segment");
  await activate(previous);
  await activate(
    page
      .getByRole("row")
      .filter({ hasText: "Hakkı azalanlar" })
      .getByRole("button", { name: "Düzenle", exact: true }),
  );
  await dialog.getByLabel("Segment adı", { exact: true }).fill("Güncel sentetik segment");
  await expect(dialog.getByRole("checkbox", { name: review, exact: true })).toHaveCount(0);
  await activate(dialog.getByRole("button", { name: "Kaydet", exact: true }));
  await expectCompletion(page, "Segment kaydedildi");
  await expect(dialog).toHaveCount(0);
  await activate(tabNamed(page, "Otomasyonlar"));

  await activate(create);
  await expect(segment).toContainText("Güncel sentetik segment");
  if (await more.isVisible()) await activate(more);
  await expect(second).toHaveText("İkinci sentetik segment");
  await expect(more).toHaveCount(0);
  expect(state.writes).toHaveLength(1);
});
test("automation instant disable preserves definition and uses the actual version", async ({
  page,
}) => {
  const state = await fixture(page, "segment");
  const original = structuredClone(state.definition);
  await activate(tabNamed(page, "Segmentler"));
  const openUsage = page.getByRole("button", { name: "Kullanan otomasyonlar", exact: true });
  const usage = page.getByRole("dialog");
  await activate(openUsage);
  await expect(usage.getByText("Açık", { exact: true })).toBeVisible();
  await activate(usage.getByRole("button", { name: "Vazgeç", exact: true }));
  expect(segmentDiscoveries(state)).toHaveLength(1);
  await activate(tabNamed(page, "Otomasyonlar"));
  await activate(
    page.getByRole("switch", { name: "Örnek takip otomasyonunu aç veya kapat", exact: true }),
    "Space",
  );
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.getByText("Örnek takip kapatıldı", { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]).toMatchObject({
    expected_version: 7,
    definition: { ...original, enabled: false },
  });
  expect(segmentDiscoveries(state)).toHaveLength(1);
  await activate(tabNamed(page, "Segmentler"));
  await activate(openUsage);
  await expect(usage.getByText("Kapalı", { exact: true })).toBeVisible();
  expect(segmentDiscoveries(state)).toHaveLength(2);
});
test("automation unknown write recovers via the exact receipt without another effect", async ({
  page,
}) => {
  const state = await fixture(page, "unknown");
  await activate(tabNamed(page, "Otomasyonlar"));
  const toggle = page.getByRole("switch", {
    name: "Örnek takip otomasyonunu aç veya kapat",
    exact: true,
  });
  await expect(toggle).toBeEnabled();
  await toggle.focus();
  await expect(toggle).toBeFocused();
  await activate(toggle.locator('xpath=ancestor::label[@data-slot="switch"][1]'));
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await activate(page.getByRole("button", { name: "İşlem sonucunu kontrol et", exact: true }));
  await expect(page.getByText("Örnek takip kapatıldı", { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(1);
});
test("automation stale preflight rejects the instant toggle without writing", async ({ page }) => {
  const state = await fixture(page, "stale");
  await activate(tabNamed(page, "Otomasyonlar"));
  const toggle = page.getByRole("switch", {
    name: "Örnek takip otomasyonunu aç veya kapat",
    exact: true,
  });
  await expect(toggle).toBeEnabled();
  if (hasTouchInput(page)) {
    await toggle.focus();
  } else {
    // React Aria's grid owns keyboard focus; enter its last cell from the row.
    const row = page
      .getByRole("grid", { name: "Otomasyonlar", exact: true })
      .getByRole("row")
      .filter({ has: toggle });
    await row.focus();
    await expect(row).toBeFocused();
    await page.keyboard.press("ArrowLeft");
  }
  await expect(toggle).toBeFocused();
  if (hasTouchInput(page)) await activate(toggle);
  else await page.keyboard.press("Space");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect.poll(() => state.version).toBe(8);
  await expect(page.getByText(/^Önizleme veya kaynak değişti\./)).toBeVisible();
  expect(state.writes).toHaveLength(0);
});
test("automation retry advances only the failed job and keeps the automation version", async ({
  page,
}) => {
  const state = await fixture(page);
  await activate(tabNamed(page, "Son işler"));
  const openDetail = page.getByRole("button", { name: /^Ayrıntı, Örnek takip/ });
  const detail = page.getByRole("dialog", { name: "İş ayrıntısı" });
  await activate(openDetail);
  await expect(detail).toContainText("İşlem sırasında hizmet geçici olarak kullanılamadı.");
  await expect(detail.getByText("SERVICE_UNAVAILABLE", { exact: true })).toHaveCount(0);
  await activate(
    detail.getByRole("button", { name: "Başarısız satırı yeniden dene", exact: true }),
  );
  const d = page.getByRole("alertdialog");
  await activate(d.getByRole("checkbox"), "Space");
  await activate(d.getByRole("button", { name: "Yeniden dene", exact: true }));
  await expectCompletion(page, "Yeniden deneme sıraya alındı");
  expect(state.version).toBe(7);
  expect(state.jobs[0]).toMatchObject({ version: 13, state: "pending" });
  expect(state.writes[0]).toMatchObject({
    expected_version: 7,
    retry_job: { id: jobId, version: 12 },
  });
  await activate(d.getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(detail).toContainText("Bekliyor");
  await expect(detail.getByText("Takip oluşturuldu", { exact: true })).toHaveCount(0);
  await expect(detail.getByRole("button", { name: "Başarısız satırı yeniden dene" })).toHaveCount(
    0,
  );
  await activate(detail.getByRole("button", { name: "Kapat", exact: true }));
  const grid = page.getByRole("grid", { name: "Son işler", exact: true });
  await expect(grid).toContainText("Bekliyor");
  const resultId = "019ab7b0-0000-7000-8000-000000000205";
  state.jobs[0] = {
    ...state.jobs[0]!,
    version: 14,
    state: "succeeded",
    attempts: 1,
    safe_error_code: null,
    result_reference: { type: "crm_activities", id: resultId },
  };
  // Reloading the screen re-reads the existing job. Opening its details never writes.
  for (let read = 0; read < 2; read++) {
    await page.reload();
    await activate(tabNamed(page, "Son işler"));
    await activate(openDetail);
    await expect(detail.getByText(resultId, { exact: true })).toHaveCount(0);
    await expect(detail.getByRole("listitem")).toContainText("Başarılı: Takip oluşturuldu");
    await expect(detail.getByRole("button", { name: /yeniden dene/i })).toHaveCount(0);
    await activate(detail.getByRole("button", { name: "Kapat", exact: true }));
  }
  expect(state.jobs[0]!.id).toBe(jobId);
  expect(state.writes).toHaveLength(1);

  const reportEndpoint = "**/functions/v1/backend-v1/report_get_v1";
  await page.route(reportEndpoint, (route) => {
    const { report, filters } = route.request().postDataJSON();
    return route.fulfill({
      json: {
        ok: true,
        data: { report_kind: report, filters, rows: nativePage([]), totals: [], as_of: at },
        trace_id: I.role,
      },
    });
  });
  const navigation = await openWorkspaceNavigation(page);
  const reportsLink = navigation.getByRole("link", { name: "Raporlar", exact: true });
  const reportsPath = `/o/${I.org}/c/${I.center}/reports`;
  await expect(reportsLink).toHaveAttribute("href", reportsPath);
  const reportRequest = page.waitForRequest(reportEndpoint);
  await activate(reportsLink, "Enter");
  await expect(page).toHaveURL(`${origin}/reports`);
  await expect(page.getByRole("tab", { name: "Özet", exact: true })).toBeVisible();
  expect((await reportRequest).postDataJSON()).toMatchObject({
    org_id: I.org,
    center_id: I.center,
    filters: { center_ids: [I.center] },
  });
});
test("automation notification preparation uses the actual template and explicit self recipient", async ({
  page,
}) => {
  const state = await fixture(page);
  await activate(page.getByRole("button", { name: "Otomasyon ekle", exact: true }));
  const d = page.getByRole("dialog");
  await d.getByLabel("Otomasyon adı", { exact: true }).fill("İş uyarısı");
  await expect(d.getByLabel("Hazırlık şablonu", { exact: true })).toHaveCount(0);
  await d.getByLabel("Ne yapar", { exact: true }).selectOption("inbox");
  await d.getByLabel("Hazırlık şablonu", { exact: true }).selectOption("center:work-alert");
  await expect(d.getByLabel("Segment", { exact: true })).toHaveValue("__none__");
  await expect(d.getByLabel("Gün eşiği", { exact: true })).toBeDisabled();
  await activate(d.getByRole("checkbox", { name: "Bana uyarı gönder", exact: true }), "Space");
  await activate(d.getByRole("checkbox", { name: review, exact: true }), "Space");
  await activate(d.getByRole("button", { name: "Kaydet", exact: true }));
  await expectCompletion(page, "Otomasyon kaydedildi, kapalı");
  expect(state.definition).toMatchObject({
    segment_id: null,
    enabled: false,
    trigger: { kind: "pending_request", recipient_person_ids: [I.self] },
    action: { kind: "send_reminder", channel: "in_app", template_key: "actual-alert-template" },
  });
});

test("automation segment insights read saved matches and usage on demand with authoritative totals and cursors", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 950 });
  const state = await fixture(page, "segment");
  expect(segmentDiscoveries(state)).toHaveLength(0);
  await activate(tabNamed(page, "Segmentler"));
  await activate(page.getByRole("button", { name: "Eşleşmeleri göster", exact: true }));
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Örnek eşleşen üye");
  await expect(dialog).toContainText("Hedef kitle");
  await expect(dialog.getByText("24", { exact: true })).toBeVisible();
  await expect(dialog.getByText("3", { exact: true })).toBeVisible();
  expect(segmentDiscoveries(state)[0]).toMatchObject({
    selector: {
      operation: "segment_save_v1",
      key: { segment_id: segmentId, discovery: "matches", execution_center_id: I.center },
    },
    page: { limit: 20, sort: "created_at_asc" },
  });
  await activate(dialog.getByRole("button", { name: "Sonraki", exact: true }));
  await expect(dialog).toContainText("İkinci örnek üye");
  expect(segmentDiscoveries(state).at(-1)).toMatchObject({ page: { cursor: "segment-next" } });
  await activate(dialog.getByRole("button", { name: "Vazgeç", exact: true }));
  await activate(page.getByRole("button", { name: "Kullanan otomasyonlar", exact: true }));
  await expect(dialog).toContainText("Örnek takip");
  expect(segmentDiscoveries(state).at(-1)).toMatchObject({
    selector: { key: { discovery: "automations", segment_id: segmentId } },
  });
  expect(state.writes).toHaveLength(0);
});
test("automation history follows the native job cursor and can return to its first page", async ({
  page,
}) => {
  const state = await fixture(page, "paged");
  await activate(tabNamed(page, "Son işler"));
  const pagination = page.getByRole("navigation", { name: "Son işler", exact: true });
  const next = pagination.getByRole("button", { name: "Sonraki", exact: true });
  const previous = pagination.getByRole("button", { name: "Önceki", exact: true });
  const grid = page.getByRole("grid", { name: "Son işler", exact: true });
  await expect(previous).toBeDisabled();
  await expect(grid).toContainText("Örnek takip");
  const firstRead = state.discoveries.find((read) => !("cursor" in (read.page as object)))!;
  expect(firstRead).toMatchObject({
    page: { limit: 10, sort: "created_at_desc" },
    selector: { key: { discovery: "jobs", state: "all" } },
  });
  expect(firstRead.page).not.toHaveProperty("cursor");
  await activate(next);
  await expect.poll(() => state.discoveries.at(-1)?.page).toMatchObject({ cursor: "queue-next" });
  await expect(grid).toContainText("İkinci sayfa işi");
  await expect(next).toBeDisabled();
  await activate(previous);
  await expect(next).toBeEnabled();
  await expect(grid).toContainText("Örnek takip");
  await expect(grid).toContainText("Başarısız");
  expect(state.writes).toHaveLength(0);
});
test("automation job detail distinguishes provider acceptance from failed or pending delivery", async ({
  page,
}) => {
  const state = await fixture(page);
  const emailJob = {
    id: "019ab7b0-0000-7000-8000-000000000207",
    state: "succeeded" as const,
    progress_count: 1,
    total_count: 1,
    result_reference: null,
    safe_error_code: null,
  };
  for (const [delivery, expected] of [
    ["bounced", "teslim edilemedi"],
    ["complained", "teslim edilemedi"],
    ["failed", "teslim edilemedi"],
    ["delayed", "teslim bekleniyor"],
    ["delivered", "teslim edildi"],
  ] as const) {
    state.jobs[0] = {
      ...state.jobs[0]!,
      state: "succeeded",
      retry_available: false,
      safe_error_code: null,
      email_job: {
        ...emailJob,
        safe_error_code: delivery === "failed" ? "UNRECOGNIZED_PROVIDER_REASON" : null,
        email_delivery: { state: delivery, occurred_at: at },
      },
    };
    await page.reload();
    await activate(tabNamed(page, "Son işler"));
    await activate(page.getByRole("button", { name: /^Ayrıntı, Örnek takip/ }));
    const detail = page.getByRole("dialog", { name: "İş ayrıntısı" });
    await expect(
      detail.getByText(`E-posta kabul edildi, ${expected}`, { exact: true }),
    ).toBeVisible();
    if (delivery === "failed") {
      await expect(detail).toContainText("Bu iş için ayrıntılı bir neden gösterilemiyor.");
      await expect(detail.getByText("UNRECOGNIZED_PROVIDER_REASON")).toHaveCount(0);
    }
  }
  state.jobs[0] = {
    ...state.jobs[0]!,
    safe_error_code: null,
    email_job: { ...emailJob, state: "failed", safe_error_code: "EMAIL_REJECTED" },
  };
  await page.reload();
  await activate(tabNamed(page, "Son işler"));
  await activate(page.getByRole("button", { name: /^Ayrıntı, Örnek takip/ }));
  const detail = page.getByRole("dialog", { name: "İş ayrıntısı" });
  await expect(detail).toContainText("E-posta kabul edilmedi");
  await expect(detail).toContainText("E-posta sağlayıcısı gönderimi reddetti.");
  await expect(detail.getByText("EMAIL_REJECTED", { exact: true })).toHaveCount(0);
  expect(state.writes).toHaveLength(0);
});
test("automation denied insight hides cached members and retries only the read", async ({
  page,
}) => {
  const state = await fixture(page, "segment");
  await activate(tabNamed(page, "Segmentler"));
  await activate(page.getByRole("button", { name: "Eşleşmeleri göster", exact: true }));
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Örnek eşleşen üye");
  state.denied = true;
  await activate(dialog.getByRole("button", { name: "Sonraki", exact: true }));
  await expect(dialog.getByRole("alert")).toContainText("Otomasyon kaynağı okunamadı.");
  await expect(dialog.getByText("Örnek eşleşen üye", { exact: true })).toHaveCount(0);
  state.denied = false;
  await activate(dialog.getByRole("button", { name: "Yeniden dene", exact: true }));
  await expect(dialog).toContainText("Örnek eşleşen üye");
  expect(state.writes).toHaveLength(0);
});

test("automation retries an older discovered job outside recent twenty with exact microsecond reads", async ({
  page,
}) => {
  const state = await fixture(page, "older");
  await activate(tabNamed(page, "Son işler"));
  await activate(page.getByRole("button", { name: /^Ayrıntı, Örnek takip/ }));
  const detail = page.getByRole("dialog", { name: "İş ayrıntısı" });
  await activate(
    detail.getByRole("button", { name: "Başarısız satırı yeniden dene", exact: true }),
  );
  const dialog = page.getByRole("alertdialog");
  await activate(dialog.getByRole("checkbox"), "Space");
  await activate(dialog.getByRole("button", { name: "Yeniden dene", exact: true }));
  await expectCompletion(page, "Yeniden deneme sıraya alındı");
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]).toMatchObject({
    expected_version: 7,
    retry_job: { id: jobId, version: 12 },
  });
  const reads = state.discoveries.filter(
    (r) => (r.selector as { key: { interval?: unknown } }).key.interval,
  );
  expect(reads).toHaveLength(2);
  for (const read of reads)
    expect(read).toMatchObject({
      selector: {
        operation: "automation_save_v1",
        key: {
          automation_id: autoId,
          state: "all",
          interval: {
            starts_at: "2026-11-16T12:00:00.123456Z",
            ends_at: "2026-11-16T12:00:00.123457Z",
          },
        },
      },
    });
});
