import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@ftksaas/ui/components/badge";
import { Button } from "@ftksaas/ui/components/button";
import {
  Sheet,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@ftksaas/ui/components/sheet";
import { currentVersion, type DocumentSource } from "./document-directory";
import { DocumentHistory } from "./document-history";

/** Yayındaki belgenin okunması; sürüm yayınlanamayan belge ve devam edilemeyen yükleme. */
export function DocumentDirectorySheet({
  document,
  timezone,
  content,
  onClose,
}: {
  document: DocumentSource;
  timezone: string;
  /** Yalnız bu kullanıcının okuyabildiği yayındaki belgede verilir. */
  content?: {
    /** `undefined`: içerik okunamadı, `null`: belge dosyadır. */
    text: string | null | undefined;
    history: ReactNode;
    onRetry: () => void;
    /** Sürüm bu sayfadan yayınlanamıyorsa verilmez. */
    onNewVersion?: () => void;
  };
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const gates = [...new Set(document.latest_version?.requirements?.map((item) => item.gate))];
  const reason =
    document.kind === "document"
      ? document.read_only
        ? "organization"
        : "inactive"
      : document.state === "ready_unpublished"
        ? "draft"
        : "unavailable";
  return (
    <Sheet
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="**:data-[slot=sheet-close]:right-5"
      closeButtonStyle="ghost"
      closeLabel={t(($) => $.documents.close)}
    >
      <SheetHeader className="pe-16">
        <SheetTitle className="leading-[1.4] tracking-[-0.01em] wrap-anywhere">
          {document.name}
        </SheetTitle>
        <SheetDescription className="leading-normal">
          {content
            ? t(($) => $.documents.viewDescription, {
                version: currentVersion(document)?.toString() ?? "",
              })
            : t(($) => $.documents.readOnlyDescriptions[reason])}
          {content && !content.onNewVersion && (
            <> {t(($) => $.documents.readOnlyDescriptions.organization)}</>
          )}
        </SheetDescription>
      </SheetHeader>
      <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-5 py-4 leading-normal">
        {content && (
          <>
            <section aria-label={t(($) => $.documents.content)}>
              <h3 className="text-[0.8125rem] font-medium">{t(($) => $.documents.content)}</h3>
              {content.text ? (
                <p className="mt-2 rounded-[0.625rem] border px-3 py-2.5 wrap-anywhere whitespace-pre-wrap">
                  {content.text}
                </p>
              ) : content.text === null ? (
                <p className="mt-2 text-muted-foreground">
                  {t(($) => $.documents.fileUnavailable)}
                </p>
              ) : (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <p role="alert">{t(($) => $.documents.contentUnread)}</p>
                  <Button
                    variant="outline-subtle"
                    size="sm"
                    className="rounded-md"
                    onPress={content.onRetry}
                  >
                    {t(($) => $.finance.retry)}
                  </Button>
                </div>
              )}
            </section>
            {gates.length > 0 && (
              <div>
                <h3 className="text-[0.8125rem] font-medium">
                  {t(($) => $.documents.columns.gates)}
                </h3>
                <div className="mt-2 flex flex-wrap gap-1">
                  {gates.map((gate) => (
                    <Badge key={gate} variant="secondary">
                      {t(($) => $.documents.gates[gate])}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
            {content.history}
          </>
        )}
        {!content && document.latest_version && (
          <DocumentHistory
            rows={[document.latest_version]}
            partial={document.version_count !== 1}
            error={false}
            timezone={timezone}
          />
        )}
      </div>
      <SheetFooter>
        <Button variant="outline-subtle" className="rounded-md px-4" onPress={onClose}>
          {t(($) => $.documents.close)}
        </Button>
        {content?.onNewVersion && (
          <Button className="rounded-md px-4" onPress={content.onNewVersion}>
            {t(($) => $.documents.contentCatalog.newVersion)}
          </Button>
        )}
      </SheetFooter>
    </Sheet>
  );
}
