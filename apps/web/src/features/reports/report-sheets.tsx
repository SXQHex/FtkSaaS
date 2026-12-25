import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Sheet,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@ftksaas/ui/components/sheet";
import { Field, FieldGroup, FieldLabel, FieldDescription } from "@ftksaas/ui/components/field";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Input } from "@ftksaas/ui/components/input";
import { PendingButton } from "@/components/completion-notice";
import { Button } from "@ftksaas/ui/components/button";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import { Card, CardHeader, CardTitle, CardDescription } from "@ftksaas/ui/components/card";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { Progress } from "@ftksaas/ui/components/progress";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@ftksaas/ui/components/table";
export type ExportReportKind = "summary" | "collections" | "debtors" | "earnings" | "crm";
export function ReportExportSheet({
  kind,
  onKind,
  period,
  retry = false,
  days,
  fileDescription,
  preparation,
  notice,
  error,
  reviewed,
  onReviewed,
  onStart,
  onClose,
  locked = false,
  pending,
  canStart = true,
  unsupported = [],
  basicSales,
}: {
  kind: ExportReportKind | "";
  onKind: (kind: ExportReportKind | "") => void;
  period: string;
  retry?: boolean;
  days?: number;
  fileDescription: string;
  preparation: string;
  notice?: ReactNode;
  error?: string;
  reviewed: boolean;
  onReviewed: (value: boolean) => void;
  onStart: () => void;
  onClose: () => void;
  locked?: boolean;
  pending: boolean;
  canStart?: boolean;
  basicSales?: boolean;
  unsupported?: ExportReportKind[];
}) {
  const { t } = useTranslation(),
    form = useId();
  return (
    <Sheet
      isOpen
      side="right"
      isDismissable={!locked}
      isKeyboardDismissDisabled={locked}
      onOpenChange={(open) => {
        if (!open && !locked) onClose();
      }}
      showCloseButton={!locked}
      closeButtonStyle="ghost"
      closeLabel={t(($) => $.reports.closeSheet)}
    >
      <SheetHeader className="pe-16">
        <SheetTitle className="leading-[1.4] tracking-[-0.01em]">
          {t(($) => (retry ? $.reports.exportRetryTitle : $.reports.exportTitle))}
        </SheetTitle>
        <SheetDescription className="leading-normal">
          {period} · {t(($) => $.reports.csv)}
        </SheetDescription>
      </SheetHeader>
      <form
        id={form}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!locked && canStart) onStart();
        }}
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4"
      >
        <FieldGroup className="gap-4">
          {!retry && (
            <Field>
              <FieldLabel htmlFor={`${form}-kind`}>{t(($) => $.reports.report)}</FieldLabel>
              <NativeSelect
                className="w-full [&>select]:border-(--control-outline-border) [&>select]:h-9 [&>select]:rounded-lg"
                id={`${form}-kind`}
                value={kind}
                disabled={locked}
                onChange={(e) => onKind(e.target.value as ExportReportKind | "")}
              >
                {(["summary", "collections", "debtors", "earnings", "crm"] as const).map((key) => (
                  <NativeSelectOption key={key} value={key} disabled={unsupported.includes(key)}>
                    {t(($) =>
                      key === "summary" && basicSales
                        ? $.reports.basicSales
                        : $.reports.reportKinds[key],
                    )}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          )}
          <ul className="mt-2 divide-y rounded-[0.625rem] border">
            {[
              [
                t(($) => (retry ? $.reports.exportSourceDate : $.reports.period)),
                days ? t(($) => $.reports.days, { count: days }) : period,
                days ? period : null,
              ],
              [t(($) => $.reports.file), t(($) => $.reports.csv), fileDescription],
              [t(($) => $.reports.preparation), preparation, t(($) => $.reports.preparationHint)],
            ].map(([label, value, hint]) => (
              <li key={label} className="grid gap-0.5 px-3 py-2.5 text-sm leading-normal">
                <div className="flex justify-between gap-3">
                  <span>{label}</span>
                  <b className="tabular-nums">{value}</b>
                </div>
                {hint && (
                  <span className="text-[0.8125rem] leading-normal text-muted-foreground">
                    {hint}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {notice}
          <Field orientation="horizontal">
            <Checkbox
              id={`${form}-review`}
              isSelected={reviewed}
              isDisabled={locked}
              onChange={onReviewed}
            />
            <FieldLabel htmlFor={`${form}-review`}>
              {t(($) => (retry ? $.reports.exportRetryReview : $.reports.exportReview))}
            </FieldLabel>
          </Field>
        </FieldGroup>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </form>
      <SheetFooter>
        <Button variant="outline-subtle" isDisabled={locked} onPress={onClose}>
          {t(($) => $.reports.cancel)}
        </Button>
        <PendingButton type="submit" form={form} pending={pending} isDisabled={locked || !canStart}>
          {t(($) => (retry ? $.reports.fileActions.retry : $.reports.exportStart))}
        </PendingButton>
      </SheetFooter>
    </Sheet>
  );
}
export type ImportStep = "file" | "preview" | "result" | "rows";
export type ImportRowFilter =
  | "all"
  | "problem"
  | "invalid"
  | "duplicate"
  | "pending"
  | "valid"
  | "applied"
  | "failed";
export interface ImportDisplayRow {
  id: string;
  number: string;
  name: string;
  contact: string;
  state: string;
  reason?: string;
  selectable?: boolean;
  selected?: boolean;
}
export interface ImportSummary {
  eligible: string;
  skipped: string;
  warnings: string;
}
export function ReportImportSheet({
  step,
  fileName,
  storedFile,
  limits,
  rows,
  summary,
  filter,
  onFilter,
  onFile,
  onTemplate,
  onPreview,
  onApply,
  onBack,
  onClose,
  onReadRows,
  onSelectRow,
  reviewed,
  onReviewed,
  progress,
  notice,
  error,
  locked = false,
  pending,
  canPreview = true,
  canApply = true,
  canTemplate = false,
  canReadRows = false,
  availableFilters = ["all", "problem", "invalid", "duplicate"],
}: {
  step: ImportStep;
  fileName: string;
  /** Yeniden yüklenmeden denetlenecek kayıtlı dosyanın adı. */
  storedFile?: string;
  limits: string;
  rows: ImportDisplayRow[];
  summary?: ImportSummary;
  filter: ImportRowFilter;
  onFilter: (filter: ImportRowFilter) => void;
  onFile: (file: File | undefined) => void;
  onTemplate: () => void;
  onPreview: () => void;
  onApply: () => void;
  onBack: () => void;
  onClose: () => void;
  onReadRows: () => void;
  onSelectRow: (id: string, selected: boolean) => void;
  reviewed: boolean;
  onReviewed: (value: boolean) => void;
  progress?: number;
  notice?: ReactNode;
  error?: string;
  locked?: boolean;
  pending: boolean;
  canPreview?: boolean;
  canApply?: boolean;
  canTemplate?: boolean;
  canReadRows?: boolean;
  availableFilters?: ImportRowFilter[];
}) {
  const { t } = useTranslation(),
    id = useId();
  const title =
    step === "preview"
      ? t(($) => $.reports.preview)
      : step === "rows"
        ? t(($) => $.reports.readRows)
        : t(($) => $.reports.importTitle);
  return (
    <Sheet
      isOpen
      side="right"
      isDismissable={!locked}
      isKeyboardDismissDisabled={locked}
      onOpenChange={(open) => {
        if (!open && !locked) onClose();
      }}
      showCloseButton={!locked}
      closeButtonStyle="ghost"
      closeLabel={t(($) => $.reports.closeSheet)}
    >
      <SheetHeader className="pe-16">
        <SheetTitle className="leading-[1.4] tracking-[-0.01em]">{title}</SheetTitle>
        <SheetDescription className="leading-normal">
          {step === "file"
            ? t(($) => $.reports.fileStep)
            : step === "preview"
              ? t(($) => $.reports.previewStep)
              : fileName || t(($) => $.reports.resultStep)}
        </SheetDescription>
      </SheetHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
        {notice}
        {step === "file" && storedFile !== undefined ? (
          <div>
            <p className="font-medium wrap-anywhere">{storedFile}</p>
            <p className="text-sm text-muted-foreground">{t(($) => $.reports.storedFileHint)}</p>
          </div>
        ) : step === "file" ? (
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor={`${id}-file`}>{t(($) => $.reports.importFile)}</FieldLabel>
              <FieldDescription id={`${id}-hint`}>
                {t(($) => $.reports.fileHint)} {limits}
              </FieldDescription>
              <Input
                id={`${id}-file`}
                type="file"
                accept=".csv,text/csv"
                disabled={locked}
                aria-describedby={`${id}-hint`}
                onChange={(e) => onFile(e.target.files?.[0])}
              />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="ghost"
                size="sm"
                isDisabled={locked || !canTemplate}
                onPress={onTemplate}
              >
                {t(($) => $.reports.template)}
              </Button>
            </div>
            <FieldDescription>{t(($) => $.reports.importHint)}</FieldDescription>
          </FieldGroup>
        ) : (
          <>
            {summary && (
              <div className="grid grid-cols-3 gap-3">
                {(["eligible", "skipped", "warnings"] as const).map((key) => (
                  <Card key={key}>
                    <CardHeader>
                      <CardDescription>{t(($) => $.reports[key])}</CardDescription>
                      <CardTitle className="break-words text-xl tabular-nums">
                        {summary[key]}
                      </CardTitle>
                    </CardHeader>
                  </Card>
                ))}
              </div>
            )}
            {progress !== undefined && (
              <Progress aria-label={t(($) => $.reports.importProgress)} value={progress} />
            )}
            {(step === "preview" || step === "rows") && (
              <>
                <ToggleGroup
                  aria-label={t(($) => $.reports.rowFilter)}
                  selectedKeys={[filter]}
                  selectionMode="single"
                  disallowEmptySelection
                  onSelectionChange={(keys) => {
                    const value = [...keys][0];
                    if (
                      !locked &&
                      typeof value === "string" &&
                      availableFilters.includes(value as ImportRowFilter)
                    )
                      onFilter(value as ImportRowFilter);
                  }}
                  isDisabled={locked}
                  variant="segmented"
                  spacing={0.5}
                  size="segmented"
                  className="max-w-full flex-wrap [&>button]:h-[1.625rem] [&>button]:px-2.5 [&>button]:text-[0.8125rem]"
                >
                  {availableFilters.map((key) => (
                    <ToggleGroupItem key={key} id={key}>
                      {t(($) => $.reports.filters[key])}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
                <div
                  role="region"
                  aria-label={t(($) => $.reports.rows)}
                  tabIndex={0}
                  className="shrink-0 overflow-x-auto rounded-md focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Table aria-label={t(($) => $.reports.rows)} className="min-w-[26rem]">
                    <TableHeader>
                      <TableHead isRowHeader>{t(($) => $.reports.columns.row)}</TableHead>
                      <TableHead>{t(($) => $.reports.columns.person)}</TableHead>
                      <TableHead>{t(($) => $.reports.columns.status)}</TableHead>
                    </TableHeader>
                    <TableBody renderEmptyState={() => <p>{t(($) => $.reports.empty)}</p>}>
                      {rows.map((row) => (
                        <TableRow key={row.id} id={row.id}>
                          <TableCell focusMode={row.selectable ? "child" : "cell"} className="py-6">
                            {row.selectable ? (
                              <Checkbox
                                aria-label={`${t(($) => $.reports.columns.row)} ${row.number}`}
                                isSelected={row.selected}
                                isDisabled={locked}
                                onChange={(selected) => onSelectRow(row.id, selected)}
                              >
                                {row.number}
                              </Checkbox>
                            ) : (
                              row.number
                            )}
                          </TableCell>
                          <TableCell>
                            <p className="break-words font-medium">{row.name}</p>
                            <p className="break-all text-sm text-muted-foreground">{row.contact}</p>
                          </TableCell>
                          <TableCell>
                            <p>{row.state}</p>
                            {row.reason && (
                              <p className="text-sm text-muted-foreground">{row.reason}</p>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </>
            )}
            {step === "preview" && (
              <Field orientation="horizontal">
                <Checkbox
                  id={`${id}-review`}
                  isSelected={reviewed}
                  isDisabled={locked}
                  onChange={onReviewed}
                />
                <FieldLabel htmlFor={`${id}-review`}>{t(($) => $.reports.importReview)}</FieldLabel>
              </Field>
            )}
            {step === "result" && <p>{t(($) => $.reports.importHint)}</p>}
          </>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </div>
      <SheetFooter className="flex-wrap">
        {step === "preview" && (
          <Button variant="ghost" isDisabled={locked} onPress={onBack}>
            {t(($) => $.reports.back)}
          </Button>
        )}
        <Button variant="outline-subtle" isDisabled={locked} onPress={onClose}>
          {step === "result" || step === "rows"
            ? t(($) => $.reports.close)
            : t(($) => $.reports.cancel)}
        </Button>
        {step === "file" && (
          <PendingButton pending={pending} isDisabled={locked || !canPreview} onPress={onPreview}>
            {t(($) => $.reports.preview)}
          </PendingButton>
        )}
        {step === "preview" && (
          <PendingButton pending={pending} isDisabled={locked || !canApply} onPress={onApply}>
            {t(($) => $.reports.importApply)}
          </PendingButton>
        )}
        {step === "result" && (
          <Button isDisabled={locked || !canReadRows} onPress={onReadRows}>
            {t(($) => $.reports.rows)}
          </Button>
        )}
      </SheetFooter>
    </Sheet>
  );
}
