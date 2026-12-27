import type { ComponentProps } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it, vi } from "vitest";
import { i18n } from "../../i18n";
import { AutomationView } from "./automation-view";
import type { AutomationTabModel } from "./automation-view";
import type { AutomationRowModel } from "./automation-presentation";

const row = (
  patch: Partial<AutomationRowModel> & { id: string; name: string },
): AutomationRowModel => ({
  segment: { kind: "named", name: "Hakkı azalanlar" },
  trigger: { kind: "entitlement_expiring", offsetDays: 7 },
  action: { kind: "inbox", title: null },
  lastJob: { kind: "never" },
  enabled: true,
  ...patch,
});
const rows: AutomationRowModel[] = [
  row({
    id: "a1",
    name: "Paket bitişi hatırlatması",
    lastJob: {
      kind: "job",
      state: "succeeded",
      tone: "ok",
      at: "4 Kas 2026 08:00",
      retryAvailable: false,
    },
  }),
  row({
    id: "a2",
    name: "Hak azalınca takip görevi",
    action: { kind: "followup", text: "Paket yenilemesi için ara", assignee: { kind: "none" } },
    enabled: false,
    lastJob: { kind: "job", state: "failed", tone: "bad", at: null, retryAvailable: true },
  }),
];
const model = (patch: Partial<AutomationTabModel> = {}): AutomationTabModel => ({
  state: "success",
  rows,
  displayEnabled: (_id, readEnabled) => readEnabled,
  footer: { total: 2, enabled: 1 },
  onRetryRead: vi.fn(),
  ...patch,
});
function view(patch: Partial<ComponentProps<typeof AutomationView>> = {}) {
  const props = {
    tab: "automations" as const,
    onTab: vi.fn(),
    automations: model(),
    counts: { automations: 2, segments: 5, jobs: null },
    retryableJobs: null,
    segments: [],
    jobs: [],
    onEdit: vi.fn(),
    onSegment: vi.fn(),
    onToggle: vi.fn(),
    onJobDetail: vi.fn(),
    onRetryJobs: vi.fn(),
    ...patch,
  };
  render(
    <I18nextProvider i18n={i18n}>
      <AutomationView {...props} />
    </I18nextProvider>,
  );
  return props;
}

describe("AutomationView otomasyonlar sekmesi", () => {
  it("[otomasyon-B01] satırlar, sekme sayaçları ve alt bilgi yalnız verilen değerleri gösterir", () => {
    view();
    const grid = screen.getByRole("grid", { name: "Otomasyonlar" });
    const first = within(grid).getByRole("row", { name: /Paket bitişi hatırlatması/ });
    expect(first).toHaveTextContent("Hakkı azalanlar");
    expect(first).toHaveTextContent("Paketin süresi yaklaşınca, 7 gün");
    expect(first).toHaveTextContent("Gelen kutusu uyarısı");
    expect(first).toHaveTextContent("4 Kas 2026 08:00");
    expect(first).toHaveTextContent("Tamamlandı");
    const second = within(grid).getByRole("row", { name: /Hak azalınca takip görevi/ });
    expect(second).toHaveTextContent("Görev: Paket yenilemesi için ara");
    expect(second).toHaveTextContent("Başarısız");
    expect(screen.getByRole("tab", { name: /^Otomasyonlar\s*2$/ })).toBeVisible();
    expect(screen.getByRole("tab", { name: /^Segmentler\s*5$/ })).toBeVisible();
    // null sayaç çizilmez: sayı uydurulmaz.
    expect(screen.getByRole("tab", { name: "Son işler" })).toBeVisible();
    expect(screen.getByText("2 otomasyon, 1 açık")).toBeVisible();
  });

  it("[otomasyon-B01] toplam bilinmiyorsa alt bilgi sayısı ve yeniden denenebilir uyarısı çizilmez", () => {
    view({
      automations: model({ footer: null }),
      counts: { automations: null, segments: null, jobs: null },
    });
    expect(screen.queryByText(/otomasyon, \d+ açık/)).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Otomasyonlar" })).toBeVisible();
  });

  it("[otomasyon-B01] yeniden deneme uyarısı projeksiyonu yoksa dizin görünür fakat uyarı ve sayaç çizilmez", () => {
    view({ retryableJobs: null });
    expect(screen.getByRole("grid", { name: "Otomasyonlar" })).toBeVisible();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByText(/iş yeniden denenebilir/)).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /^Son işler$/ })).toBeVisible();
  });

  it("[otomasyon-B01] yeniden denenebilir iş uyarısı sayıyı gösterir ve Son işler sekmesine götürür", async () => {
    const props = view({ retryableJobs: 3 });
    expect(screen.getByRole("status")).toHaveTextContent("3 iş yeniden denenebilir.");
    await userEvent.click(screen.getByRole("button", { name: "Son işlere git" }));
    expect(props.onTab).toHaveBeenCalledWith("jobs");
  });

  it("[otomasyon-B02] anahtar basıldığı anda onaysız onToggle çağırır ve diyalog açmaz", async () => {
    const props = view();
    await userEvent.click(
      screen.getByRole("switch", {
        name: "Hak azalınca takip görevi otomasyonunu aç veya kapat",
      }),
    );
    expect(props.onToggle).toHaveBeenCalledExactlyOnceWith("a2", true);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("[otomasyon-B02] bekleyen yazma sırasında anahtar displayEnabled'ın iyimser değerini gösterir", () => {
    view({
      automations: model({
        displayEnabled: (id, readEnabled) => (id === "a1" ? false : readEnabled),
      }),
    });
    expect(
      screen.getByRole("switch", { name: "Paket bitişi hatırlatması otomasyonunu aç veya kapat" }),
    ).not.toBeChecked();
    expect(
      screen.getByRole("switch", { name: "Hak azalınca takip görevi otomasyonunu aç veya kapat" }),
    ).not.toBeChecked();
  });

  it("[otomasyon-B02] kilitliyken anahtar, düzenle, ekle ve sekmeler etkisizdir", async () => {
    const props = view({ locked: true, onAdd: vi.fn() });
    // OT-AP02: switches are read-only (focus stays) instead of disabled; a press changes nothing.
    for (const sw of screen.getAllByRole("switch")) {
      expect(sw).toHaveAttribute("aria-readonly", "true");
      await userEvent.click(sw);
    }
    expect(props.onToggle).not.toHaveBeenCalled();
    for (const edit of screen.getAllByRole("button", { name: "Düzenle" }))
      expect(edit).toBeDisabled();
    expect(screen.getByRole("button", { name: "Otomasyon ekle" })).toBeDisabled();
    await userEvent.click(screen.getByRole("tab", { name: /Segmentler/ }));
    expect(props.onTab).not.toHaveBeenCalled();
  });

  it("[otomasyon-B04] yükleme, boş, hata, yetki ve plan durumları satır yerine kendi görünümünü çizer", async () => {
    const retry = vi.fn();
    const { onRetryRead: _unused, ...rest } = model();
    void _unused;
    view({ automations: { ...rest, rows: null, state: "error", onRetryRead: retry } });
    expect(
      screen.getByText("Otomasyon kaynağı okunamadı. Güncel yetkili kaynağı yeniden oku."),
    ).toBeVisible();
    expect(screen.queryByRole("grid", { name: "Otomasyonlar" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Yeniden dene" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it.each(["loading", "forbidden", "plan-denied"] as const)(
    "[otomasyon-B04] %s durumunda tablo çizilmez ve yazma denetimi yoktur",
    (state) => {
      view({ automations: model({ rows: null, state, footer: null }) });
      expect(screen.queryByRole("grid", { name: "Otomasyonlar" })).not.toBeInTheDocument();
      expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    },
  );

  it("[otomasyon-B04] boş sayfa tablo içinde boş durum metnini gösterir", () => {
    view({ automations: model({ rows: [], footer: { total: 0, enabled: 0 } }) });
    expect(
      within(screen.getByRole("grid", { name: "Otomasyonlar" })).getByText(
        "Bu kapsamda görünür kayıt yok.",
      ),
    ).toBeVisible();
    expect(screen.getByText("0 otomasyon, 0 açık")).toBeVisible();
  });

  it("[otomasyon-B05] Düzenle satırın kimliğiyle editörü, Otomasyon ekle yeni tanımı açar", async () => {
    const onAdd = vi.fn();
    const props = view({ onAdd });
    const edits = screen.getAllByRole("button", { name: "Düzenle" });
    await userEvent.click(edits[1]!);
    expect(props.onEdit).toHaveBeenCalledExactlyOnceWith("a2");
    await userEvent.click(screen.getByRole("button", { name: "Otomasyon ekle" }));
    expect(onAdd).toHaveBeenCalledOnce();
  });

  it("[otomasyon-B05b] eylem hücresi başlığı, şablonu ve sorumluyu yalnız okunduysa yazar", () => {
    view({
      automations: model({
        rows: [
          row({ id: "a1", name: "Uyarı", action: { kind: "inbox", title: "Paket bitiyor" } }),
          row({
            id: "a2",
            name: "Posta",
            action: {
              kind: "email",
              templateKey: "automation.renewal",
              template: { kind: "named", name: "Yenileme hatırlatması" },
            },
          }),
          row({
            id: "a3",
            name: "Görev",
            action: {
              kind: "followup",
              text: "Ara",
              assignee: { kind: "named", name: "Ayşe Y." },
            },
          }),
          row({
            id: "a4",
            name: "Okunmayan şablon",
            action: {
              kind: "email",
              templateKey: "automation.renewal",
              template: { kind: "unresolved" },
            },
          }),
        ],
      }),
    });
    const grid = screen.getByRole("grid", { name: "Otomasyonlar" });
    expect(grid).toHaveTextContent("Gelen kutusu uyarısı: Paket bitiyor");
    expect(grid).toHaveTextContent("E-posta: Yenileme hatırlatması");
    expect(grid).toHaveTextContent("Görev: Ara (Ayşe Y.)");
    expect(grid).not.toHaveTextContent("automation.renewal");
  });

  it("[otomasyon-B06] Şimdi çalıştır satırın kimliğiyle önizlemeyi açar, kilitliyken basılmaz", async () => {
    const onRunNow = vi.fn();
    const props = view({ onRunNow });
    const runs = screen.getAllByRole("button", { name: "Şimdi çalıştır" });
    expect(runs).toHaveLength(2);
    for (const run of runs) expect(run).not.toHaveAttribute("aria-disabled");
    await userEvent.click(runs[1]!);
    expect(onRunNow).toHaveBeenCalledExactlyOnceWith("a2");
    expect(props.onToggle).not.toHaveBeenCalled();
    expect(props.onEdit).not.toHaveBeenCalled();
    expect(screen.getByText(/Elle çalıştırma, anahtar kapalı olsa da/)).toBeVisible();
  });

  it("[otomasyon-B06b] kilitliyken Şimdi çalıştır devre dışıdır ve çağrı yapılmaz", async () => {
    const onRunNow = vi.fn();
    view({ onRunNow, locked: true });
    for (const run of screen.getAllByRole("button", { name: "Şimdi çalıştır" })) {
      expect(run).toBeDisabled();
      await userEvent.click(run);
    }
    expect(onRunNow).not.toHaveBeenCalled();
  });

  it("[otomasyon-B07] bekleyen hücreler yalnız sözleşmenin verdiği değeri gösterir", () => {
    view({
      automations: model({
        rows: [
          row({
            id: "x1",
            name: "Kaynak dışı segment",
            segment: { kind: "unresolved" },
            lastJob: { kind: "unknown" },
          }),
          row({ id: "x2", name: "Segment okunuyor", segment: { kind: "loading" } }),
          row({
            id: "x3",
            name: "Segmentsiz",
            segment: { kind: "none" },
            trigger: { kind: "pending_request", offsetDays: null },
            lastJob: {
              kind: "job",
              state: "running",
              tone: "neutral",
              at: null,
              retryAvailable: false,
            },
          }),
        ],
      }),
    });
    const one = screen.getByRole("row", { name: /Kaynak dışı segment/ });
    expect(one).toHaveTextContent("Segment bu listede yok");
    expect(one).toHaveTextContent("Bilgi paylaşılmıyor");
    expect(screen.getByRole("row", { name: /Segment okunuyor/ })).toHaveTextContent(
      "Segment okunuyor…",
    );
    expect(screen.getByRole("row", { name: /Segment okunuyor/ })).toHaveTextContent(
      "Henüz çalışmadı",
    );
    const three = screen.getByRole("row", { name: /Segmentsiz/ });
    expect(three).toHaveTextContent("Segment yok");
    expect(three).toHaveTextContent("Ders talebi bekleyince");
    expect(three).not.toHaveTextContent(/bekleyince, \d+ gün/);
    expect(three).toHaveTextContent("İşleniyor");
    // Zaman yalnız sözleşme verirse görünür: at null iken saat uydurulmaz.
    expect(three).not.toHaveTextContent(/\d{2}:\d{2}/);
  });
});

describe("AutomationView segmentler sekmesi", () => {
  it("[segment-S01] koşul rozetleri gösterilir, üye ve kullanım sayısı uydurulmadan istenince okunur", async () => {
    const onDiscover = vi.fn();
    view({
      tab: "segments",
      onDiscover,
      segments: [
        {
          id: "s1",
          name: "Hakkı azalanlar",
          conditions: ["Kalan hak 2 hak veya daha az", "Aktif öğrenciler"],
        },
      ],
    });
    const grid = screen.getByRole("grid", { name: "Segmentler" });
    const first = within(grid).getByRole("row", { name: /Hakkı azalanlar/ });
    expect(first).toHaveTextContent("Kalan hak 2 hak veya daha az");
    expect(first).toHaveTextContent("Aktif öğrenciler");
    expect(first).not.toHaveTextContent(/\d+ üye/);
    await userEvent.click(within(first).getByRole("button", { name: "Eşleşmeleri göster" }));
    expect(onDiscover).toHaveBeenLastCalledWith("s1", "matches");
    await userEvent.click(within(first).getByRole("button", { name: "Kullanan otomasyonlar" }));
    expect(onDiscover).toHaveBeenLastCalledWith("s1", "automations");
    expect(
      screen.getByText(
        "Koşulların hepsi birlikte sağlanır. Üye sayısı, açık merkezde şu an eşleşen kişilerdir.",
      ),
    ).toBeVisible();
  });
});

describe("AutomationView segment satır özeti", () => {
  it("[segment-S02] liste özeti üye sayısını ve kullanan otomasyon adlarını satırda gösterir", async () => {
    const onDiscover = vi.fn();
    view({
      tab: "segments",
      onDiscover,
      segments: [
        {
          id: "s1",
          name: "Hakkı azalanlar",
          conditions: ["Kalan hak 2 hak veya daha az"],
          summary: { members: 3, usedBy: { names: ["Hak azalınca takip görevi"], total: 1 } },
        },
        {
          id: "s2",
          name: "Boş segment",
          conditions: ["Açık borcu var"],
          summary: { members: 0, usedBy: { names: [], total: 0 } },
        },
        {
          id: "s3",
          name: "Çok kullanılan",
          conditions: ["Açık borcu var"],
          summary: { members: null, usedBy: { names: ["A", "B", "C"], total: 5 } },
        },
      ],
    });
    const grid = screen.getByRole("grid", { name: "Segmentler" });
    const first = within(grid).getByRole("row", { name: /Hakkı azalanlar/ });
    await userEvent.click(within(first).getByRole("button", { name: "3 üye, eşleşmeleri göster" }));
    expect(onDiscover).toHaveBeenLastCalledWith("s1", "matches");
    await userEvent.click(
      within(first).getByRole("button", {
        name: "Hak azalınca takip görevi, kullanan otomasyonları göster",
      }),
    );
    expect(onDiscover).toHaveBeenLastCalledWith("s1", "automations");
    const second = within(grid).getByRole("row", { name: /Boş segment/ });
    expect(second).toHaveTextContent("0");
    expect(second).toHaveTextContent("Kullanılmıyor");
    const third = within(grid).getByRole("row", { name: /Çok kullanılan/ });
    // Bu merkez için hesaplanmamış sayı uydurulmaz; okuma istenince yapılır.
    expect(within(third).getByRole("button", { name: "Eşleşmeleri göster" })).toBeVisible();
    expect(third).toHaveTextContent("A, B, C ve 2 otomasyon daha");
  });
});

describe("AutomationView çalışma listesi", () => {
  it("[son-isler-J03] çalışma satırı hedef, kabul ve teslim oranını verir; Ayrıntı çalışmayı seçer", async () => {
    const onJobDetail = vi.fn();
    view({
      tab: "jobs",
      onJobDetail,
      jobs: [
        {
          kind: "run",
          automationId: "automation-1",
          automationVersion: 1,
          id: "r1",
          createdAt: "2026-11-04T08:02:00Z",
          automation: "Yaklaşan dersi olmayan üyeye mesaj",
          when: "4 Kas 2026 08:02",
          initiator: "Zamanlanmış",
          state: "Kısmen tamamlandı",
          tone: "neutral",
          retryable: true,
          targets: 2,
          emailAccepted: "1 / 2",
          delivery: { value: "0 / 1", waiting: true },
        },
      ],
    });
    const grid = screen.getByRole("grid", { name: "Son işler" });
    expect(screen.getAllByRole("grid")).toHaveLength(1);
    expect(
      within(grid)
        .getAllByRole("columnheader")
        .map((column) => column.textContent),
    ).toEqual([
      "Zaman",
      "Otomasyon",
      "Başlatan",
      "İş durumu",
      "Hedef",
      "E-posta kabulü",
      "Teslim",
      "Eylem",
    ]);
    const row = within(grid).getByRole("row", { name: /4 Kas 2026 08:02/ });
    expect(row).toHaveTextContent("Kısmen tamamlandı");
    expect(row).toHaveTextContent("Yeniden denenebilir");
    expect(row).toHaveTextContent("1 / 2");
    expect(row).toHaveTextContent("teslim bekleniyor");
    await userEvent.click(
      within(row).getByRole("button", {
        name: "Ayrıntı, Yaklaşan dersi olmayan üyeye mesaj, 4 Kas 2026 08:02",
      }),
    );
    expect(onJobDetail).toHaveBeenCalledWith(expect.objectContaining({ kind: "run", id: "r1" }));
  });
});

describe("AutomationView son işler sekmesi", () => {
  it("[son-isler-J01] iş durumu rozeti, yeniden denenebilir işareti ve e-posta kabul/teslimi ayrı gösterilir", async () => {
    const onJobDetail = vi.fn();
    view({
      tab: "jobs",
      onJobDetail,
      jobs: [
        {
          kind: "legacy",
          id: "j1",
          createdAt: "2026-11-04T08:02:00Z",
          automation: "Borç hatırlatması",
          when: "4 Kas 2026 08:02",
          initiator: "Zamanlanmış",
          state: "Başarısız",
          tone: "bad",
          targets: 1,
          emailAccepted: "0 / 1",
          delivery: { value: "0 / 0", waiting: false },
          retryable: true,
        },
        {
          kind: "run",
          automationId: "automation-1",
          automationVersion: 1,
          id: "j2",
          createdAt: "2026-11-04T08:00:00Z",
          automation: "Paket bitişi hatırlatması",
          when: "4 Kas 2026 08:00",
          initiator: "Elle",
          state: "Tamamlandı",
          tone: "ok",
          targets: 1,
          emailAccepted: "1 / 1",
          delivery: { value: "0 / 1", waiting: true },
          retryable: false,
        },
      ],
    });
    const grid = screen.getByRole("grid", { name: "Son işler" });
    const failed = within(grid).getByRole("row", { name: /4 Kas 2026 08:02/ });
    expect(failed).toHaveTextContent("Başarısız");
    expect(failed).toHaveTextContent("Yeniden denenebilir");
    await userEvent.click(within(failed).getByRole("button", { name: /^Ayrıntı,/ }));
    expect(onJobDetail).toHaveBeenCalledWith(expect.objectContaining({ kind: "legacy", id: "j1" }));
    const done = within(grid).getByRole("row", { name: /4 Kas 2026 08:00/ });
    expect(done).toHaveTextContent("Elle");
    expect(done).toHaveTextContent("1 / 1");
    expect(within(done).getByRole("gridcell", { name: /^0 \/ 1/ })).toBeVisible();
    expect(done).toHaveTextContent("teslim bekleniyor");
    expect(done).not.toHaveTextContent("Yeniden denenebilir");
    expect(within(done).queryByRole("button", { name: "Yeniden dene" })).not.toBeInTheDocument();
  });
});
