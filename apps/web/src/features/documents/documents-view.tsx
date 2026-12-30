import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CheckIcon, FileTextIcon, UploadIcon } from "lucide-react";
import type { DocumentGate } from "@ftksaas/api-contracts";
import { Avatar, AvatarFallback } from "@ftksaas/ui/components/avatar";
import { Badge } from "@ftksaas/ui/components/badge";
import { Button } from "@ftksaas/ui/components/button";
import { Card, CardContent, CardFooter, CardHeader } from "@ftksaas/ui/components/card";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import { Progress } from "@ftksaas/ui/components/progress";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@ftksaas/ui/components/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@ftksaas/ui/components/tabs";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { personInitials } from "../../lib/person-initials";

export type DocumentTab = "documents" | "acceptance" | "catalog";
export interface DocumentRow {
  id: string;
  name: string;
  /** Merkez sayfasında salt okunur görünen organizasyon belgesi. */
  shared: boolean;
  digital: boolean;
  gates: DocumentGate[];
  version?: number;
  publishedAt?: { date: string; dateTime: string };
  state: "published" | "draft" | "expired" | "uploading" | "inactive" | "unavailable";
  acceptance?: { accepted: number; total: number };
}
export interface DocumentAcceptanceRow {
  id: string;
  name: string;
  document: string;
  requiredVersion?: number;
  state: "accepted" | "old" | "pending";
  acceptedVersion?: number;
}
export interface DocumentCatalogRow {
  id: string;
  name: string;
  code: string;
  fullCode: string;
  revision: number;
  state: "published" | "draft" | "retired" | "invalidated";
}
export interface DocumentSummary {
  published: number;
  draft: number;
  pending: number;
  total: number;
  lastPublished?: string;
}

const tableClass =
  "min-w-[34rem] leading-normal [&_[data-slot=badge]]:align-baseline [&_td]:whitespace-normal [&_th]:leading-normal [&_tr>:last-child]:pr-3 [&_tr>:last-child]:text-left";
const contentClass =
  "min-w-0 pb-1 *:data-[slot=table-container]:-mx-(--card-spacing) *:data-[slot=table-container]:w-auto *:data-[slot=table-container]:px-(--card-spacing)";

function TablePanel({
  rows,
  loading,
  unread,
  footer,
  count,
  more,
  children,
}: {
  rows: unknown[] | null;
  loading: boolean;
  unread: string;
  footer: string;
  count?: string;
  more?: { pending: boolean; onPress: () => void };
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <>
      <CardContent className={contentClass}>
        {rows !== null ? (
          children
        ) : loading ? (
          <div role="status" className="grid gap-3 pb-3">
            <span className="sr-only">{t(($) => $.documents.loading)}</span>
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
          </div>
        ) : (
          <p className="pb-3 text-muted-foreground">{unread}</p>
        )}
        {rows !== null && more && (
          <Button
            variant="outline-subtle"
            size="sm"
            className="my-2 rounded-md"
            // Bekleme duyurusu, son sayfada kaldırılan düğmeye bağlı kalırdı.
            isDisabled={more.pending}
            onPress={more.onPress}
          >
            {t(($) => $.documents.more)}
          </Button>
        )}
      </CardContent>
      <CardFooter className="flex-wrap justify-between gap-x-3 gap-y-2 pt-2.5! text-[0.8125rem] leading-normal text-muted-foreground">
        <span className="tabular-nums">{count}</span>
        <span>{footer}</span>
      </CardFooter>
    </>
  );
}

function EmptyRows({ children }: { children: ReactNode }) {
  return (
    <Empty>
      <EmptyDescription>{children}</EmptyDescription>
    </Empty>
  );
}

export function DocumentsView({
  level,
  tab,
  onTab,
  filter,
  onFilter,
  summary,
  pendingCount,
  documents,
  acceptances,
  catalog,
  loading,
  more,
  onAdd,
  onOpen,
  onOpenContent,
  notice,
  locked,
}: {
  level: "center" | "organization";
  tab: DocumentTab;
  onTab: (value: DocumentTab) => void;
  filter: "pending" | "all";
  onFilter: (value: "pending" | "all") => void;
  summary?: DocumentSummary;
  pendingCount?: number;
  /** Okunmamış liste `null` olur; `loading` okumanın sürdüğünü söyler. */
  documents: DocumentRow[] | null;
  acceptances: DocumentAcceptanceRow[] | null;
  catalog: DocumentCatalogRow[] | null;
  loading: Record<DocumentTab, boolean>;
  more?: { pending: boolean; onPress: () => void };
  onAdd: () => void;
  onOpen: (id: string) => void;
  onOpenContent: (id: string) => void;
  notice?: ReactNode;
  locked: boolean;
}) {
  const { t } = useTranslation();
  const none = <span className="text-muted-foreground">{t(($) => $.documents.none)}</span>;
  const versionText = (version: number | undefined) =>
    version === undefined
      ? t(($) => $.documents.none)
      : t(($) => $.documents.version, { version: version.toString() });
  const metrics = {
    published: summary?.published.toLocaleString("tr-TR"),
    draft: summary?.draft.toLocaleString("tr-TR"),
    pending: summary && (
      <>
        {summary.pending.toLocaleString("tr-TR")}
        <small className="text-sm font-normal text-muted-foreground">
          {" / "}
          {summary.total.toLocaleString("tr-TR")}
        </small>
      </>
    ),
    lastPublished: summary && (summary.lastPublished ?? t(($) => $.documents.none)),
  };
  return (
    <div className="flex min-w-0 flex-col gap-4 text-sm leading-normal [&_[data-slot=card]]:rounded-[0.75rem] [&_[data-slot=card]]:shadow-[0_1px_2px_rgb(0_0_0/4%)] [&_[data-slot=tabs-trigger][data-selected]]:shadow-[0_1px_2px_rgb(0_0_0/8%)]!">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em]">
            {t(($) => (level === "organization" ? $.documents.sharedTitle : $.documents.title))}
          </h1>
          <p className="mt-1 text-muted-foreground">
            {t(($) =>
              level === "organization" ? $.documents.sharedDescription : $.documents.description,
            )}
          </p>
        </div>
        <Button className="rounded-md px-4" isDisabled={locked} onPress={onAdd}>
          <UploadIcon aria-hidden="true" />
          {t(($) => $.documents.add)}
        </Button>
      </header>
      <div className="grid min-w-0 grid-cols-2 gap-3 min-[901px]:grid-cols-4">
        {(["published", "draft", "pending", "lastPublished"] as const).map((key) => (
          <Card key={key} className="grid min-w-0 gap-0.5 px-4 py-3">
            <span className="text-xs leading-normal text-muted-foreground">
              {t(($) => $.documents.metrics[key])}
            </span>
            <b className="text-[1.375rem]/[1.3] font-semibold wrap-anywhere tabular-nums">
              {metrics[key] ?? t(($) => $.documents.unknown)}
            </b>
            <span className="text-xs leading-normal font-medium text-muted-foreground">
              {t(($) => $.documents.metricHints[key])}
            </span>
          </Card>
        ))}
      </div>
      {notice}
      <Card className="min-w-0 gap-0 py-0">
        <Tabs
          className="min-w-0 gap-0"
          selectedKey={tab}
          onSelectionChange={(key) => {
            if (!locked && (key === "documents" || key === "acceptance" || key === "catalog"))
              onTab(key);
          }}
        >
          <CardHeader className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
            <TabsList
              variant="segmented"
              aria-label={t(($) => $.documents.tabsLabel)}
              className="max-w-full justify-start overflow-x-auto"
            >
              <TabsTrigger id="documents" isDisabled={locked}>
                {t(($) => $.documents.title)}
              </TabsTrigger>
              <TabsTrigger id="acceptance" isDisabled={locked}>
                {t(($) => $.documents.acceptanceTab)}
                {pendingCount !== undefined && (
                  <Badge variant="counter" className="ml-0.5 font-medium tabular-nums">
                    {pendingCount.toLocaleString("tr-TR")}
                  </Badge>
                )}
              </TabsTrigger>
              <TabsTrigger id="catalog" isDisabled={locked}>
                {t(($) => $.documents.contentCatalog.title)}
              </TabsTrigger>
            </TabsList>
            {tab === "acceptance" && (
              <ToggleGroup
                aria-label={t(($) => $.documents.filterLabel)}
                variant="segmented"
                size="segmented"
                spacing={0.5}
                className="ml-auto rounded-md"
                selectionMode="single"
                disallowEmptySelection
                selectedKeys={[filter]}
                isDisabled={locked}
                onSelectionChange={(keys) => {
                  const key = [...keys][0];
                  if (key === "pending" || key === "all") onFilter(key);
                }}
              >
                {(["pending", "all"] as const).map((key) => (
                  <ToggleGroupItem
                    key={key}
                    id={key}
                    className="rounded-sm data-selected:shadow-[0_1px_2px_rgb(0_0_0/8%)] data-selected:hover:bg-background"
                  >
                    {t(($) => $.documents.filters[key])}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            )}
          </CardHeader>
          <TabsContent id="documents">
            <TablePanel
              rows={documents}
              loading={loading.documents}
              unread={t(($) => $.documents.documentsUnread)}
              more={more}
              count={
                summary &&
                t(($) => $.documents.documentCount, {
                  published: summary.published,
                  draft: summary.draft,
                })
              }
              footer={t(($) => $.documents.historyHint)}
            >
              <Table
                aria-label={t(($) => $.documents.title)}
                scrollRegionLabel={t(($) => $.documents.title)}
                className={tableClass}
              >
                <TableHeader>
                  <TableHead isRowHeader>{t(($) => $.documents.columns.document)}</TableHead>
                  <TableHead>{t(($) => $.documents.columns.gates)}</TableHead>
                  <TableHead>{t(($) => $.documents.columns.version)}</TableHead>
                  <TableHead>{t(($) => $.documents.columns.published)}</TableHead>
                  <TableHead>{t(($) => $.documents.columns.acceptance)}</TableHead>
                  <TableHead>{t(($) => $.documents.columns.state)}</TableHead>
                </TableHeader>
                <TableBody
                  renderEmptyState={() => (
                    <EmptyRows>{t(($) => $.documents.emptyDocuments)}</EmptyRows>
                  )}
                >
                  {documents?.map((row) => (
                    <TableRow
                      key={row.id}
                      id={row.id}
                      textValue={row.name}
                      onAction={locked ? undefined : () => onOpen(row.id)}
                      className="cursor-pointer"
                    >
                      <TableCell>
                        <span className="flex min-w-0 items-center gap-2.5">
                          <FileTextIcon
                            aria-hidden="true"
                            className="size-4 shrink-0 text-muted-foreground"
                          />
                          <span className="grid min-w-0 leading-[1.3] wrap-break-word">
                            <span>{row.name}</span>
                            {row.shared && (
                              <Badge variant="outline" className="w-full justify-start">
                                {t(($) => $.documents.sharedBadge)}
                              </Badge>
                            )}
                            {row.digital && (
                              <Badge variant="secondary" className="w-full justify-start">
                                {t(($) => $.documents.digitalBadge)}
                              </Badge>
                            )}
                          </span>
                        </span>
                      </TableCell>
                      <TableCell>
                        {row.gates.length
                          ? row.gates.map((gate) => (
                              <Badge key={gate} variant="secondary" className="mr-1 mb-1">
                                {t(($) => $.documents.gates[gate])}
                              </Badge>
                            ))
                          : none}
                      </TableCell>
                      <TableCell className="tabular-nums">{versionText(row.version)}</TableCell>
                      <TableCell className="text-muted-foreground tabular-nums">
                        {row.publishedAt ? (
                          <time dateTime={row.publishedAt.dateTime}>{row.publishedAt.date}</time>
                        ) : (
                          none
                        )}
                      </TableCell>
                      <TableCell>
                        {row.acceptance ? (
                          <span className="flex items-center gap-2">
                            <Progress
                              aria-label={t(($) => $.documents.acceptanceProgress, {
                                name: row.name,
                              })}
                              value={row.acceptance.accepted}
                              maxValue={row.acceptance.total || 1}
                              className="w-14 flex-none *:data-[slot=progress-track]:h-1"
                            />
                            <span className="tabular-nums">
                              {row.acceptance.accepted.toLocaleString("tr-TR")} /{" "}
                              {row.acceptance.total.toLocaleString("tr-TR")}
                            </span>
                          </span>
                        ) : (
                          none
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant={row.state === "published" ? "outline" : "secondary"}>
                          {t(($) => $.documents.states[row.state])}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TablePanel>
          </TabsContent>
          <TabsContent id="acceptance">
            <TablePanel
              rows={acceptances}
              loading={loading.acceptance}
              unread={t(($) => $.documents.acceptanceUnread)}
              more={more}
              count={
                acceptances
                  ? t(($) => $.documents.acceptanceCount, { count: acceptances.length })
                  : undefined
              }
              footer={t(($) => $.documents.selfOnly)}
            >
              <Table
                aria-label={t(($) => $.documents.acceptanceTab)}
                scrollRegionLabel={t(($) => $.documents.acceptanceTab)}
                className={tableClass}
              >
                <TableHeader>
                  <TableHead isRowHeader>{t(($) => $.documents.columns.member)}</TableHead>
                  <TableHead>{t(($) => $.documents.columns.document)}</TableHead>
                  <TableHead>{t(($) => $.documents.columns.requiredVersion)}</TableHead>
                  <TableHead>{t(($) => $.documents.columns.state)}</TableHead>
                </TableHeader>
                <TableBody
                  renderEmptyState={() => (
                    <EmptyRows>
                      {filter === "pending"
                        ? t(($) => $.documents.emptyPending)
                        : t(($) => $.documents.emptyAcceptances)}
                    </EmptyRows>
                  )}
                >
                  {acceptances?.map((row) => (
                    <TableRow key={row.id} id={row.id} textValue={`${row.name} ${row.document}`}>
                      <TableCell>
                        <span className="flex items-center gap-2.5">
                          <Avatar size="sm" className="after:mix-blend-normal!">
                            <AvatarFallback className="text-[0.625rem]!">
                              {personInitials(row.name)}
                            </AvatarFallback>
                          </Avatar>
                          {row.name}
                        </span>
                      </TableCell>
                      <TableCell>{row.document}</TableCell>
                      <TableCell className="tabular-nums">
                        {versionText(row.requiredVersion)}
                      </TableCell>
                      <TableCell>
                        {row.state === "accepted" ? (
                          <Badge variant="success">
                            <CheckIcon aria-hidden="true" />
                            {t(($) => $.documents.acceptanceStates.accepted)}
                          </Badge>
                        ) : row.state === "old" ? (
                          <Badge variant="secondary">
                            {row.acceptedVersion === undefined
                              ? t(($) => $.documents.oldVersionUnknown)
                              : t(($) => $.documents.oldVersion, {
                                  version: row.acceptedVersion.toString(),
                                })}
                          </Badge>
                        ) : (
                          <Badge variant="destructive-outline">
                            {t(($) => $.documents.acceptanceStates.pending)}
                          </Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TablePanel>
          </TabsContent>
          <TabsContent id="catalog">
            <TablePanel
              rows={catalog}
              loading={loading.catalog}
              unread={t(($) => $.documents.contentCatalog.unread)}
              more={more}
              count={
                catalog
                  ? t(($) => $.documents.contentCatalog.count, {
                      total: catalog.length,
                      published: catalog.filter((row) => row.state === "published").length,
                    })
                  : undefined
              }
              footer={t(($) => $.documents.contentCatalog.footer)}
            >
              <Table
                aria-label={t(($) => $.documents.contentCatalog.title)}
                scrollRegionLabel={t(($) => $.documents.contentCatalog.title)}
                className={tableClass}
              >
                <TableHeader>
                  <TableHead isRowHeader>{t(($) => $.documents.contentCatalog.content)}</TableHead>
                  <TableHead>{t(($) => $.documents.contentCatalog.code)}</TableHead>
                  <TableHead>{t(($) => $.documents.contentCatalog.channel)}</TableHead>
                  <TableHead>{t(($) => $.documents.contentCatalog.revision)}</TableHead>
                  <TableHead>{t(($) => $.documents.contentCatalog.status)}</TableHead>
                </TableHeader>
                <TableBody
                  renderEmptyState={() => (
                    <EmptyRows>{t(($) => $.documents.contentCatalog.empty)}</EmptyRows>
                  )}
                >
                  {catalog?.map((row) => (
                    <TableRow
                      key={row.id}
                      id={row.id}
                      textValue={row.name}
                      onAction={locked ? undefined : () => onOpenContent(row.id)}
                      className="cursor-pointer"
                    >
                      <TableCell>{row.name}</TableCell>
                      <TableCell className="text-muted-foreground tabular-nums">
                        <span title={row.fullCode}>{row.code}</span>
                      </TableCell>
                      <TableCell>{t(($) => $.documents.contentCatalog.channelDocument)}</TableCell>
                      <TableCell className="tabular-nums">
                        {t(($) => $.documents.contentCatalog.revisionValue, {
                          revision: row.revision.toString(),
                        })}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            row.state === "published"
                              ? "outline"
                              : row.state === "invalidated"
                                ? "destructive-outline"
                                : "secondary"
                          }
                        >
                          {t(($) => $.documents.contentCatalog[row.state])}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TablePanel>
          </TabsContent>
        </Tabs>
      </Card>
    </div>
  );
}
