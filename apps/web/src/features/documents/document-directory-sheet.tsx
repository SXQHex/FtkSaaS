import { useTranslation } from "react-i18next";
import { Button } from "@ftksaas/ui/components/button";
import {
  Sheet,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@ftksaas/ui/components/sheet";
import type { DocumentSource } from "./document-directory";
import { DocumentHistory } from "./document-history";

/** Bu kullanıcının sürüm yayınlayamadığı belge ve devam edilemeyen yükleme. */
export function DocumentDirectorySheet({
  document,
  timezone,
  onClose,
}: {
  document: DocumentSource;
  timezone: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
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
          {t(($) => $.documents.readOnlyDescriptions[reason])}
        </SheetDescription>
      </SheetHeader>
      <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-5 py-4 leading-normal">
        {document.latest_version && (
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
      </SheetFooter>
    </Sheet>
  );
}
