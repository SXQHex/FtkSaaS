import type { Page } from "@playwright/test";
import type { ReportRow, ReportTotal, ReportView } from "@ftksaas/api-contracts";
import { completionUrl, mockCompletion, uid } from "./pro-completion-fixture.js";
import { studioIds as I } from "./studio-fixture.js";

// The approved November comparison uses a single center and currency. The
// native regression fixture separately covers large values and mixed currencies.
const asOf = "2026-11-04T12:00:00Z";
const instructors = [
  ["Ceren B.", 9, 81, 5491, 3600, 3850],
  ["Elif K.", 18, 144, 4522, 7700, 5450],
  ["Kaan S.", 15, 105, 3230, 7310, 6650],
  ["Mert A.", 14, 84, 2907, 5700, 4200],
  ["Deniz Y.", 9, 45, 0, 3375, 3375],
] as const;
const debtors = [
  ["Derya Sönmez", 450, 9, 22],
  ["Kerem Zorlu", 450, 5, 25],
  ["Nehir Gür", 450, 6, 28],
  ["Cem Demir", 150, 1, null],
] as const;

function amount(group_key: string, count: number, lira: number) {
  return { group_key, count, currency: "TRY", amount_minor: String(lira * 100) };
}
function metrics(attendance: boolean): ReportRow[] {
  const lessons = [
    ["Salsa orta", 8, 83, 91],
    ["Bachata başlangıç", 8, 75, 88],
    ["Arjantin tango teknik", 8, 72, 94],
    ["Salsa başlangıç", 12, 71, 86],
    ["Bachata orta", 8, 68, 89],
    ["Pilates mat", 8, 60, 90],
  ] as const;
  const items: ReportRow[] = [];
  for (const [i, [session_name, n, occupancy, present]] of lessons.entries()) {
    for (let j = 0; j < n; j++) {
      const session = { session_name, session_id: uid(100 + i * 20 + j) };
      if (attendance) {
        const cumulative = (sessions: number) => Math.round((sessions * occupancy * present) / 100);
        const count = cumulative(j + 1) - cumulative(j);
        items.push({
          ...session,
          group_key: "attendance",
          discipline_id: uid(90),
          class_id: uid(91 + i),
          count,
          basis_count: occupancy,
          ratio_bps: Math.floor((count * 10000) / occupancy),
        });
      } else
        items.push(
          {
            ...session,
            group_key: "occupancy",
            count: occupancy,
            basis_count: 100,
            ratio_bps: occupancy * 100,
          },
          {
            ...session,
            group_key: "closed_attendance",
            count: 1,
            basis_count: 1,
            ratio_bps: 10000,
          },
        );
    }
  }
  return items;
}
function totalsFor(items: ReportRow[]): ReportTotal[] {
  const groups = new Map<string, ReportRow[]>();
  for (const item of items) {
    const rows = groups.get(item.group_key) ?? [];
    rows.push(item);
    groups.set(item.group_key, rows);
  }
  return [...groups].map(([group_key, rows]) => {
    const count = rows.reduce((sum, row) => sum + (row.count ?? 0), 0);
    const basis = rows.reduce((sum, row) => sum + (row.basis_count ?? 0), 0);
    return {
      group_key,
      count,
      currency: rows[0]?.currency ?? null,
      amount_minor: rows[0]?.currency
        ? String(rows.reduce((sum, row) => sum + Number(row.amount_minor), 0))
        : null,
      basis_count: basis || null,
      ratio_bps: basis ? Math.floor((count * 10000) / basis) : null,
    };
  });
}
function rowsFor(kind: ReportView["report_kind"], filters: ReportView["filters"]): ReportRow[] {
  if (filters.detail === "weekly_sales")
    return [
      ...(["2026-10-12", "2026-10-19", "2026-10-26", "2026-11-02"] as const).map(
        (period_start, i) => ({
          ...amount("package_sales", [2, 3, 3, 2][i]!, [2400, 3100, 3300, 3300][i]!),
          period_start,
        }),
      ),
      { ...amount("event_registrations", 9, 4050), period_start: "2026-11-02" },
    ];
  if (kind === "sales" && filters.breakdown === "product")
    return (
      [
        ["8 derslik paket", 3, 3600],
        ["12 derslik paket", 2, 3600],
        ["Aylık sınırsız", 3, 4500],
        ["Deneme dersi", 2, 400],
      ] as const
    ).map(([product_name, n, v], i) => ({
      ...amount("gross_sales:" + uid(70 + i), n, v),
      product_version_id: uid(70 + i),
      product_name,
    }));
  if (filters.detail === "debtors")
    return debtors.map(([display_name, lira, credits, day], i) => ({
      ...amount("debtors", 1, lira),
      person_id: uid(30 + i),
      display_name,
      credits,
      timed_count: 0,
      last_payment_at: day ? `2026-10-${day}T12:00:00Z` : null,
    }));
  if (filters.detail === "instructors")
    return instructors.map(([display_name, session_count, count, revenue], i) => ({
      ...amount("instructor_revenue", count, revenue),
      display_name,
      session_count,
      person_id: uid(50 + i),
    }));
  if (kind === "session_metrics") return metrics(filters.detail === "attendance");
  if (kind === "instructor_balances")
    return instructors.flatMap(([display_name, count, , , earned, paid], i) => {
      const person = { display_name, person_id: uid(50 + i) };
      return [
        { ...person, group_key: "closed_sessions", count },
        ...[
          amount("earning_accrual", 1, earned),
          amount("instructor_paid", 1, paid),
          amount("instructor_remaining", 1, Math.max(0, earned - paid)),
          amount("instructor_overpaid", 1, Math.max(0, paid - earned)),
        ].map((row) => ({ ...person, ...row })),
      ];
    });
  if (kind === "crm_conversion") return [];
  throw Error("Unexpected report in visual comparison: " + kind);
}

export async function openReportComparison(page: Page) {
  await page.clock.setFixedTime(new Date(asOf));
  await mockCompletion(
    page,
    async ({ op, r, send }) => {
      if (op === "report_get_v1") {
        const items = rowsFor(r.report, r.filters).map((row) => ({ ...row, center_id: I.center }));
        const view: ReportView = {
          report_kind: r.report,
          filters: r.filters,
          as_of: asOf,
          rows: { items, next_cursor: null, as_of: asOf },
          totals: totalsFor(items),
        };
        if (r.report === "crm_conversion")
          view.crm_funnel = {
            cohort_count: 10,
            converted_count: 2,
            stages: [{ stage_key: "trial", count: 6 }],
            sources: (["instagram", "web", "referral", "other"] as const).map((source, i) => ({
              source,
              count: 4 - i,
              converted_count: i < 2 ? 1 : 0,
            })),
          };
        await send(view);
      } else if (op === "finance_directory_get_v1") {
        await send({
          view: "debts",
          items: [
            {
              id: uid(11),
              entity: { id: uid(11), type: "debts" },
              person_id: uid(30),
              display_name: debtors[0][0],
              created_at: asOf,
              occurred_at: asOf,
              version: 1,
              kind: "debt",
              amount_minor: String(debtors[0][1] * 100),
              currency: "TRY",
              source_sale_id: uid(71),
              product_name: "12 derslik paket",
              method: null,
              due_at: null,
            },
          ],
          next_cursor: "next-debt",
          as_of: asOf,
          totals: [
            {
              currency: "TRY",
              sales_minor: "1210000",
              collections_minor: "1355600",
              refunds_minor: "0",
              debt_minor: "150000",
              credit_minor: "0",
              debt_people: 4,
              credit_people: 0,
            },
          ],
        });
      } else if (op === "leads_list_v1" && r.include_pipeline) {
        await send({
          items: [],
          next_cursor: null,
          as_of: asOf,
          pipeline_catalog: {
            stages: [
              { key: "trial", name: "Deneme dersi", kind: "open" },
              { key: "won", name: "Üye oldu", kind: "won" },
              { key: "lost", name: "Kaybedildi", kind: "lost" },
            ],
            tags: [],
            loss_reasons: [],
          },
        });
      }
    },
    { sessionDestination: completionUrl("reports") },
  );
}
