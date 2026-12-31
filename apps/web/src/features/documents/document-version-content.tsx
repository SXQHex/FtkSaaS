import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ChevronDownIcon } from "lucide-react";
import { Button } from "@ftksaas/ui/components/button";
import { Collapsible, CollapsibleContent } from "@ftksaas/ui/components/collapsible";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
import { ReadRetryButton } from "../../components/read-retry-button";
import { keepsReadContent } from "../../lib/backend";
import type { ClientScope } from "../../lib/scoped-backend";
import { sharedStaleTime } from "../auth/account-query";
import { DocumentBody } from "../member-documents/document-body";
import { readDocumentContent, type DocumentContentSelector } from "./document-content";

/** Seçilen sürümün ya da taslağın metni; PDF ise yeni sekmede açan düğmesi. */
export function DocumentVersionContent({
  scope,
  level,
  selector,
}: {
  scope: ClientScope;
  level: "center" | "organization";
  selector: DocumentContentSelector;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const content = useQuery({
    queryKey: ["document-content", scope, level, selector],
    queryFn: ({ signal }) => readDocumentContent(scope, level, selector, { client, signal }),
    staleTime: sharedStaleTime,
  });
  const unread = content.isError && (
    <div className="flex items-center gap-2">
      <p role="alert">{t(($) => $.documents.contentUnread)}</p>
      <ReadRetryButton onPress={() => void content.refetch()} />
    </div>
  );
  if (content.data && keepsReadContent(content))
    return (
      <>
        {"text" in content.data ? (
          <div className="rounded-[0.625rem] border px-3 py-2.5">
            <DocumentBody body={content.data} />
          </div>
        ) : (
          <DocumentBody body={content.data} />
        )}
        {unread}
      </>
    );
  if (unread) return unread;
  return (
    <div role="status">
      <span className="sr-only">{t(($) => $.documents.contentLoading)}</span>
      <Skeleton className="h-14 w-full" />
    </div>
  );
}

/** İçerik yalnız açılınca okunur. */
export function DocumentContentDisclosure({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible className="group/version-text" isExpanded={open} onExpandedChange={setOpen}>
      <Button slot="trigger" variant="ghost" size="sm" className="-ms-2.5">
        {label}
        <ChevronDownIcon className="group-data-expanded/version-text:rotate-180" />
      </Button>
      <CollapsibleContent>{open && <div className="pb-1">{children}</div>}</CollapsibleContent>
    </Collapsible>
  );
}
