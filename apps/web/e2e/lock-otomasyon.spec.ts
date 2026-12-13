import type { Page } from "@playwright/test";
import {
  automationFixtureEmailTemplates,
  automationFixtureIds,
  automationNow,
  automationUrl,
  mockAutomation,
  openAutomation,
} from "./automation-fixture.js";
import { activate } from "./device-input.js";
import { lockShots } from "./lock-shot.js";
import { studioIds } from "./studio-fixture.js";
import { expect } from "./test.js";

type Tab = "Otomasyonlar" | "Segmentler" | "Son işler";

async function openTab(page: Page, tab: Tab) {
  const { state } = await mockAutomation(page, {
    navigate: false,
    listSummary: true,
    recentJobTimes: true,
    emailEffects: true,
  });
  for (const segment of state.segments) {
    const { ending, debt, noLesson, creditLow } = automationFixtureIds.segments;
    if (segment.id === ending) {
      segment.definition.all[1] = { field: "entitlement_days_left", operator: "lte", value: 30 };
    }
    if (segment.id === debt) {
      segment.definition.all.push({ field: "has_open_debt", operator: "eq", value: true });
    }
    if (segment.id === noLesson) {
      segment.definition.all[1] = {
        field: "has_upcoming_reservation",
        operator: "eq",
        value: false,
      };
    }
    if (segment.id === creditLow) {
      segment.definition.all.push({ field: "entitlement_kind", operator: "eq", value: "credits" });
    }
  }
  const emailTemplate = automationFixtureEmailTemplates[0]!.template_key;
  const failedJob = state.jobs.find((job) => job.id === automationFixtureIds.jobs.noLessonFailed)!;
  const deliveredJob = state.jobs.find((job) => job.id === automationFixtureIds.jobs.noLessonDone)!;
  for (const [job, name] of [
    [failedJob, "Kerem Zorlu"],
    [deliveredJob, "Tolga Yıldız"],
  ] as const) {
    state.studio.people.push({
      id: job.person_id,
      display_name: name,
      version: 1,
      relationships: [],
      discipline_relationships: [],
    });
  }
  deliveredJob.result_reference = null;
  deliveredJob.email_job = {
    id: "019ab7c0-0000-7000-8000-000000000600",
    state: "succeeded",
    progress_count: 1,
    total_count: 1,
    result_reference: null,
    safe_error_code: null,
    email_delivery: { state: "delivered", occurred_at: deliveredJob.created_at },
  };
  for (const automation of state.automations) {
    const { definition, id, version } = automation;
    const followup = id === automationFixtureIds.automations.lowFollowup;
    definition.trigger = { kind: followup ? "segment_entry" : "weekly" };
    definition.action = followup
      ? { ...definition.action, assigned_to: studioIds.self }
      : { kind: "send_reminder", channel: "email", template_key: emailTemplate };

    const jobs = state.jobs.filter((job) => job.automation_id === id);
    const failed = jobs.filter((job) => job.state === "failed").length;
    const succeeded = jobs.length - failed;
    const runId = id.replace("7000-8000", "7000-9000");
    const delivered = jobs.filter(
      (job) => job.email_job?.email_delivery?.state === "delivered",
    ).length;
    for (const job of jobs) job.run_id = runId;
    automation.runs = [
      {
        run_id: runId,
        automation_id: id,
        automation_name: definition.name,
        automation_version: version,
        center_id: studioIds.center,
        initiator_kind: "automation",
        initiator_person_id: null,
        initiator_display_name: null,
        created_at: jobs[0]!.created_at,
        state: failed === 0 ? "succeeded" : succeeded === 0 ? "failed" : "partial",
        job_count: jobs.length,
        target_count: jobs.length,
        failed_count: failed,
        succeeded_count: succeeded,
        cancelled_count: 0,
        in_progress_count: 0,
        retry_available_count: jobs.filter((job) => job.retry_available).length,
        email_accepted_count: delivered,
        email_delivered_count: delivered,
      },
    ];
  }

  await state.studio.native.seedSession(automationUrl);
  await page.clock.setFixedTime(new Date(automationNow));
  await openAutomation(page);
  if (tab !== "Otomasyonlar")
    await activate(page.getByRole("tab", { name: new RegExp(`^${tab}`) }));
  await expect(page.getByRole("grid", { name: tab, exact: true })).toBeVisible();
}

for (const [screen, tab] of [
  ["otomasyonlar", "Otomasyonlar"],
  ["otomasyon-segmentler", "Segmentler"],
  ["otomasyon-son-isler", "Son işler"],
] as const) {
  lockShots(screen, { dark: true, open: (page) => openTab(page, tab) });
}

function rowAction(page: Page, row: string, action: string) {
  return page
    .getByRole("row")
    .filter({ hasText: row })
    .getByRole("button", { name: action, exact: true });
}

for (const [screen, tab, action, row] of [
  ["otomasyon-ekle", "Otomasyonlar", "Otomasyon ekle"],
  ["otomasyon-duzenle", "Otomasyonlar", "Düzenle", "Paket bitişi hatırlatması"],
  ["otomasyon-segment-ekle", "Segmentler", "Segment ekle"],
  ["otomasyon-segment-duzenle", "Segmentler", "Düzenle", "Paketi 30 gün içinde bitecekler"],
] as const) {
  lockShots(screen, {
    dark: true,
    fullPage: false,
    open: async (page) => {
      await openTab(page, tab);
      const trigger = row
        ? rowAction(page, row, action)
        : page.getByRole("button", { name: action, exact: true });
      await activate(trigger);
      const drawer = page.getByRole("dialog");
      await expect(drawer).toBeVisible();
      await expect(page.locator('[data-slot="sheet-overlay"]')).toHaveCSS("opacity", "1");
      await expect(page.locator('[data-slot="sheet-content"]')).toHaveCSS("clip-path", "none");
      if (tab === "Otomasyonlar") {
        await expect(page.getByLabel("E-posta şablonu", { exact: true })).toHaveValue(
          automationFixtureEmailTemplates[0]!.template_key,
        );
        await expect(drawer).toContainText(/sessiz saat bitişi 4 Kas 2026 15:00/);
      }
      if (tab === "Segmentler") await expect(drawer).toContainText("e-posta izni yok");
    },
    close: async (page) => {
      const drawer = page.getByRole("dialog");
      await activate(drawer.getByRole("button", { name: "Vazgeç", exact: true }));
      await expect(page.locator('[data-slot="sheet-content"]')).toHaveCount(0);
    },
  });
}

lockShots("otomasyon-calistirma-onizlemesi", {
  dark: true,
  fullPage: false,
  open: async (page) => {
    await openTab(page, "Otomasyonlar");
    await activate(rowAction(page, "Hak azalınca takip görevi", "Şimdi çalıştır"));
    await expect(
      page.getByRole("alertdialog").getByText("Deniz Kaya", { exact: true }),
    ).toBeVisible();
  },
  close: async (page) => {
    const dialog = page.getByRole("alertdialog");
    await activate(dialog.getByRole("button", { name: "Vazgeç", exact: true }));
    await expect(dialog).toHaveCount(0);
  },
});

lockShots("otomasyon-is-ayrintisi", {
  dark: true,
  fullPage: false,
  open: async (page) => {
    await openTab(page, "Son işler");
    await activate(
      page.getByRole("button", { name: /^Ayrıntı, Yaklaşan dersi olmayan üyeye mesaj/ }),
    );
    const dialog = page.getByRole("dialog", { name: "İş ayrıntısı" });
    await expect(dialog.getByRole("listitem")).toHaveCount(2);
    await expect(dialog).toContainText("İşlem sırasında hizmet geçici olarak kullanılamadı.");
    await expect(dialog).toContainText("E-posta kabul edildi, teslim edildi");
    await expect(
      dialog.getByRole("button", { name: "Başarısız satırları yeniden dene" }),
    ).toBeVisible();
  },
  close: async (page) => {
    const dialog = page.getByRole("dialog", { name: "İş ayrıntısı" });
    await activate(dialog.getByRole("button", { name: "Vazgeç", exact: true }));
    await expect(dialog).toHaveCount(0);
  },
});
