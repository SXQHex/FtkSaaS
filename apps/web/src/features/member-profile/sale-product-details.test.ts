import { expect, it } from "vitest";
import { i18n } from "../../i18n";
import type { ProductView } from "@ftksaas/api-contracts";
import { affectedReservations, emptyMemberDraft, followPackageLength } from "./member-draft";
import { newSaleFacts, saleProductConditions, saleProductDetail } from "./sale-product-details";
const product: ProductView = {
  id: "019a7b00-0000-7000-8000-000000000021",
  version_id: "019a7b00-0000-7000-8000-000000000022",
  terms: {
    name: "Sentetik",
    kind: "timed",
    booking_mode: "priority",
    price_minor: "9007199254740993",
    currency: "TRY",
    freeze: { enabled: false, extends_validity: false },
    refund: { method: "time_ratio" },
    quota: { period: "week", limit: 2 },
    scopes: [
      {
        scope_kind: "center_discipline",
        center_id: "019a7b00-0000-7000-8000-000000000004",
        discipline_id: "019a7b00-0000-7000-8000-000000000009",
        usage_targets: ["lesson"],
        class_id: "019a7b00-0000-7000-8000-000000000008",
      },
    ],
  },
};
it("keeps exact scope names, booking, quota and restrictions without broadening lessons to events", () => {
  const names = {
    centers: [{ id: product.terms.scopes[0].center_id!, name: "Sentetik merkez" }],
    disciplines: [{ id: product.terms.scopes[0].discipline_id!, name: "Sentetik disiplin" }],
  };
  const detail = saleProductDetail(product, names, i18n.t);
  for (const label of [
    "₺90.071.992.547.409,93",
    "Öncelikli",
    "2 · Haftalık kullanım sınırı",
    "Sentetik merkez",
    "Sentetik disiplin",
    "Belirli sınıfla sınırlı",
    "Grup ve özel dersler",
  ])
    expect(detail).toContain(label);
  expect(detail).not.toContain("Atölye ve etkinlik");
  expect(detail).not.toContain("Tüm disiplinler");
});
it("unknown restricted scope names remain restricted and organization scopes never become a selected center", () => {
  const unknown = saleProductConditions(product, { centers: [], disciplines: [] }, i18n.t);
  expect(unknown).toContain("Belirli merkez (adı alınamadı)");
  expect(unknown).toContain("Belirli disiplin (adı alınamadı)");
  expect(unknown).not.toContain("Tüm disiplinler");
  const org: ProductView = structuredClone(product);
  org.terms.scopes = [
    {
      scope_kind: "organization_all",
      center_id: null,
      discipline_id: null,
      usage_targets: ["event"],
      event_id: "019a7b00-0000-7000-8000-000000000023",
    },
  ];
  const detail = saleProductConditions(org, { centers: [], disciplines: [] }, i18n.t);
  expect(detail).toContain(
    "Kuruluş genelinde · Tüm disiplinler · Atölye ve etkinlik · Belirli etkinlikle sınırlı",
  );
  expect(detail).not.toContain("Grup ve özel dersler");
});
it("a chosen package sets the end by its own length and a typed end date is kept", () => {
  const products = [
    { version_id: "a", terms: { suggested_validity_days: 30 } },
    { version_id: "b", terms: {} },
  ];
  const start = { ...emptyMemberDraft(), startDate: "2027-01-15" };
  const chosen = followPackageLength({ ...start, productVersionId: "a" }, start, products);
  expect(chosen.endDate).toBe("2027-02-14");
  const typed = followPackageLength({ ...chosen, endDate: "2027-03-01" }, chosen, products);
  expect(typed.endDate).toBe("2027-03-01");
  expect(followPackageLength({ ...typed, productVersionId: "b" }, typed, products).endDate).toBe(
    "2027-03-01",
  );
});
it("the sale summary charges the typed price and leaves an invalid one out", () => {
  const draft = { ...emptyMemberDraft(), startDate: "2027-01-15", endDate: "2027-02-14" };
  const values = (netMinor: string) =>
    newSaleFacts(product, { ...draft, netMinor }, i18n.t).map((row) => row.value);
  expect(values("")).toContain("₺90.071.992.547.409,93");
  expect(values("750")).toContain("₺750,00");
  expect(values("abc").join(" ")).not.toContain("₺");
});
it("affected reservations are named, and the unread ones are only counted", () => {
  const rows = [{ id: "1", label: "15 Oca 12:00" }, { id: "2" }];
  expect(affectedReservations(i18n.t, rows).items).toEqual(["15 Oca 12:00", "1 rezervasyon daha"]);
  expect(affectedReservations(i18n.t, [{ id: "2" }]).items).toEqual([]);
});
