import { useDisplayDateTimeFormat } from "../lib/display-time-zone";
import { useForm, useStore } from "@tanstack/react-form";
import { z } from "zod";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button, LinkButton } from "@ftksaas/ui/components/button";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@ftksaas/ui/components/pagination";
import { BackendError } from "../lib/backend";
import type { ClientScope } from "../lib/scoped-backend";
import type { PersonSummary, PersonView } from "@ftksaas/api-contracts";
import { MergePairPicker } from "./merge-pair-picker";
import {
  MergeView,
  type MergeDetail,
  type MergeComparisonField,
  type MergeFilter,
} from "./merge-view";
import { peopleRow } from "../features/people/people-summary";
import {
  readMergeDirectory,
  readMergeHistory,
  type MergeHistoryCursor,
} from "../features/people/merge-directory";
import { invalidateMergeViews } from "../features/people/merge-query";
import { useCompletion } from "../lib/completion-notice";
import { readMergeEvidence } from "../features/people/merge-evidence";
import { useMergeCommand } from "../features/people/use-merge-command";
import {
  readMergePair,
  previewMerge,
  readMergeApprovals,
  readMergeApprovalPair,
  mergeApplyIntent,
  mergeApprovalIntent,
  type MergeSnapshot,
} from "../features/people/merge";

type Approval = Awaited<ReturnType<typeof readMergeApprovalPair>>;
type MergeCursor = string | MergeHistoryCursor | undefined;
type Review = Awaited<ReturnType<typeof readMergeDirectory>>["items"][number];
export function MergeContent({
  scope,
  timezone,
  onLockChange,
}: {
  scope: ClientScope;
  timezone?: string;
  onLockChange: (locked: boolean) => void;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation();
  const router = useRouter();
  const navigate = useNavigate({ from: "/o/$orgId/c/$centerId/people/merge" });
  const { status, mode } = useSearch({ from: "/o/$orgId/c/$centerId/people_/merge" });
  const filter: MergeFilter = status ?? "pending";

  const queries = useQueryClient();
  const [records, setRecords] = useState<[PersonSummary | null, PersonSummary | null]>([
    null,
    null,
  ]);
  const [pair, setPair] = useState<[PersonView, PersonView]>();
  const [kept, setKept] = useState<"0" | "1">("0");
  const [preview, setPreview] = useState<MergeSnapshot>();
  const [approval, setApproval] = useState<Approval>();
  const [history, setHistory] = useState<Review>();
  const [selectedId, setSelectedId] = useState<string>();
  const reasonSchema = z.string().trim().min(1).max(2000);
  const form = useForm({
    defaultValues: { reason: "", reviewed: false },
    validators: { onSubmit: z.object({ reason: reasonSchema, reviewed: z.literal(true) }) },
    onSubmit: async () => {
      await apply();
    },
  });
  const { reason, reviewed } = useStore(form.store, (state) => state.values);
  const [reasonError, setReasonError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [cursors, setCursors] = useState<MergeCursor[]>([undefined]);
  const [page, setPage] = useState(0);
  const actionLock = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const readDirectoryPage = async (
    cursor?: MergeCursor,
    context?: Parameters<typeof readMergeDirectory>[5],
  ) => {
    if (filter === "approvals")
      return {
        kind: "approvals" as const,
        ...(await readMergeApprovals(
          scope,
          typeof cursor === "string" ? cursor : undefined,
          context,
        )),
      };
    if (filter === "completed")
      return {
        kind: "reviews" as const,
        ...(await readMergeHistory(
          scope,
          typeof cursor === "object" ? cursor : undefined,
          context,
        )),
      };
    const result = await readMergeDirectory(
      scope,
      "suggested",
      "",
      typeof cursor === "string" ? cursor : undefined,
      undefined,
      context,
    );
    return {
      kind: "reviews" as const,
      items: result.items,
      next_cursor: result.next_cursor,
      pending: result.summary.filtered,
    };
  };
  const directoryKey = (cursor?: MergeCursor) =>
    ["merge-directory", scope.accountId, scope.orgId, scope.centerId, filter, "", cursor] as const;
  const directory = useQuery({
    queryKey: directoryKey(cursors[page]),
    queryFn: async (context) => {
      try {
        return await readDirectoryPage(cursors[page], context);
      } catch (error) {
        if (accessLost(error, context.queryKey)) command.abandon();
        throw error;
      }
    },
    retry: false,
    // Reuse a confirmed native first-page readback after returning from page two.
    staleTime: 5_000,
  });
  const accessLost = useCallback(
    (error: unknown, preserveQuery?: readonly unknown[]) => {
      const code =
        error instanceof BackendError
          ? error.code
          : error instanceof Error
            ? error.message
            : undefined;
      if (
        !code ||
        !["AUTH_REQUIRED", "SESSION_REVOKED", "ACCOUNT_CHANGED", "FORBIDDEN"].includes(code)
      )
        return false;
      setPair(undefined);
      setPreview(undefined);
      setApproval(undefined);
      setHistory(undefined);
      setRecords([null, null]);
      form.setFieldValue("reason", "");
      for (const key of ["merge-directory", "merge-people", "merge-evidence"])
        queries.removeQueries({
          queryKey: [key, scope.accountId, scope.orgId, scope.centerId],
          predicate: (query) =>
            !preserveQuery || JSON.stringify(query.queryKey) !== JSON.stringify(preserveQuery),
        });
      void router.invalidate();
      return true;
    },
    [form, queries, router, scope.accountId, scope.orgId, scope.centerId],
  );
  const command = useMergeCommand({
    onAccessLost: accessLost,
    onRefresh: async (intent, assertCurrent) => {
      await invalidateMergeViews(
        queries,
        intent.scope,
        intent.kind === "apply" && intent.decision === "merge",
      );
      assertCurrent();
      // A merge can remove or reorder the old server cursor. Read the visible
      // filter's first page, not the previously selected continuation page.
      await queries.fetchQuery({
        queryKey: directoryKey(),
        queryFn: () => readDirectoryPage(),
        staleTime: 0,
        retry: false,
      });
      assertCurrent();
      setCursors([undefined]);
      setPage(0);
    },
  });
  const evidence = useQuery({
    queryKey: [
      "merge-evidence",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      pair?.map((person) => [person.id, person.version, person.display_name]),
    ],
    queryFn: pair
      ? async (context) => {
          try {
            return await readMergeEvidence(scope, pair, context);
          } catch (error) {
            if (accessLost(error, context.queryKey)) command.abandon();
            throw error;
          }
        }
      : skipToken,
    retry: false,
  });
  const locked = busy || command.locked;
  const completedText =
    command.state !== "saved"
      ? undefined
      : approval
        ? t(($) => $.peopleMerge.result.approved)
        : preview?.decision === "not_duplicate"
          ? t(($) => $.peopleMerge.result.notDuplicate)
          : t(($) => $.peopleMerge.result.merged);
  useCompletion(completedText);
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  useEffect(() => {
    if (!locked && reasonError) document.getElementById("merge-reason")?.focus();
    else if (!busy && command.state !== "ready")
      document.getElementById(command.state === "saved" ? "merge-result" : "merge-notice")?.focus();
  }, [busy, locked, reasonError, command.state]);
  function clearSelection() {
    setPair(undefined);
    setPreview(undefined);
    setApproval(undefined);
    setHistory(undefined);
    setSelectedId(undefined);
    form.setFieldValue("reason", "");
    form.setFieldValue("reviewed", false);
    setReasonError(undefined);
    setNotice(undefined);
    command.reset();
  }
  async function compare(sourceId?: string, targetId?: string, id?: string) {
    if (locked || actionLock.current) return;
    const source = sourceId ?? records[1]?.id,
      target = targetId ?? records[0]?.id;
    if (!source || !target || source === target) return;
    actionLock.current = true;
    setBusy(true);
    clearSelection();
    setSelectedId(id);
    try {
      const result = await readMergePair(scope, source, target);
      if (!mounted.current) return;
      setPair([result.target, result.source]);
      setKept("0");
    } catch (error) {
      if (mounted.current && !accessLost(error)) setNotice(t(($) => $.peopleMerge.readError));
    } finally {
      actionLock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function loadPreview(decision: "merge" | "not_duplicate" = "merge") {
    if (!pair || locked || approval || history || actionLock.current) return;
    if (!reasonSchema.safeParse(reason).success) {
      setReasonError(t(($) => $.peopleMerge.reasonRequired));
      return;
    }
    actionLock.current = true;
    setBusy(true);
    command.reset();
    setPreview(undefined);
    form.setFieldValue("reviewed", false);
    setNotice(undefined);
    setReasonError(undefined);
    try {
      const result = await previewMerge(
        scope,
        pair[kept === "0" ? 1 : 0].id,
        pair[kept === "0" ? 0 : 1].id,
        reason,
        decision,
      );
      if (!mounted.current) return;
      setPair(kept === "0" ? [result.target, result.source] : [result.source, result.target]);
      setPreview(result);
      setNotice(
        decision === "merge"
          ? t(($) => $.peopleMerge.previewLoaded)
          : t(($) => $.peopleMerge.notDuplicatePreview),
      );
    } catch (error) {
      if (mounted.current && !accessLost(error)) setNotice(t(($) => $.peopleMerge.previewFailed));
    } finally {
      actionLock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function inspect(id: string) {
    if (locked || actionLock.current || !directory.data) return;
    if (directory.data.kind === "reviews") {
      const row = directory.data.items.find((x) => x.id === id);
      if (!row) return;
      if (row.state === "suggested") {
        await compare(row.source.id, row.target.id, row.id);
        return;
      }
      clearSelection();
      setSelectedId(id);
      setHistory(row);
      return;
    }
    actionLock.current = true;
    setBusy(true);
    clearSelection();
    setSelectedId(id);
    try {
      const result = await readMergeApprovalPair(scope, id);
      if (!mounted.current) return;
      setApproval(result);
      setPair([result.target, result.source]);
      setKept("0");
      form.setFieldValue("reason", result.approval.reason ?? t(($) => $.peopleMerge.unknown));
    } catch (error) {
      if (mounted.current && !accessLost(error)) setNotice(t(($) => $.peopleMerge.previewFailed));
    } finally {
      actionLock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  const startInspection = useEffectEvent((id: string) => {
    void inspect(id);
  });
  const firstId =
    directory.data?.kind === "reviews"
      ? directory.data.items[0]?.id
      : directory.data?.items[0]?.preview.id;
  useEffect(() => {
    if (
      !mode &&
      !directory.isError &&
      !selectedId &&
      !pair &&
      !locked &&
      !notice &&
      command.state === "ready" &&
      firstId
    ) {
      const frame = requestAnimationFrame(() => startInspection(firstId));
      return () => cancelAnimationFrame(frame);
    }
  }, [firstId, mode, selectedId, pair, locked, notice, command.state, directory.isError]);

  // Intent creation checks expiry at the explicit click, before any writer.
  const canApply =
    reviewed &&
    !locked &&
    command.state === "ready" &&
    Boolean(
      approval
        ? approval.approval.required_approvals.some(
            (x) => x.center_id === scope.centerId && !x.approved,
          )
        : preview && preview.reason === reason.trim() && !preview.preview.blockers.length,
    );
  async function apply() {
    if (!canApply) return;
    try {
      await command.start(
        approval ? mergeApprovalIntent(scope, approval.approval) : mergeApplyIntent(preview!),
      );
    } catch (error) {
      if (!accessLost(error)) setNotice(t(($) => $.peopleMerge.previewFailed));
    }
  }
  const fields: MergeComparisonField[] = [
    "name",
    "email",
    "phone",
    "account",
    "createdBy",
    "status",
    "rights",
    "reservations",
    "payments",
    "debt",
    "documents",
  ];
  const creationDate = timezone
    ? displayDateTime("tr-TR", {
        timeZone: timezone,
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : undefined;
  function cell(person: PersonView, field: MergeComparisonField): string | null {
    const summary = peopleRow(person, scope.centerId, t);
    const recordEvidence = evidence.isError ? undefined : evidence.data?.[person.id];
    if (field === "createdBy") {
      const creator = recordEvidence?.creator;
      return creator && creationDate
        ? t(($) => $.peopleMerge.creatorWithDate, {
            name: creator.actor_display,
            date: creationDate.format(new Date(creator.created_at)),
          })
        : null;
    }
    if (field === "rights") {
      if (!recordEvidence?.packages?.length) return summary.entitlement?.label ?? null;
      return recordEvidence.packages
        .map((right) => {
          const name = right.name ?? t(($) => $.peopleMerge.packageNameUnavailable);
          if (right.state !== "active")
            return `${name} · ${t(($) => $.memberProfile.rightStates[right.state])}`;
          return right.kind === "credits"
            ? t(($) => $.people.rowSummary.packageRemaining, { name, count: right.available })
            : name;
        })
        .join("\n");
    }
    if (field === "debt") return summary.debt;
    if (field === "reservations" || field === "payments") {
      const count = recordEvidence?.[field];
      return count == null ? null : t(($) => $.peopleMerge.recordCount, { count });
    }
    if (field === "documents") {
      const status = recordEvidence?.documents;
      return status ? t(($) => $.peopleMerge.documentStatus[status]) : null;
    }
    if (field === "name") return person.display_name;
    if (field === "account" && person.field_policy?.display_name.source === "account_profile")
      return t(($) => $.peopleMerge.accountLinked);
    if ((field === "email" || field === "phone") && person.contacts)
      return (
        person.contacts
          ?.filter((contact) => contact.kind === (field === "email" ? "email" : "phone"))
          .map((contact) => contact.value)
          .join(", ") || t(($) => $.peopleMerge.none)
      );
    if (field === "status") {
      const states = new Set(
        person.relationships
          .filter((item) => item.center_id === scope.centerId && item.kind === "student")
          .map((item) => item.state),
      );
      if (states.size === 1)
        return states.has("active")
          ? t(($) => $.people.states.active)
          : t(($) => $.people.states.inactive);
    }
    return null;
  }
  const notDuplicate = preview?.decision === "not_duplicate";
  const transferDirection = t(($) => $.peopleMerge.impact.transferDirection, {
    from: kept === "0" ? 2 : 1,
    to: kept === "0" ? 1 : 2,
  });
  const currentReview =
    directory.data?.kind === "reviews"
      ? directory.data.items.find((row) => row.id === selectedId)
      : undefined;
  const matchReason = (row: Review) =>
    row.matching_kinds
      .map((kind) =>
        kind === "email"
          ? t(($) => $.peopleMerge.matchingEmail)
          : t(($) => $.peopleMerge.matchingPhone),
      )
      .join(" · ");
  const recordDescription = (person: PersonView) =>
    person.field_policy?.display_name.source === "account_profile"
      ? t(($) => $.peopleMerge.accountKnown)
      : t(($) => $.peopleMerge.accountUnknown);

  const profileLink = (personId: string) => (
    <LinkButton
      href={
        router.buildLocation({
          to: "/o/$orgId/c/$centerId/people/$personId",
          params: { orgId: scope.orgId, centerId: scope.centerId, personId },
        }).href
      }
      variant="outline-subtle"
      size="sm"
    >
      {t(($) => $.peopleMerge.openProfile)}
    </LinkButton>
  );
  const detail: MergeDetail | undefined = directory.isError
    ? undefined
    : history
      ? {
          id: history.id,
          title: t(($) => $.peopleMerge.pairDetail),
          description: `${history.source.display_name} · ${history.target.display_name}`,
          records: [
            { name: history.target.display_name, description: history.target.display_name },
            { name: history.source.display_name, description: history.source.display_name },
          ],
          comparison: [],
          effects: [],
          blockers: [],
          completed: true,
          profileAction: history.state === "completed" ? profileLink(history.target.id) : undefined,
          notice: [
            history.state === "completed"
              ? t(($) => $.peopleMerge.completed)
              : t(($) => $.peopleMerge.filters.not_duplicate),
            history.source.display_name,
            history.target.display_name,
            `${t(($) => $.peopleMerge.recordedReason)}: ${history.reason ?? t(($) => $.peopleMerge.unknown)}`,
            `${t(($) => $.peopleMerge.recordedDate)}: ${history.recorded_at ? displayDateTime("tr-TR", { dateStyle: "short", timeStyle: "short", timeZone: "UTC" }).format(new Date(history.recorded_at)) : t(($) => $.peopleMerge.unknown)}`,
          ].join(" · "),
        }
      : pair
        ? {
            id: selectedId ?? "selected-pair",
            title: t(($) => $.peopleMerge.pairHeading, { name: pair[0].display_name }),
            description: approval
              ? t(($) => $.peopleMerge.approvalInspect)
              : currentReview
                ? t(($) => $.peopleMerge.chooseMatched, { match: matchReason(currentReview) })
                : t(($) => $.peopleMerge.chooseKept),
            records: [
              { name: pair[0].display_name, description: recordDescription(pair[0]) },
              { name: pair[1].display_name, description: recordDescription(pair[1]) },
            ],
            comparison: fields.map((field) => ({
              field,
              values: [cell(pair[0], field), cell(pair[1], field)],
            })),
            effects: notDuplicate
              ? [
                  {
                    label: t(($) => $.peopleMerge.decisionEffect),
                    value: t(($) => $.peopleMerge.notDuplicateEffect),
                    description: t(($) => $.peopleMerge.notDuplicateHint),
                  },
                ]
              : [
                  {
                    label: t(($) => $.peopleMerge.impact.rows.rights),
                    value: transferDirection,
                    description: t(($) => $.peopleMerge.impact.rights),
                  },
                  {
                    label: t(($) => $.peopleMerge.impact.rows.reservations),
                    value: transferDirection,
                    description: t(($) => $.peopleMerge.impact.reservations),
                  },
                  {
                    label: t(($) => $.peopleMerge.impact.rows.payments),
                    value: transferDirection,
                    description: t(($) => $.peopleMerge.impact.payments),
                  },
                  {
                    label: t(($) => $.peopleMerge.impact.rows.documents),
                    value: t(($) => $.peopleMerge.impact.linked),
                    description: t(($) => $.peopleMerge.impact.documents),
                  },
                  {
                    label: t(($) => $.peopleMerge.fields.account),
                    value: t(($) => $.peopleMerge.impact.verified),
                    description: t(($) => $.peopleMerge.impact.account),
                  },
                  {
                    label: t(($) => $.peopleMerge.impact.rows.person),
                    value: t(($) => $.peopleMerge.impact.unchanged),
                    description: t(($) => $.peopleMerge.impact.person),
                  },
                  ...(preview?.decision === "merge" &&
                  preview.preview.merge_summary?.required_approval_center_ids.length
                    ? [
                        {
                          label: t(($) => $.peopleMerge.approvals),
                          value: t(($) => $.peopleMerge.approvalsNeeded, {
                            count:
                              preview.preview.merge_summary.required_approval_center_ids.length,
                          }),
                          description: null,
                        },
                      ]
                    : []),
                ],
            blockers:
              preview?.preview.blockers.map((blocker) =>
                blocker.code === "ACCOUNT_LINK_CONFLICT"
                  ? t(($) => $.peopleMerge.accountConflict)
                  : blocker.code === "RESERVATION_EXISTS"
                    ? t(($) => $.peopleMerge.reservationConflict)
                    : blocker.code === "RESOURCE_CONFLICT"
                      ? t(($) => $.peopleMerge.resourceConflict)
                      : t(($) => $.peopleMerge.blocked),
              ) ?? [],
            completed: command.state === "saved",
            profileAction:
              command.state === "saved" && preview?.decision === "merge"
                ? profileLink(preview.target.id)
                : undefined,
            notice: completedText,
          }
        : undefined;
  const commandNotice =
    command.state === "unknown"
      ? t(($) => $.peopleMerge.unknownWrite)
      : command.state === "saved-unread"
        ? t(($) => $.peopleMerge.savedUnread)
        : command.state === "stale"
          ? t(($) => $.peopleMerge.stale)
          : command.state === "rejected"
            ? t(($) => $.peopleMerge.rejected)
            : command.state === "pending"
              ? t(($) => $.peopleMerge.receiptPending)
              : undefined;
  const pageData = directory.data;
  const items = directory.isError
    ? []
    : pageData?.kind === "reviews"
      ? pageData.items.map((row) => ({
          id: row.id,
          name: row.target.display_name,
          description:
            row.state === "suggested"
              ? matchReason(row)
              : row.state === "completed"
                ? t(($) => $.peopleMerge.merged)
                : t(($) => $.peopleMerge.filters.not_duplicate),
          detail: row.state === "suggested" ? t(($) => $.peopleMerge.pairAccountsUnknown) : null,
        }))
      : (pageData?.items.map((row, index) => ({
          id: row.preview.id,
          name: t(($) => $.peopleMerge.approvalItem, { number: index + 1 }),
          description: t(($) => $.peopleMerge.approvalScope),
          detail: t(($) => $.peopleMerge.expiry, {
            date: displayDateTime("tr-TR", {
              dateStyle: "short",
              timeStyle: "short",
              timeZone: "UTC",
            }).format(new Date(row.expires_at)),
          }),
        })) ?? []);
  return (
    <MergeView
      items={items}
      selectedId={selectedId}
      filter={filter}
      pendingLabel={
        pageData?.kind === "reviews"
          ? t(($) => $.peopleMerge.pendingCount, { count: pageData.pending })
          : pageData
            ? t(($) => $.peopleMerge.approvalPage, { count: pageData.items.length })
            : null
      }
      detail={detail}
      keptRecord={kept}
      reason={reason}
      reviewed={reviewed}
      reasonError={reasonError}
      state={directory.isPending ? "loading" : directory.isError ? "error" : "ready"}
      locked={locked}
      applying={command.busy}
      canApply={canApply}
      hasPreview={Boolean(preview || approval)}
      scope={scope}
      onSelect={(id) => {
        void inspect(id);
      }}
      onFilter={(value) => {
        if (locked || value === filter) return;
        void navigate({
          search: { status: value === "pending" ? undefined : value },
          replace: true,
          resetScroll: false,
        });
      }}
      onKeep={
        !approval
          ? (value) => {
              setKept(value);
              setPreview(undefined);
              form.setFieldValue("reviewed", false);
              setNotice(undefined);
              command.reset();
            }
          : undefined
      }
      onReason={
        !approval
          ? (value) => {
              form.setFieldValue("reason", value);
              setReasonError(undefined);
              setPreview(undefined);
              form.setFieldValue("reviewed", false);
              setNotice(undefined);
              command.reset();
            }
          : undefined
      }
      onReviewed={(value) => {
        if (!value || preview || approval) form.setFieldValue("reviewed", value);
        else void loadPreview();
      }}
      onReasonBlur={
        pair && !approval && !history && !preview && reason.trim()
          ? () => {
              void loadPreview();
            }
          : undefined
      }
      onRetryPreview={
        pair && !approval && !history && notice === t(($) => $.peopleMerge.previewFailed)
          ? () => {
              void loadPreview();
            }
          : undefined
      }
      onDismiss={
        pair && !approval && !history
          ? () => {
              void loadPreview("not_duplicate");
            }
          : undefined
      }
      onApply={() => {
        void form.handleSubmit();
      }}
      applyLabel={
        approval
          ? t(($) => $.peopleMerge.approve)
          : notDuplicate
            ? t(($) => $.peopleMerge.notDuplicateApply)
            : undefined
      }
      reviewHint={
        approval
          ? t(($) => $.peopleMerge.approvalInspect)
          : notDuplicate
            ? t(($) => $.peopleMerge.notDuplicateHint)
            : undefined
      }
      onRetry={() => {
        if (locked) return;
        if (page === 0) void directory.refetch();
        else {
          setCursors([undefined]);
          setPage(0);
        }
      }}
      onManual={
        filter === "pending" && !items.length && !directory.isError && !mode
          ? () => {
              void navigate({ search: { mode: "manual" }, resetScroll: false });
            }
          : undefined
      }
      listActions={
        (page > 0 || pageData?.next_cursor) && (
          <Pagination aria-label={t(($) => $.peopleMerge.listLabel)} className="m-0 w-auto">
            <PaginationContent>
              {page > 0 && (
                <PaginationItem>
                  <PaginationPrevious
                    asButton
                    text={false}
                    size="icon-sm"
                    aria-label={`${t(($) => $.people.previous)}: ${t(($) => $.peopleMerge.listLabel)}`}
                    isDisabled={locked || directory.isFetching}
                    onPress={() => {
                      clearSelection();
                      setPage((value) => value - 1);
                    }}
                  />
                </PaginationItem>
              )}
              {pageData?.next_cursor && (
                <PaginationItem>
                  <PaginationNext
                    asButton
                    text={false}
                    size="icon-sm"
                    aria-label={`${t(($) => $.people.next)}: ${t(($) => $.peopleMerge.listLabel)}`}
                    isDisabled={locked || directory.isFetching || directory.isError}
                    onPress={() => {
                      const next = pageData?.next_cursor;
                      if (next) {
                        clearSelection();
                        setCursors((old) => [...old.slice(0, page + 1), next]);
                        setPage((value) => value + 1);
                      }
                    }}
                  />
                </PaginationItem>
              )}
            </PaginationContent>
          </Pagination>
        )
      }
      selectionControls={
        <>
          {mode === "manual" && !directory.isError && (
            <MergePairPicker
              scope={scope}
              records={records}
              locked={locked}
              onRecord={(index, person) => {
                setRecords((old) => (index === 0 ? [person, old[1]] : [old[0], person]));
                clearSelection();
              }}
              onCompare={() => {
                void compare();
              }}
            />
          )}
          {(notice || commandNotice) && (
            <Alert id="merge-notice" role="status" tabIndex={-1}>
              <AlertDescription>{commandNotice ?? notice}</AlertDescription>
              {command.state === "unknown" && (
                <Button
                  variant="outline"
                  isDisabled={command.busy}
                  onPress={() => {
                    void command.retry();
                  }}
                >
                  {t(($) => $.peopleMerge.retryWrite)}
                </Button>
              )}
              {["unknown", "pending", "saved-unread"].includes(command.state) && (
                <Button
                  variant="outline"
                  isDisabled={command.busy}
                  onPress={() => {
                    void command.readReceipt();
                  }}
                >
                  {command.state === "saved-unread"
                    ? t(($) => $.peopleMerge.readResult)
                    : t(($) => $.peopleMerge.readReceipt)}
                </Button>
              )}
            </Alert>
          )}
        </>
      }
    />
  );
}
