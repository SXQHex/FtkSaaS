import type { Page } from "@playwright/test";
import type { JobState, PlanLimitRejection } from "@ftksaas/api-contracts";
import {
  mockCompletion,
  nativePage,
  nativeMutation,
  metadata,
  uid,
  at,
  completionUrl,
  type NativeRequest,
  type RecordedRequest,
} from "./pro-completion-fixture.js";
import { studioIds as I } from "./studio-fixture.js";
export async function mockReports(
  page: Page,
  options: {
    /** Dosyaları merkezin başka bir kişisi istemiştir. */
    othersExport?: boolean;
    unknownExport?: boolean;
    basicSales?: boolean;
    retention?: "expired" | "deleted";
    ackUnread?: boolean;
    noLimits?: boolean;
    expiredPreview?: boolean;
    exportLimit?: PlanLimitRejection;
  } = {},
) {
  const writes: RecordedRequest[] = [];
  let importKind: "students" | "crm_applications" = "crm_applications";
  let failed = false,
    jobReadFailed = false,
    checksum = "",
    imported = false,
    applied = false,
    applyReleased = false,
    exportStarted = false,
    retryStarted = false;
  let exported: { report?: string; filters?: { detail?: string; interval?: unknown } } = {};
  let exportState: JobState = "succeeded";
  const fileId = uid(51),
    jobId = uid(52),
    previewId = uid(53),
    exportId = uid(54),
    retryId = uid(56);
  const retryJob = {
    id: retryId,
    state: "pending",
    progress_count: 0,
    total_count: 3,
    safe_error_code: null,
    result_reference: null,
  };
  const exportJob = () => {
    const limit =
      exportState === "retry_wait" || exportState === "failed" ? options.exportLimit : undefined;
    return {
      id: exportId,
      state: exportState,
      progress_count: exportState === "succeeded" ? 3 : 1,
      total_count: 3,
      safe_error_code: limit
        ? "PLAN_LIMIT_REACHED"
        : exportState === "failed"
          ? "TEMPORARY_FAILURE"
          : null,
      ...(limit && { plan_limit: limit }),
      result_reference: exportState === "succeeded" ? { type: "files", id: uid(55) } : null,
    };
  };
  const rows = [
    {
      row_number: 1,
      state: "valid",
      error_code: null,
      created_references: [],
      source_key: "synthetic-1",
      student_preview: {
        display_name: "Birinci sentetik",
        contacts: [{ kind: "phone", value: "+905550000001" }],
        warnings: [],
      },
      application: {
        intake: {
          display_name: "Birinci sentetik",
          phone: "+905550000001",
          email: null,
          interest: "Tango",
          message: "",
          partner_name: "",
          mode: "",
          consents: [],
        },
        source: {
          channel: "legacy_import",
          form_key: "legacy_import",
          source_namespace: "e2e-source",
          source_key: "synthetic-1",
          file_checksum: "a".repeat(64),
          import_job_id: jobId,
          row_number: 1,
          source_url: null,
        },
        phone_matches: [],
        phone_matches_truncated: false,
        email_matches: [],
        email_matches_truncated: false,
      },
    },
    {
      row_number: 2,
      state: "valid",
      error_code: null,
      created_references: [],
      source_key: "synthetic-2",
      student_preview: {
        display_name: "İkinci sentetik",
        contacts: [{ kind: "phone", value: "+905550000002" }],
        warnings: [],
      },
      application: null,
    },
    {
      row_number: 3,
      state: "invalid",
      error_code: "VALIDATION_FAILED",
      created_references: [],
      source_key: "synthetic-3",
      student_preview: { display_name: "Hatalı sentetik", contacts: [], warnings: [] },
      application: null,
      field_errors: ["phone"],
    },
  ];
  const preview = {
    id: previewId,
    token: "synthetic",
    scope_hash: "synthetic",
    dependencies: { versions: [] },
    effects: [],
    blockers: [],
    expires_at: options.expiredPreview ? "2020-01-01T00:00:00Z" : "2099-01-01T00:00:00Z",
    import_summary: {
      total_rows: 3,
      valid_rows: 2,
      invalid_rows: 1,
      new_people: 0,
      replayed_rows: 0,
      opening_credits: 0,
      existing_negative_credits: 0,
      opening_debt_totals: [],
      original_credit_basis_totals: [],
      import_kind: "crm_applications",
      new_applications: 2,
    },
  };
  const f = await mockCompletion(page, async ({ op, r, send, abort, fail }) => {
    if (op === "leads_list_v1" && r.include_pipeline) {
      await send({
        ...nativePage([]),
        pipeline_catalog: {
          stages: [
            { key: "review", name: "İncelemede", kind: "open" },
            { key: "won", name: "Üye oldu", kind: "won" },
            { key: "lost", name: "Kaybedildi", kind: "lost" },
          ],
          tags: [],
          loss_reasons: [],
        },
      });
    }
    if (op === "report_get_v1") {
      if (options.basicSales && r.filters.detail === "weekly_sales")
        return fail("PLAN_FEATURE_UNAVAILABLE");
      const key = r.report;
      let entries: NativeRequest[] = [],
        totals: NativeRequest[] = [];
      if (key === "sales") {
        const product = r.filters.breakdown === "product";
        entries = [
          {
            group_key: product ? `gross_sales:${uid(60)}` : "gross_sales:2026-11-09",
            center_id: I.center,
            currency: "TRY",
            count: 2,
            amount_minor: "9007199254740993",
            ...(product
              ? { product_version_id: uid(60), product_name: "Değişmez paket adı" }
              : { period_start: "2026-11-09" }),
          },
          {
            group_key: product ? `gross_sales:${uid(60)}` : "gross_sales:2026-11-09",
            center_id: I.center,
            currency: "EUR",
            count: 1,
            amount_minor: "1200",
            ...(product
              ? { product_version_id: uid(60), product_name: "Değişmez paket adı" }
              : { period_start: "2026-11-09" }),
          },
        ];
        if (r.filters.detail === "weekly_sales") {
          entries = entries.map((row) => ({ ...row, group_key: "package_sales" }));
          entries.push({
            group_key: "event_registrations",
            center_id: I.center,
            currency: "TRY",
            period_start: "2026-11-09",
            count: 9,
            amount_minor: "405000",
          });
        }
        totals = entries.map((row) => ({
          group_key: row.group_key,
          currency: row.currency,
          count: row.count,
          amount_minor: row.amount_minor,
        }));
      } else if (r.filters.detail === "debtors") {
        entries = [
          {
            group_key: "debtors",
            center_id: I.center,
            person_id: I.instructor,
            display_name: "Sentetik tahsilat kişisi",
            currency: "TRY",
            amount_minor: "3000",
            last_payment_at: "2026-11-12T22:30:00Z",
            credits: 3,
            timed_count: 1,
          },
        ];
        totals = [{ group_key: "debtors", currency: "TRY", count: 1, amount_minor: "3000" }];
      } else if (r.filters.detail === "instructors") {
        entries = [
          {
            group_key: "instructor_revenue",
            person_id: I.instructor,
            display_name: "Native eğitmen",
            center_id: I.center,
            currency: "TRY",
            session_count: 1,
            count: 9,
            amount_minor: "225000",
          },
          {
            group_key: "unallocated",
            center_id: I.center,
            currency: "TRY",
            session_count: 1,
            count: 2,
            amount_minor: "30000",
          },
          {
            group_key: "unpriced",
            center_id: I.center,
            currency: null,
            session_count: 1,
            count: 1,
            amount_minor: null,
          },
        ];
        totals = entries.map(({ group_key, currency, count, amount_minor }) => ({
          group_key,
          currency,
          count,
          amount_minor,
        }));
      } else if (r.filters.detail === "attendance") {
        entries = [
          {
            group_key: "attendance",
            session_id: I.lesson,
            center_id: I.center,
            discipline_id: uid(15),
            class_id: uid(16),
            session_name: "Native ders",
            count: 9,
            basis_count: 12,
            ratio_bps: 7500,
          },
        ];
        totals = [{ group_key: "attendance", count: 9, basis_count: 12, ratio_bps: 7500 }];
      } else if (key === "session_metrics") {
        entries = [
          {
            group_key: "occupancy",
            center_id: I.center,
            session_id: I.lesson,
            session_name: "Native ders",
            count: 12,
            basis_count: 20,
            ratio_bps: 6000,
          },
          {
            group_key: "closed_attendance",
            center_id: I.center,
            session_id: I.lesson,
            session_name: "Native ders",
            count: 1,
            basis_count: 1,
            ratio_bps: 10000,
          },
        ];
        totals = entries.map((row) => ({
          group_key: row.group_key,
          currency: null,
          count: row.count,
          basis_count: row.basis_count,
          ratio_bps: row.ratio_bps,
          amount_minor: null,
        }));
      } else if (key === "collection_breakdown") {
        entries = [
          {
            group_key: "collections",
            center_id: I.center,
            person_id: I.instructor,
            display_name: "Sentetik tahsilat kişisi",
            product_version_id: r.filters.breakdown === "product" ? uid(60) : null,
            product_name: r.filters.breakdown === "product" ? "Değişmez paket adı" : null,
            currency: "TRY",
            count: 1,
            amount_minor: "15000",
          },
        ];
        totals = [{ group_key: "collections", currency: "TRY", count: 1, amount_minor: "15000" }];
      } else if (key === "instructor_balances") {
        entries = [
          ...[
            ["earning_accrual", "10000"],
            ["instructor_paid", "4000"],
            ["instructor_remaining", "6000"],
            ["instructor_overpaid", "0"],
          ].map(([group_key, amount_minor]) => ({
            group_key,
            center_id: I.center,
            person_id: I.instructor,
            display_name: "Native eğitmen",
            currency: "TRY",
            count: 1,
            amount_minor,
          })),
          {
            group_key: "closed_sessions",
            center_id: I.center,
            person_id: I.instructor,
            display_name: "Native eğitmen",
            count: 1,
          },
        ];
        totals = entries.map((row) => ({
          group_key: row.group_key,
          currency: "currency" in row ? row.currency : null,
          count: row.count,
          amount_minor: "amount_minor" in row ? row.amount_minor : null,
        }));
      } else if (key === "crm_conversion") {
        entries = [
          {
            group_key: "crm_conversion",
            center_id: I.center,
            count: 2,
            basis_count: 5,
            ratio_bps: 4000,
          },
        ];
        totals = [{ group_key: "crm_conversion", currency: null, count: 2, amount_minor: null }];
      }
      await send({
        report_kind: key,
        as_of: at,
        filters: r.filters,
        rows: nativePage(entries),
        totals,
        ...(key === "crm_conversion" && r.include_crm_funnel
          ? {
              crm_funnel: {
                cohort_count: 5,
                converted_count: 2,
                stages: [{ stage_key: "review", count: 3 }],
                sources: [
                  { source: "referral", count: 3, converted_count: 2 },
                  { source: "web", count: 2, converted_count: 0 },
                ],
              },
            }
          : {}),
      });
    }
    if (op === "finance_directory_get_v1")
      await send({
        view: r.view,
        items:
          r.view === "debts"
            ? [
                {
                  id: uid(911),
                  entity: { id: uid(911), type: "debts" },
                  person_id: I.instructor,
                  display_name: "Sentetik tahsilat kişisi",
                  created_at: at,
                  occurred_at: at,
                  version: 1,
                  kind: "debt",
                  amount_minor: "3000",
                  currency: "TRY",
                  source_sale_id: uid(910),
                  product_name: "Değişmez paket adı",
                  method: null,
                  due_at: null,
                },
              ]
            : [],
        as_of: at,
        next_cursor: null,
        totals: [
          {
            currency: "TRY",
            sales_minor: "10000",
            collections_minor: "15000",
            refunds_minor: "0",
            debt_minor: "3000",
            credit_minor: "2000",
            debt_people: 1,
            credit_people: 1,
          },
        ],
      });
    if (op === "tracking_directory_get_v1")
      await send({
        items: options.othersExport
          ? (["succeeded", "failed"] as const).map((state, index) => ({
              ...exportJob(),
              kind: "job",
              id: `${exportId.slice(0, -2)}e${index}`,
              state,
              retry_mode: state === "failed" ? "report_export" : "none",
              created_at: at,
              operation: "report_build_v1",
              expires_at: null,
              next_attempt_at: null,
              own: false,
              actor_display: "Elif K.",
              actor_state: "active",
              can_apply: false,
              can_retry: false,
            }))
          : exportStarted
            ? [
                {
                  kind: "job",
                  ...exportJob(),
                  report_file: {
                    report_kind: exported.report,
                    detail: exported.filters?.detail ?? null,
                    interval: exported.filters?.interval,
                    currency: null,
                    deleted_at: options.retention === "deleted" ? "2026-11-25T15:30:00Z" : null,
                    ready_at: exportState === "succeeded" ? at : null,
                    filename: exportState === "succeeded" ? `report-${exportId}.csv` : null,
                    expires_at: exportState === "succeeded" ? "2026-11-24T12:00:00Z" : null,
                    exported_rows:
                      exportState === "succeeded"
                        ? options.basicSales || exported.filters?.detail === "debtors"
                          ? 2
                          : 4
                        : null,
                    skipped_rows: exportState === "succeeded" ? 0 : null,
                  },
                  created_at: at,
                  operation: "report_build_v1",
                  expires_at: null,
                  next_attempt_at: exportState === "retry_wait" ? "2026-11-16T13:00:00Z" : null,
                },
                ...(retryStarted
                  ? [
                      {
                        ...retryJob,
                        kind: "job",
                        created_at: at,
                        operation: "report_build_v1",
                        expires_at: null,
                        next_attempt_at: null,
                      },
                    ]
                  : []),
              ]
            : [],
        as_of: options.retention ? "2026-11-26T12:00:00Z" : at,
        next_cursor: null,
        summary: {
          total: Number(exportStarted) + Number(retryStarted),
          previews: 0,
          operations: 0,
          jobs: Number(exportStarted) + Number(retryStarted),
          attention: 0,
          running: 0,
          retry: 0,
          completed: exportStarted ? 1 : 0,
          automation_runs: 0,
          needs_attention: {
            total: Number(retryStarted),
            previews: 0,
            partial_imports: 0,
            report_retries: Number(retryStarted),
            automation_runs: 0,
          },
        },
      });
    if (op === "import_directory_get_v1")
      await send({
        items: imported
          ? [
              {
                job_id: jobId,
                created_at: at,
                state: applied && !applyReleased ? "pending" : "succeeded",
                phase: applied ? "apply" : "preview",
                progress_count: applied
                  ? applyReleased
                    ? importKind === "students"
                      ? 2
                      : 1
                    : 0
                  : 3,
                total_count: applied ? (importKind === "students" ? 2 : 1) : 3,
                preview_id: previewId,
                safe_error_code: null,
                kind: importKind,
              },
            ]
          : [],
        as_of: at,
        next_cursor: null,
        limits: options.noLimits ? null : { max_bytes: 4096, max_rows: 50 },
      });
    if (op === "report_export_start_v1") {
      writes.push({ op, r });
      if (r.retry_job_id) {
        retryStarted = true;
        await send({ job_id: retryId, state: "pending" });
      } else if (options.unknownExport && !failed) {
        failed = true;
        await abort();
      } else {
        exported = { report: r.report, filters: r.filters };
        exportStarted = true;
        await send({ job_id: exportId, state: "pending" });
      }
    }
    if (op === "job_status_get_v1") {
      if (r.job_id === exportId) {
        if (options.ackUnread && !jobReadFailed) {
          jobReadFailed = true;
          await abort();
        } else await send(exportJob());
      } else if (r.job_id === retryId) await send(retryJob);
      else
        await send({
          id: jobId,
          state: applied && !applyReleased ? "pending" : "succeeded",
          progress_count: applied ? (applyReleased ? (importKind === "students" ? 2 : 1) : 0) : 3,
          total_count: applied ? (importKind === "students" ? 2 : 1) : 3,
          result_reference: applied
            ? applyReleased
              ? { type: "import_jobs", id: jobId }
              : null
            : { type: "previews", id: previewId },
          safe_error_code: null,
        });
    }
    if (op === "report_file_get_v1") {
      await send({
        file_id: uid(55),
        download_path: "/functions/v1/backend-v1/report_file_get_v1?download=csv",
        expires_at: "2099-01-01T00:00:00Z",
      });
    }
    if (op === "import_upload_prepare_v1") {
      writes.push({ op, r });
      checksum = r.checksum;
      await send({
        file_id: fileId,
        upload_url: `/storage/v1/object/upload/sign/ftksaas-imports/${I.org}/${fileId}?token=synthetic`,
        expires_at: "2099-01-01T00:00:00Z",
        allowed_mime: ["text/csv"],
        max_bytes: 4096,
      });
    }
    if (op === "file_upload_complete_v1") {
      writes.push({ op, r });
      await send(nativeMutation(fileId));
    }
    if (op === "management_state_get_v1" && r.operation === "file_upload_complete_v1")
      await send(
        nativePage([
          metadata(r.operation, "files", fileId, { file_id: fileId, checksum }, 1, "ready"),
        ]),
      );
    if (op === "import_preview_v1") {
      writes.push({ op, r });
      imported = true;
      if (!r.mapping.kind) throw Error("IMPORT_KIND_MISSING");
      importKind = r.mapping.kind;
      if (importKind === "students")
        Object.assign(preview.import_summary, {
          import_kind: "students",
          new_people: 2,
          new_applications: 0,
          opening_credits: 5,
          opening_debt_totals: [{ currency: "TRY", amount_minor: "12500" }],
          original_credit_basis_totals: [{ currency: "TRY", amount_minor: "25000" }],
        });
      await send({ job_id: jobId, state: "pending" });
    }
    if (op === "preview_get_v1") await send(preview);
    if (op === "import_rows_list_v1") {
      const actual = rows.map((row) => ({
        ...row,
        state:
          applied &&
          applyReleased &&
          (row.row_number === 2 || (importKind === "students" && row.row_number === 1))
            ? "applied"
            : row.state,
        ...(importKind === "students"
          ? {
              application: null,
              created_references:
                applied && applyReleased && row.row_number <= 2
                  ? [{ type: "people", id: uid(200 + row.row_number) }]
                  : [],
            }
          : {}),
      }));
      const selected = r.state
        ? actual.filter((row) => row.state === r.state)
        : r.page.cursor
          ? actual.slice(1)
          : actual.slice(0, 1);
      const applySummary =
        r.include_apply_summary && applied && applyReleased
          ? {
              total_rows: rows.length,
              applied_rows: actual.filter((row) => row.state === "applied").length,
              skipped_rows: actual.filter((row) => row.state !== "applied").length,
              failed_rows: 0,
              replayed_rows: 0,
            }
          : undefined;
      await send({
        ...nativePage(selected, r.state || r.page.cursor ? null : "rows-next"),
        ...(applySummary ? { apply_summary: applySummary } : {}),
      });
    }
    if (op === "import_apply_v1") {
      writes.push({ op, r });
      applied = true;
      await send({
        job_id: jobId,
        state: "pending",
        ...(r.selected_row_numbers ? { selected_rows_count: r.selected_row_numbers.length } : {}),
      });
    }
    if (op === "operation_status_get_v1")
      await send({
        operation: r.operation,
        key: r.key,
        status: "succeeded",
        result_reference: {
          type: r.operation === "report_export_start_v1" ? "report_jobs" : "import_jobs",
          id: r.operation === "report_export_start_v1" ? exportId : jobId,
        },
        result_available: true,
      });
  });
  await page.route("**/storage/v1/object/upload/sign/ftksaas-imports/**", (route) =>
    route.fulfill({ status: 200, json: { Key: "synthetic" } }),
  );
  // The download stays an authenticated Edge POST; the fixture models its binary branch separately.
  await page.route("**/functions/v1/backend-v1/report_file_get_v1?download=csv", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/csv; charset=utf-8",
      body: options.basicSales
        ? 'group_key,display_name,product_name,period_start,currency,count,amount_minor\r\n"gross_sales:2026-11-09","","","2026-11-09","TRY","2","9007199254740993"\r\n"gross_sales:2026-11-09","","","2026-11-09","EUR","1","1200"\r\n'
        : `group_key,center_id,period_start,currency,count,amount_minor,basis_count,ratio_bps\r\n"event_registrations","${I.center}","2026-11-09","TRY","9","405000","",""\r\n"occupancy","${I.center}","2026-11-09","","12","","20","6000"\r\n"package_sales","${I.center}","2026-11-09","EUR","1","1200","",""\r\n"package_sales","${I.center}","2026-11-09","TRY","2","9007199254740993","",""\r\n`,
    }),
  );
  await page.goto(completionUrl("reports"));
  return {
    ...f,
    writes,
    jobId,
    exportId,
    retryId,
    setExportState: (state: JobState) => {
      exportState = state;
    },
    releaseApply: () => {
      if (applied && !applyReleased && importKind === "students") {
        for (const row of rows.slice(0, 2))
          f.studio.people.push({
            ...structuredClone(f.studio.people[0]!),
            id: uid(200 + row.row_number),
            display_name: row.student_preview.display_name,
            version: 1,
            relationships: [{ center_id: I.center, kind: "student", state: "active" }],
            discipline_relationships: [],
          });
      }
      applyReleased = true;
    },
  };
}
