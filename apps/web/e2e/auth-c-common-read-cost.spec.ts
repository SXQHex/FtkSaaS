import { activate } from "./device-input.js";
import type { Page, Request, Response, Route } from "@playwright/test";
import type { CalendarItem, EntitlementView, SuccessPeopleList } from "@ftksaas/api-contracts";
import contract from "@ftksaas/api-contracts/schema" with { type: "json" };
import { clickWorkspaceLink } from "./auth-fixture.js";
import { mockSessionDetail } from "./session-detail-fixture.js";
import { studioIds as I } from "./studio-fixture.js";
import { expect, test } from "./test.js";

const readOperations = new Set<string>(
  contract["x-contract"].operations
    .filter(({ transport }) => transport === "R")
    .map(({ name }) => name),
);

type BackendCallResult = { operation: string; durationMs: number; ok: boolean };
type BackendReadResult = BackendCallResult & { rows: number };
type CancelledRead = {
  operation: string;
  durationMs: number;
  failure: string;
  httpStatus: number | null;
  request: unknown;
};

function countReadRows(data: unknown) {
  const payload = data && typeof data === "object" && "rows" in data ? data.rows : data;
  if (Array.isArray(payload)) return payload.length;
  if (
    payload &&
    typeof payload === "object" &&
    "items" in payload &&
    Array.isArray(payload.items)
  ) {
    return payload.items.length;
  }
  return payload == null ? 0 : 1;
}

function recordBackendReads(page: Page) {
  const active = new Map<Request, { operation: string; startedAt: number }>();
  const phases: {
    name: string;
    durationMs: number;
    operations: (BackendCallResult | BackendReadResult)[];
    cancelledReads: CancelledRead[];
  }[] = [];
  let records: (typeof phases)[number]["operations"] = [];
  let cancelledReads: CancelledRead[] = [];
  let startedAt = performance.now();

  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    const operation = path.match(
      /^\/(?:functions\/v1\/backend-v1|rest\/v1\/rpc)\/([a-z0-9_]+)$/,
    )?.[1];
    if (operation && request.method() === "POST") {
      active.set(request, { operation, startedAt: performance.now() });
    }
  });

  async function complete(request: Request, response: Response | null) {
    const call = active.get(request);
    if (!call) return;
    const durationMs = performance.now() - call.startedAt;
    const failure = request.failure()?.errorText;
    const httpStatus = request.existingResponse()?.status() ?? null;
    // Browser-cancelled reads are transport observations, not successful API
    // results. Preserve their cost and validate the exact exception below.
    if (
      !response &&
      failure === "net::ERR_ABORTED" &&
      httpStatus === 200 &&
      readOperations.has(call.operation)
    ) {
      cancelledReads.push({
        operation: call.operation,
        durationMs,
        failure,
        httpStatus,
        request: request.postDataJSON() as unknown,
      });
      active.delete(request);
      return;
    }
    let envelope: unknown;
    try {
      envelope = response ? await response.json() : undefined;
    } catch {
      envelope = undefined;
    }
    const ok = Boolean(
      response?.ok() &&
      envelope &&
      typeof envelope === "object" &&
      "ok" in envelope &&
      envelope.ok === true,
    );
    const result = { operation: call.operation, durationMs, ok };
    if (readOperations.has(call.operation)) {
      const data =
        ok && envelope && typeof envelope === "object" && "data" in envelope ? envelope.data : null;
      records.push({ ...result, rows: countReadRows(data) });
    } else {
      records.push(result);
    }
    active.delete(request);
  }
  page.on("requestfinished", async (request) => {
    await complete(request, await request.response());
  });
  page.on("requestfailed", (request) => void complete(request, null));

  return {
    phases,
    async waitForRead(operation: string) {
      await expect
        .poll(() =>
          records.some((result) => result.operation === operation && "rows" in result && result.ok),
        )
        .toBe(true);
    },
    async finish(name: string) {
      await expect.poll(() => active.size).toBe(0);
      phases.push({
        name,
        durationMs: performance.now() - startedAt,
        operations: records,
        cancelledReads,
      });
      records = [];
      cancelledReads = [];
      startedAt = performance.now();
    },
  };
}

test("C-ortak measures scoped SPA reads, cursor and single-write readback", async ({
  page,
}, info) => {
  const now = new Date("2026-11-18T12:00:00Z");
  await page.clock.setFixedTime(now);
  const measure = recordBackendReads(page);
  const as_of = now.toISOString();
  const emptyPage = { items: [], next_cursor: null, as_of };
  const capabilityRequest = {
    client_api_version: 1,
    request_id: expect.any(String),
    org_id: I.org,
    center_id: I.center,
    report: "cross_center_usage",
    page: { limit: 1 },
    filters: {
      center_ids: [I.center],
      interval: { starts_at: new Date(now.getTime() - 1000).toISOString(), ends_at: as_of },
    },
  };
  const send = (route: Route, data: unknown) =>
    route.fulfill({ json: { ok: true, data, trace_id: I.role } });
  await page.route("**/rest/v1/rpc/centers_list_v1", (route) => {
    expect(route.request().headers()["content-profile"]).toBe("api_read");
    expect(route.request().postDataJSON()).toMatchObject({ p_request: { org_id: I.org } });
    return send(route, {
      ...emptyPage,
      items: [
        {
          id: I.center,
          name: "Fixture Center",
          timezone: "Europe/Istanbul",
          state: "active",
          accessible: true,
          version: 7,
        },
      ],
    });
  });
  const { studio, session } = await mockSessionDetail(page, {
    openDetail: false,
    centerManager: true,
    // The journey also reads the organization settings, which a center manager alone cannot open.
    orgManager: true,
    now,
  });
  const uid = (index: number) => `019a7b00-0000-7000-8000-${String(400 + index).padStart(12, "0")}`;
  const members = Array.from({ length: 21 }, (_, index) => ({
    id: uid(index),
    display_name: `Sentetik üye ${String(index + 1).padStart(2, "0")}`,
    relationships: [{ kind: "student" as const, center_id: I.center, state: "active" as const }],
    member_summary: {
      as_of,
      rights: { status: "available" as const, available_credits: "4", available_timed_packages: 1 },
      debt: { status: "available" as const, by_currency: [] },
      next_lesson: { status: "available" as const, lesson: null },
    },
  }));

  const memberSummaryReads: string[] = [];
  await page.route("**/functions/v1/backend-v1/entitlements_get_v1", (route) => {
    const request = route.request().postDataJSON();
    if (request.person_id !== uid(0) && request.person_id !== uid(20)) return route.fallback();
    expect(request).toMatchObject({
      org_id: I.org,
      center_id: I.center,
      include_timed_rights: true,
    });
    expect(request).not.toHaveProperty("session_id");
    const person_id: string = request.person_id;
    memberSummaryReads.push(person_id);
    const right: Omit<EntitlementView, "sale_id" | "kind" | "available"> = {
      person_id,
      start_date: "2026-11-01",
      end_date: "2026-12-01",
      timezone: "Europe/Istanbul",
      state: "active",
      sale_state: "active",
      reserved: 0,
      consumed: 0,
      deficit: 0,
      quotas: [],
      deficit_scopes: [],
    };
    return send(route, [
      {
        ...right,
        sale_id: person_id === uid(0) ? uid(21) : uid(23),
        kind: "credits",
        available: 4,
      },
      { ...right, sale_id: person_id === uid(0) ? uid(22) : uid(24), kind: "timed", available: 1 },
    ] satisfies EntitlementView[]);
  });

  await page.route("**/functions/v1/backend-v1/people_list_v1", async (route) => {
    const request: unknown = route.request().postDataJSON();
    if (
      !request ||
      typeof request !== "object" ||
      !("include_member_summary" in request) ||
      !request.include_member_summary
    ) {
      return route.fallback();
    }
    expect(request).toMatchObject({ org_id: I.org, center_id: I.center, page: { limit: 20 } });
    const portion =
      "page" in request &&
      request.page &&
      typeof request.page === "object" &&
      "cursor" in request.page
        ? request.page.cursor
        : undefined;
    expect([undefined, "c-common-members-2"]).toContain(portion);
    const data = {
      items: portion ? members.slice(20) : members.slice(0, 20),
      next_cursor: portion ? null : "c-common-members-2",
      as_of,
    } satisfies SuccessPeopleList["data"];
    await route.fulfill({ json: { ok: true, data, trace_id: I.role } });
  });

  await page.route("**/functions/v1/backend-v1/calendar_get_v1", async (route) => {
    const request: unknown = route.request().postDataJSON();
    expect(request).toMatchObject({ org_id: I.org, center_id: I.center });
    const includeSummary =
      request &&
      typeof request === "object" &&
      "include_session_summary" in request &&
      request.include_session_summary === true;
    const item: CalendarItem = {
      id: session.id,
      center_id: I.center,
      type: "session",
      title: "Sentetik seans",
      starts_at: session.starts_at,
      ends_at: session.ends_at,
      resources: [{ kind: "room", id: I.room }],
      capacity: session.capacity,
      ...(includeSummary
        ? {
            session_summary: {
              state: session.state,
              attendance_state: session.attendance_state,
              format: session.format,
              class_id: session.class_id,
              assignments: session.assignments.map(({ person_id, duty }) => ({ person_id, duty })),
              version: session.version,
              ...("include_management_labels" in request &&
              request.include_management_labels === true
                ? {
                    room_labels: studio.rooms.map(({ id, name }) => ({ room_id: id, name })),
                    instructor_labels: session.assignments.flatMap(({ person_id, duty }) => {
                      const person = studio.people.find(({ id }) => id === person_id);
                      return duty === "instructor" && person
                        ? [{ person_id, name: person.display_name }]
                        : [];
                    }),
                  }
                : {}),
            },
          }
        : {}),
    };
    await route.fulfill({
      json: { ok: true, trace_id: I.role, data: { items: [item], next_cursor: null, as_of } },
    });
  });
  await page.route("**/functions/v1/backend-v1/management_work_list_v1", (route) =>
    route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: {
          items: [],
          next_cursor: null,
          as_of,
          summary: {
            total: 0,
            lesson_request: 0,
            lesson_attendance: 0,
            event_attendance: 0,
            crm_followup: 0,
            application_review: 0,
          },
        },
      },
    }),
  );
  await page.route("**/functions/v1/backend-v1/settings_catalog_get_v1", (route) => {
    const request: unknown = route.request().postDataJSON();
    if (
      !request ||
      typeof request !== "object" ||
      !("scope" in request) ||
      request.scope !== "organization"
    ) {
      return route.fallback();
    }
    expect(request).toMatchObject({ org_id: I.org });
    return route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: {
          scope: "organization",
          catalog_version: 24,
          fields: [],
          defaults: {},
          brand_packages: [],
        },
      },
    });
  });
  await page.route("**/functions/v1/backend-v1/settings_history_get_v1", (route) =>
    send(route, emptyPage),
  );
  await page.route("**/functions/v1/backend-v1/policies_get_v1", (route) => send(route, []));
  await page.route("**/functions/v1/backend-v1/report_get_v1", (route) => {
    const request: unknown = route.request().postDataJSON();
    expect(request).toMatchObject({ org_id: I.org, filters: { center_ids: [I.center] } });
    expect(request).toEqual(capabilityRequest);
    if (
      !request ||
      typeof request !== "object" ||
      !("report" in request) ||
      !("filters" in request)
    ) {
      throw Error("Missing report selection");
    }
    return send(route, {
      report_kind: request.report,
      filters: request.filters,
      as_of,
      rows: emptyPage,
      totals: [],
    });
  });

  await clickWorkspaceLink(page, "Stüdyo");
  await expect(page.getByRole("button", { name: /Örnek Eğitmen/ })).toBeVisible();
  // The outgoing account layout can start the center capability read while
  // the studio route mounts. Require the completed replacement before leaving.
  await measure.waitForRead("report_get_v1");
  await measure.finish("cold-studio");
  const lifetime = await page.evaluate(() => performance.timeOrigin);

  await clickWorkspaceLink(page, "Üyeler");
  const membersGrid = page.getByRole("grid", { name: "Üyeler", exact: true });
  const summary = page.getByRole("complementary", { name: "Üye özeti", exact: true });
  const showSummary = (page.viewportSize()?.width ?? 0) >= 1181;
  await expect(membersGrid.getByText("Sentetik üye 01", { exact: true })).toBeVisible();
  if (showSummary) {
    await expect(
      summary.getByRole("heading", { name: "Sentetik üye 01", exact: true }),
    ).toBeVisible();
    await expect.poll(() => memberSummaryReads).toEqual([uid(0)]);
  }
  await measure.finish("members");
  await activate(page.getByRole("button", { name: "Sonraki", exact: true }));
  await expect(membersGrid.getByText("Sentetik üye 21", { exact: true })).toBeVisible();
  if (showSummary) {
    await expect(
      summary.getByRole("heading", { name: "Sentetik üye 21", exact: true }),
    ).toBeVisible();
    await expect.poll(() => memberSummaryReads).toEqual([uid(0), uid(20)]);
  } else {
    await expect(summary).toBeHidden();
  }
  await measure.finish("members-cursor");

  await clickWorkspaceLink(page, "Ders programı");
  await expect(page.getByText("Sentetik seans", { exact: true })).toBeVisible();
  await measure.finish("schedule");
  await clickWorkspaceLink(page, "Genel bakış");
  const overview = page.getByRole("region", { name: "Sıradaki ders", exact: true });
  await expect(overview.getByText("Sentetik seans", { exact: true })).toBeVisible();
  await measure.finish("overview");
  await clickWorkspaceLink(page, "Ayarlar");
  const settingScope = page.getByLabel("Ayar kapsamı", { exact: true });
  const organizationScope = settingScope.locator('option[value="organization"]');
  const discipline = page
    .getByRole("grid", { name: "Disiplinler", exact: true })
    .getByText("Tango", { exact: true });
  await expect(settingScope).toBeEnabled();
  // The center-only table can render before the organization catalog is available.
  await expect(organizationScope).toBeEnabled();
  await expect(discipline).toBeVisible();
  await measure.finish("settings");

  await page.goBack();
  await expect(overview.getByText("Sentetik seans", { exact: true })).toBeVisible();
  await measure.finish("back-to-overview");
  await page.goForward();
  await expect(settingScope).toBeEnabled();
  await expect(organizationScope).toBeEnabled();
  await expect(discipline).toBeVisible();
  await measure.finish("forward-to-settings");

  await clickWorkspaceLink(page, "Stüdyo");
  await activate(page.getByRole("tab", { name: "Dersler ve salonlar", exact: true }));
  const firstClass = page.getByRole("button", { name: "Başlangıç grubu", exact: true });
  await expect(firstClass).toBeVisible();
  await measure.finish("return-to-studio");
  await activate(firstClass);
  const dialog = page.getByRole("dialog");
  const className = dialog.locator("#class-name");
  await expect(className).toHaveValue("Başlangıç grubu");
  await measure.finish("class-panel");

  await className.fill("C-ortak güncel ders");
  await activate(dialog.getByRole("button", { name: "Kaydet", exact: true }));
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "C-ortak güncel ders", exact: true }),
  ).toBeVisible();
  await measure.finish("class-write-and-readback");

  expect(studio.effects).toEqual(["class_save_v1"]);
  expect(memberSummaryReads).toEqual(showSummary ? [uid(0), uid(20)] : []);
  expect(studio.writes).toHaveLength(1);
  expect(studio.writes[0]?.payload).toMatchObject({ class_id: I.lesson, expected_version: 4 });
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(lifetime);
  const reportPhases = measure.phases.map(({ operations, ...phase }) => ({
    ...phase,
    reads: operations.filter((operation) => "rows" in operation),
    commands: operations.filter((operation) => !("rows" in operation)),
  }));
  await info.attach("c-common-read-cost", {
    body: JSON.stringify({ viewport: page.viewportSize(), phases: reportPhases }),
    contentType: "application/json",
  });
  expect(reportPhases.at(-1)).toMatchObject({
    name: "class-write-and-readback",
    commands: [{ operation: "class_save_v1", ok: true }],
  });
  expect(reportPhases.flatMap(({ commands }) => commands)).toEqual([
    { operation: "class_save_v1", durationMs: expect.any(Number), ok: true },
  ]);
  const cancellations = measure.phases.flatMap(({ name, cancelledReads }) =>
    cancelledReads.map((read) => ({ phase: name, ...read })),
  );
  // One abandoned capability probe is possible while the account layout
  // unmounts. It is recorded, not counted as a successful backend response.
  expect(cancellations.length).toBeLessThanOrEqual(1);
  for (const cancelled of cancellations) {
    expect(cancelled).toMatchObject({
      phase: "cold-studio",
      operation: "report_get_v1",
      failure: "net::ERR_ABORTED",
    });
    expect(cancelled.httpStatus).toBe(200);
    expect(cancelled.request).toEqual(capabilityRequest);
    expect(
      reportPhases
        .find(({ name }) => name === "cold-studio")
        ?.reads.filter(({ operation, ok }) => operation === "report_get_v1" && ok),
    ).toHaveLength(1);
  }
  expect(measure.phases.flatMap(({ operations }) => operations.filter(({ ok }) => !ok))).toEqual(
    [],
  );
});
