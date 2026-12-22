import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { LockIcon } from "lucide-react";
import {
  Sheet,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@ftksaas/ui/components/sheet";
import { Button } from "@ftksaas/ui/components/button";
import { Badge } from "@ftksaas/ui/components/badge";
import type { AuditResult } from "./audit-log";
import { resultTone } from "./audit-labels";
export interface AuditDetail {
  code: string;
  action: string;
  subject: string;
  date: string;
  actor: string;
  module?: string;
  result: AuditResult;
  device?: string;
  details: string[];
  /** Kaydın ne kadar saklandığı; kaynağın söylemediği kayıtta boş kalır. */
  retention?: string;
}
export function AuditDetailSheet({
  detail,
  notice,
  action,
  onClose,
  locked = false,
}: {
  detail: AuditDetail;
  notice?: ReactNode;
  action?: { label: string; onAction: () => void };
  onClose: () => void;
  locked?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Sheet
      isOpen
      onOpenChange={(open) => {
        if (!open && !locked) onClose();
      }}
      isDismissable={!locked}
      isKeyboardDismissDisabled={locked}
      showCloseButton={!locked}
      className="**:data-[slot=sheet-close]:right-5"
      closeButtonStyle="ghost"
      closeLabel={t(($) => $.audit.close)}
    >
      <SheetHeader className="pe-16">
        <SheetTitle className="leading-[1.4] tracking-[-0.01em]">{detail.action}</SheetTitle>
        <SheetDescription className="leading-normal">{detail.subject}</SheetDescription>
      </SheetHeader>
      <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-5 py-4 leading-normal">
        {notice}
        <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-2">
          {(
            [
              ["id", detail.code],
              ["time", detail.date],
              ["actor", detail.actor],
              ["module", detail.module],
              ["result", detail.result],
              ["device", detail.device],
            ] as const
          ).map(([key, value]) => (
            <div key={key} className="contents">
              <dt className="text-muted-foreground">{t(($) => $.audit.detailLabels[key])}</dt>
              <dd className="min-w-0 wrap-anywhere">
                {key === "result" ? (
                  <Badge variant={resultTone[detail.result]}>
                    {t(($) => $.audit.results[detail.result])}
                  </Badge>
                ) : (
                  (value ?? t(($) => $.audit.notProvided))
                )}
              </dd>
            </div>
          ))}
        </dl>
        <h2 className="mt-4 mb-2 px-5 pt-3.5 pb-2 leading-[1.4] font-semibold tracking-[-0.01em]">
          {t(($) => $.audit.details)}
        </h2>
        <div className="mt-2 text-xs leading-normal text-muted-foreground">
          {detail.details.length > 0 ? (
            <ul>
              {detail.details.map((line) => (
                <li key={line} className="whitespace-pre-line wrap-anywhere">
                  {line}
                </li>
              ))}
            </ul>
          ) : (
            <p>{t(($) => $.audit.noDetails)}</p>
          )}
        </div>
        {action && (
          <Button
            variant="outline-subtle"
            size="sm"
            className="mt-3 justify-self-start rounded-md"
            isDisabled={locked}
            onPress={action.onAction}
          >
            {action.label}
          </Button>
        )}
        <p className="mt-3.5 flex items-center text-[0.8125rem] text-muted-foreground">
          <LockIcon aria-hidden className="relative -top-1 size-4 shrink-0" />
          {[t(($) => $.audit.immutable), detail.retention].filter(Boolean).join(" ")}
        </p>
      </div>
      <SheetFooter>
        <Button
          variant="outline-subtle"
          className="rounded-md px-4"
          isDisabled={locked}
          onPress={onClose}
        >
          {t(($) => $.audit.close)}
        </Button>
      </SheetFooter>
    </Sheet>
  );
}
