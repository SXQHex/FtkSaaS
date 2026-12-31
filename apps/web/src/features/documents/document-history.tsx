import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { DocumentDirectoryVersion } from "@ftksaas/api-contracts";
import { Button } from "@ftksaas/ui/components/button";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
import { DocumentFactList } from "./document-fact-list";
import { DocumentContentDisclosure } from "./document-version-content";

function renewal(row: DocumentDirectoryVersion, first: boolean) {
  if (row.requirements === null) return undefined;
  if (first) return "first" as const;
  if (row.requirements.every((item) => item.renewed_acceptance)) return "renewed" as const;
  return row.requirements.some((item) => item.renewed_acceptance)
    ? ("mixed" as const)
    : ("kept" as const);
}

/** `rows` en yeniden eskiye dizilidir; okunmamışsa `null`. */
export function DocumentHistory({
  rows,
  partial = false,
  error,
  timezone,
  texts,
  content,
  onRetry,
}: {
  rows: DocumentDirectoryVersion[] | null;
  /** Yalnız güncel sürüm biliniyorsa listedeki son satır ilk yayın sayılmaz. */
  partial?: boolean;
  error: boolean;
  timezone: string;
  /** Metni okunmuş sürümler; satırında açılıp okunur. */
  texts?: Map<string, string>;
  /** Metni katalogda olmayan sürümün içeriği; güncel sürüm için verilmez. */
  content?: (versionId: string) => ReactNode;
  onRetry?: () => void;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation();
  const date = displayDateTime({
    timeZone: timezone,
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  return (
    <div>
      <h3 className="text-[0.8125rem] font-medium">{t(($) => $.documents.history)}</h3>
      {error ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <p role="alert">{t(($) => $.documents.historyUnread)}</p>
          {onRetry && (
            <Button variant="outline-subtle" size="sm" className="rounded-md" onPress={onRetry}>
              {t(($) => $.finance.retry)}
            </Button>
          )}
        </div>
      ) : rows === null ? (
        <div role="status" className="mt-2">
          <span className="sr-only">{t(($) => $.documents.loading)}</span>
          <Skeleton className="h-14 w-full" />
        </div>
      ) : (
        <DocumentFactList
          label={t(($) => $.documents.history)}
          strong="title"
          rows={rows.map((row, index) => {
            const first = !partial && index === rows.length - 1;
            const state = renewal(row, first);
            const text = texts?.get(row.version_id);
            const version = row.version ?? (partial ? undefined : rows.length - index);
            return {
              id: row.version_id,
              title:
                version === undefined
                  ? row.version_label
                  : t(($) => $.documents.version, { version: version.toString() }),
              value: (
                <time dateTime={row.published_at}>{date.format(new Date(row.published_at))}</time>
              ),
              hint: state && t(($) => $.documents.historyStates[state]),
              detail: text ? (
                <DocumentContentDisclosure label={t(($) => $.documents.versionText)}>
                  <p className="wrap-anywhere whitespace-pre-wrap">{text}</p>
                </DocumentContentDisclosure>
              ) : (
                content &&
                index > 0 && (
                  <DocumentContentDisclosure label={t(($) => $.documents.versionContent)}>
                    {content(row.version_id)}
                  </DocumentContentDisclosure>
                )
              ),
            };
          })}
        />
      )}
    </div>
  );
}
