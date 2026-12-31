import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  useInfiniteQuery,
  useQueries,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { ContentTemplateView, DocumentDirectoryPage } from "@ftksaas/api-contracts";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import { BackendError } from "../../lib/backend";
import { capturePrivateReadback } from "../../lib/cache-invalidation";
import type { ClientScope } from "../../lib/scoped-backend";
import { workspaceRoles } from "../workspace/workspace";
import { useWorkspaceQuery } from "../workspace/workspace-query";
import {
  groupAcceptances,
  readDocumentAcceptances,
  type AcceptanceCursors,
} from "./document-acceptances";
import { readDocumentCatalog } from "./document-catalog";
import { DocumentCatalogDialog } from "./document-catalog-dialog";
import {
  catalogEntries,
  catalogSource,
  catalogState,
  type CatalogEntry,
} from "./document-catalog-rows";
import {
  currentVersion,
  directoryDocuments,
  mergeDocuments,
  readDocumentDirectory,
  readDocumentVersions,
  type DocumentSource,
} from "./document-directory";
import { DocumentDirectorySheet } from "./document-directory-sheet";
import { DocumentEditor } from "./document-editor";
import { DocumentHistory } from "./document-history";
import { DocumentVersionContent } from "./document-version-content";
import { invalidateDocumentDirectoryViews } from "./documents-query";
import {
  DocumentsView,
  type DocumentAcceptanceRow,
  type DocumentCatalogRow,
  type DocumentRow,
  type DocumentTab,
} from "./documents-view";

const isAccessError = (error: unknown) =>
  (error instanceof BackendError &&
    [
      "AUTH_REQUIRED",
      "SESSION_REVOKED",
      "FORBIDDEN",
      "NOT_FOUND",
      "PLAN_FEATURE_UNAVAILABLE",
    ].includes(error.code)) ||
  (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message));

const isPublished = (row: DocumentSource) => row.kind === "document" && row.state === "published";

/** İçeriği ve sürüm geçmişi bu kullanıcıya açık belge. */
const isReadable = (row: DocumentSource) => isPublished(row) && !row.read_only;

function rowState(row: DocumentSource): DocumentRow["state"] {
  switch (row.state) {
    case "published":
    case "inactive":
      return row.state;
    case "ready_unpublished":
      return "draft";
    case "expired_upload":
      return "expired";
    case "pending_upload":
      return "uploading";
    default:
      return "unavailable";
  }
}

const documentRows = (data: InfiniteData<DocumentDirectoryPage> | undefined) =>
  data?.pages.flatMap(directoryDocuments) ?? [];

export function DocumentsContent({
  scope,
  level,
  onLockChange,
  preservePending = false,
}: {
  scope: ClientScope;
  /** Ortak belge yalnız organizasyon sayfasında, merkez belgesi yalnız merkez sayfasında yayınlanır. */
  level: "center" | "organization";
  onLockChange: (locked: boolean) => void;
  preservePending?: boolean;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation();
  const router = useRouter();
  const queries = useQueryClient();
  // Açılan kayıt o anki haliyle tutulur; yayından sonraki okuma açık çekmecenin temelini değiştirmez.
  const [editor, setEditor] = useState<{
    target?: DocumentSource;
    contents?: ContentTemplateView[];
    text?: string;
    /** Yayındaki belge önce okunur; yeni sürüm formu ayrı düğmeyle açılır. */
    view?: boolean;
  }>();
  const [entry, setEntry] = useState<CatalogEntry>();
  const [locked, setLocked] = useState(false);
  const [lost, setLost] = useState(false);
  const [tab, setTab] = useState<DocumentTab>("documents");
  const [filter, setFilter] = useState<"pending" | "all">("pending");

  const workspace = useWorkspaceQuery(scope.accountId, scope.orgId, false);
  const current =
    (!workspace.isError || preservePending) &&
    workspace.data?.selected?.id === scope.orgId &&
    workspace.data.centers.some((row) => row.id === scope.centerId && row.accessible)
      ? workspace.data
      : undefined;
  const timezone = current?.centers.find((row) => row.id === scope.centerId)?.timezone;
  const active = !!current && !!timezone && !lost;
  const managesOrganization =
    !!current &&
    workspaceRoles(current, scope.centerId).some(
      (role) => role === "owner" || role === "org_manager",
    );
  const multiCenter = managesOrganization && current.centers.length > 1;
  const shared = level === "organization";
  /** Bu sayfadan yeni sürüm yüklenebilen belge ya da yayına hazır taslak. */
  const isWritable = (row: DocumentSource) =>
    row.scope === level &&
    !row.read_only &&
    (row.state === "published" || row.state === "ready_unpublished");

  const directoryOptions = (source: "center" | "organization") => ({
    queryKey: ["document-catalog", scope, source],
    initialPageParam: undefined as string | undefined,
    queryFn: (context: { pageParam: string | undefined; signal: AbortSignal }) =>
      readDocumentDirectory(
        scope,
        { view: "documents", level: source, cursor: context.pageParam },
        { client: queries, signal: context.signal },
      ),
    getNextPageParam: (page: DocumentDirectoryPage) => page.next_cursor ?? undefined,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const center = useInfiniteQuery({ ...directoryOptions("center"), enabled: active && !shared });
  // Merkez dizini organizasyon belgesini yalnız merkezde bir işlem onu isterken gösterir;
  // organizasyonu yöneten kişi kalan belgeleri de aynı listede görür.
  const organizationWide =
    shared ||
    multiCenter ||
    (managesOrganization && documentRows(center.data).some((row) => row.scope === "organization"));
  const organization = useInfiniteQuery({
    ...directoryOptions("organization"),
    enabled: active && organizationWide,
  });
  const directories = shared
    ? [organization]
    : organizationWide
      ? [center, organization]
      : [center];
  const failed = directories.some((query) => query.isError) || lost || workspace.isError;
  const ready = active && !failed && directories.every((query) => query.isSuccess);
  const documents = useMemo(
    () =>
      ready
        ? mergeDocuments(
            shared ? [] : documentRows(center.data),
            organizationWide ? documentRows(organization.data) : [],
          )
        : [],
    [ready, center.data, organization.data, organizationWide, shared],
  );
  const published = documents.filter(isPublished);
  const documentIds = published.map((row) => row.document_id!);

  // Dizin, belgenin dosya mı dijital metin mi olduğunu söylemez; ayrım katalogdan okunur.
  const readable = published.filter(isReadable);
  const contentKey = (row: DocumentSource) => [
    "native-document-catalog",
    scope,
    row.scope === "organization",
    row.document_id,
    row.latest_version?.version_id,
  ];
  const contentOptions = (row: DocumentSource) => ({
    queryKey: contentKey(row),
    queryFn: (context: { signal: AbortSignal }) =>
      readDocumentCatalog(scope, row.scope === "organization", row.document_id!, {
        client: queries,
        signal: context.signal,
      }),
    retry: false,
    staleTime: 5 * 60_000,
  });
  const contents = useQueries({
    queries: readable.map((row) => ({
      ...contentOptions(row),
      enabled: ready,
      refetchOnWindowFocus: false,
    })),
  });
  const contentRows = new Map(
    readable.map((row, index) => [row.key, contents[index]?.data] as const),
  );
  const source = (row: DocumentSource) => {
    const rows = contentRows.get(row.key);
    return rows && catalogSource(row, rows);
  };
  const entries = readable
    .filter(isWritable)
    .flatMap((row) => catalogEntries(row, contentRows.get(row.key) ?? []));

  const acceptance = useInfiniteQuery({
    queryKey: [
      "document-acceptances",
      scope,
      filter,
      published.map((row) => [row.document_id, row.level, row.latest_version?.version_id]),
    ],
    initialPageParam: undefined as AcceptanceCursors | undefined,
    queryFn: (context) =>
      readDocumentAcceptances(scope, published, filter, context.pageParam, context),
    getNextPageParam: (page) => page.next ?? undefined,
    enabled: ready && tab === "acceptance",
    retry: false,
    staleTime: 5_000,
    refetchOnWindowFocus: false,
  });
  const members = groupAcceptances(
    acceptance.data?.pages.flatMap((page) => page.items) ?? [],
    documentIds,
  );
  // Eski kabulün sürüm numarası yalnız sürüm listesindedir; yalnız gereken belgeler okunur.
  const versionsOptions = (row: DocumentSource) => ({
    queryKey: ["document-versions", scope, row.level, row.document_id],
    queryFn: (context: { signal: AbortSignal }) =>
      readDocumentVersions(scope, row.level, row.document_id!, {
        client: queries,
        signal: context.signal,
      }),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const outdated = published.filter(
    (row) =>
      !row.read_only &&
      members.some((item) => item.state === "old" && item.documentId === row.document_id),
  );
  const evidence = useQueries({
    queries: outdated.map((row) => ({
      ...versionsOptions(row),
      enabled: ready && tab === "acceptance",
      staleTime: 5 * 60_000,
    })),
  });
  const versionNumbers = new Map(
    evidence.flatMap(({ data }) =>
      (data ?? []).map((row, index, rows) => [row.version_id, row.version ?? rows.length - index]),
    ),
  );

  const target = editor?.target;
  const editing = !!editor && (!target || isWritable(target));
  const viewing = !!target && isReadable(target);
  const history = useQuery({
    ...(target ? versionsOptions(target) : { queryKey: ["document-versions", scope, "none"] }),
    enabled: active && viewing,
  });

  const lock = useCallback(
    (value: boolean) => {
      setLocked(value);
      onLockChange(value);
    },
    [onLockChange],
  );
  useEffect(() => () => onLockChange(false), [onLockChange]);
  const accessLost = useCallback(
    (cause: unknown) => {
      if (!isAccessError(cause)) return false;
      setLost(true);
      setEditor(undefined);
      setEntry(undefined);
      void router.invalidate();
      return true;
    },
    [router],
  );
  const denied = directories.some((query) => isAccessError(query.error));

  async function refresh(publishedScope: "center" | "organization") {
    const assertCurrent = capturePrivateReadback(queries);
    await invalidateDocumentDirectoryViews(queries, scope, publishedScope);
    assertCurrent();
    const results = await Promise.all(directories.map((query) => query.refetch()));
    assertCurrent();
    if (results.some((result) => result.isError)) throw Error("DOCUMENT_DIRECTORY_UNAVAILABLE");
    // Açık kabul listesi yeni belge kümesiyle zaten okunuyorsa o okuma sürer.
    if (tab === "acceptance")
      await queries.refetchQueries(
        { queryKey: ["document-acceptances", scope], type: "active" },
        { cancelRefetch: false },
      );
  }
  function retry() {
    setLost(false);
    void workspace.refetch();
    for (const query of directories) void query.refetch();
  }

  const dayMonth = (value: string) => {
    const date = new Date(value);
    return displayDateTime({ dateStyle: "medium", timeZone: timezone }).format(date);
  };
  const summary = ready ? directories[0]?.data?.pages[0]?.summary : undefined;
  // Ortak belge sayfasında özet zaten organizasyon dizininden gelir.
  const beyondCenter = shared ? [] : documents.filter((row) => row.level === "organization");
  const lastPublication = [
    summary?.last_publication,
    ...beyondCenter.map((row) => row.latest_version?.published_at),
  ]
    .filter((value) => !!value)
    .sort((a, b) => Date.parse(b!) - Date.parse(a!))[0];

  const documentList: DocumentRow[] | null = ready
    ? documents.map((row) => ({
        id: row.key,
        name: row.name,
        shared: !shared && row.scope === "organization",
        digital: !!source(row),
        gates: [...new Set(row.latest_version?.requirements?.map((item) => item.gate))],
        version: row.kind === "document" ? currentVersion(row) : 1,
        publishedAt: row.latest_version
          ? {
              date: dayMonth(row.latest_version.published_at),
              dateTime: row.latest_version.published_at,
            }
          : undefined,
        state: rowState(row),
        acceptance:
          row.kind === "document"
            ? {
                accepted: row.required_members - row.pending_members,
                total: row.required_members,
              }
            : undefined,
      }))
    : null;
  const acceptanceList: DocumentAcceptanceRow[] | null =
    ready && acceptance.isSuccess
      ? members.map((item) => {
          const document = published.find((row) => row.document_id === item.documentId)!;
          return {
            id: item.id,
            name: item.name,
            document: document.name,
            requiredVersion:
              item.requiredVersionId === document.latest_version?.version_id
                ? currentVersion(document)
                : versionNumbers.get(item.requiredVersionId),
            state: item.state,
            acceptedVersion:
              item.state === "old" && item.evidenceVersionId
                ? versionNumbers.get(item.evidenceVersionId)
                : undefined,
          };
        })
      : null;
  const contentsPending = contents.some((query) => query.isPending);
  const contentsFailed = contents.some((query) => query.isError);
  const catalogList: DocumentCatalogRow[] | null =
    ready && !contentsPending && !contentsFailed
      ? entries.map((item) => ({
          id: item.id,
          name: item.name,
          code: item.code,
          fullCode: item.row.code,
          revision: item.revision,
          state: catalogState(item.row),
        }))
      : null;

  const nextPages = [
    ...(tab === "acceptance" && acceptance.hasNextPage ? [acceptance] : []),
    ...directories.filter((query) => query.hasNextPage),
  ];
  const tabFailed =
    (tab === "acceptance" && acceptance.isError) || (tab === "catalog" && contentsFailed);

  async function openDocument(key: string) {
    const row = documents.find((item) => item.key === key);
    if (!row) return;
    // Biçim okunmadan yeni sürüm formu açılırsa dijital belge dosya gibi görünür.
    const known = isReadable(row)
      ? await queries.fetchQuery(contentOptions(row)).catch(() => undefined)
      : undefined;
    setEditor({ target: row, contents: known, view: row.kind === "document" });
  }
  const digital = target && editor.contents && catalogSource(target, editor.contents)?.content;
  const digitalDocument = digital && "name" in digital ? digital : undefined;
  // Katalog belgenin eski sürümlerinin metnini de verir; güncel metin panelin başındadır.
  const olderTexts = new Map(
    editor?.view
      ? editor.contents
          ?.filter(
            (row) => row.id === row.source_version && row.id !== target?.latest_version?.version_id,
          )
          .map((row) => [row.id, row.content.text] as const)
      : undefined,
  );
  /** Salt okunur ortak belgenin yalnız güncel sürümü merkez kapsamında okunur. */
  const versionContent = (versionId: string) =>
    target && (
      <DocumentVersionContent
        key={versionId}
        scope={scope}
        level={target.read_only ? "center" : target.scope}
        selector={{ version_id: versionId }}
      />
    );
  const historyList = target?.kind === "document" && timezone && (
    <DocumentHistory
      rows={history.data ?? null}
      error={history.isError}
      timezone={timezone}
      texts={olderTexts}
      content={editor?.view ? versionContent : undefined}
      onRetry={() => void history.refetch()}
    />
  );

  return (
    <>
      <DocumentsView
        level={level}
        tab={tab}
        onTab={setTab}
        filter={filter}
        onFilter={setFilter}
        summary={
          summary && {
            published: summary.published_documents + beyondCenter.filter(isPublished).length,
            draft:
              summary.unpublished_files +
              beyondCenter.filter((row) => ["draft", "uploading"].includes(rowState(row))).length,
            pending: summary.pending_members,
            total: summary.total_members,
            lastPublished: lastPublication ? dayMonth(lastPublication) : undefined,
          }
        }
        pendingCount={
          ready ? published.reduce((total, row) => total + row.pending_members, 0) : undefined
        }
        documents={documentList}
        acceptances={acceptanceList}
        catalog={catalogList}
        loading={{
          documents: active && !failed,
          acceptance: active && !failed && !acceptance.isError,
          catalog: active && !failed && !contentsFailed,
        }}
        more={
          nextPages.length
            ? {
                pending: nextPages.some((query) => query.isFetchingNextPage),
                onPress: () => {
                  for (const query of nextPages) void query.fetchNextPage();
                },
              }
            : undefined
        }
        onAdd={() => setEditor({})}
        onOpen={(key) => void openDocument(key)}
        onOpenContent={(id) => setEntry(entries.find((item) => item.id === id))}
        locked={locked || !ready}
        notice={
          (failed || tabFailed) && (
            <Alert variant="destructive">
              <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {failed
                    ? t(($) => $.documents.documentsUnread)
                    : tab === "acceptance"
                      ? t(($) => $.documents.acceptanceUnread)
                      : t(($) => $.documents.contentCatalog.unread)}
                </span>
                <Button
                  variant="outline-subtle"
                  size="sm"
                  className="rounded-md"
                  isDisabled={locked}
                  onPress={() => {
                    if (failed) retry();
                    else if (tab === "acceptance") void acceptance.refetch();
                    else for (const query of contents) if (query.isError) void query.refetch();
                  }}
                >
                  {t(($) => $.finance.retry)}
                </Button>
              </AlertDescription>
            </Alert>
          )
        }
      />
      {target && (!editing || editor.view) && active && !denied && timezone && (
        <DocumentDirectorySheet
          document={target}
          timezone={timezone}
          content={
            isPublished(target)
              ? {
                  text: viewing ? editor.contents && (digitalDocument?.text ?? null) : null,
                  file: versionContent(target.latest_version!.version_id),
                  history: viewing ? historyList : undefined,
                  onRetry: () => void openDocument(target.key),
                  onNewVersion: editing ? () => setEditor({ ...editor, view: false }) : undefined,
                }
              : undefined
          }
          onClose={() => setEditor(undefined)}
        />
      )}
      {editing && !editor.view && active && !denied && timezone && (
        <DocumentEditor
          key={target?.key ?? "new"}
          scope={scope}
          target={target}
          digital={digitalDocument}
          initialText={editor.text}
          formatKnown={!!editor.contents}
          level={level}
          totalMembers={summary?.total_members}
          usedTypes={documents.flatMap((row) =>
            row.scope === "organization" &&
            row.document_type &&
            row.document_type !== "custom" &&
            row.key !== target?.key
              ? [row.document_type]
              : [],
          )}
          versionLabels={history.data?.map((row) => row.version_label)}
          history={historyList}
          onLockChange={lock}
          onAccessLost={accessLost}
          onRefresh={refresh}
          onClose={() => setEditor(undefined)}
        />
      )}
      {entry && active && !denied && (
        <DocumentCatalogDialog
          key={entry.id}
          scope={scope}
          entry={entry}
          rows={contentRows.get(entry.document.key) ?? []}
          queryKey={contentKey(entry.document)}
          onClose={() => setEntry(undefined)}
          onLockChange={lock}
          onAccessLost={accessLost}
          onNewVersion={(text) => {
            setEntry(undefined);
            setEditor({
              target: entry.document,
              contents: contentRows.get(entry.document.key),
              text,
            });
          }}
        />
      )}
    </>
  );
}
