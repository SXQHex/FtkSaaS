import { useTranslation } from "react-i18next";
import { BanIcon } from "lucide-react";
import { Button } from "@ftksaas/ui/components/button";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@ftksaas/ui/components/card";
import { Badge } from "@ftksaas/ui/components/badge";
import { RadioGroup, RadioGroupItem } from "@ftksaas/ui/components/radio-group";
import {
  Field,
  FieldGroup,
  FieldSet,
  FieldLegend,
  FieldLabel,
  FieldError,
} from "@ftksaas/ui/components/field";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import { Textarea } from "@ftksaas/ui/components/textarea";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@ftksaas/ui/components/table";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from "@ftksaas/ui/components/alert-dialog";
import {
  ItemGroup,
  Item,
  ItemContent,
  ItemTitle,
  ItemDescription,
} from "@ftksaas/ui/components/item";
import { cn } from "@ftksaas/ui/lib/utils";
import { PendingButton } from "./completion-notice";
import type { MergeDetail } from "./merge-view";

interface ComparisonProps {
  detail: MergeDetail;
  keptRecord: "0" | "1";
  locked: boolean;
  onKeep?: (record: "0" | "1") => void;
}

export function MergeComparisonCard({ detail, keptRecord, locked, onKeep }: ComparisonProps) {
  const { t } = useTranslation();
  const unavailable = t(($) => $.peopleMerge.unavailable);
  return (
    <Card className="min-w-0 gap-3.5 pt-4 pb-4">
      <CardHeader className="gap-0.5 px-5">
        <CardTitle>
          <h2 className="leading-[1.4] tracking-[-0.01em]">{detail.title}</h2>
        </CardTitle>
        <CardDescription className="leading-normal">{detail.description}</CardDescription>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3.5 px-5">
        <FieldSet>
          <FieldLegend variant="label" className="sr-only">
            {t(($) => $.peopleMerge.keepLabel)}
          </FieldLegend>
          <RadioGroup
            className="gap-2"
            value={keptRecord}
            onChange={(value) => {
              if (value === "0" || value === "1") onKeep?.(value);
            }}
            isDisabled={locked || !onKeep}
            aria-label={t(($) => $.peopleMerge.keepLabel)}
          >
            {detail.records.map((record, index) => (
              <Field
                key={index}
                orientation="horizontal"
                className="items-start gap-2.5 rounded-lg border px-3 py-2.5 has-data-selected:border-foreground"
              >
                <RadioGroupItem
                  id={`merge-keep-${index}`}
                  value={String(index)}
                  aria-describedby={`merge-keep-detail-${index}`}
                  className="mt-0.5 border-muted-foreground/75 bg-transparent"
                />
                <FieldLabel
                  htmlFor={`merge-keep-${index}`}
                  className="flex min-w-0 flex-1 flex-col items-start gap-0 leading-normal whitespace-normal"
                >
                  <span>{t(($) => $.peopleMerge.keepRecord, { number: index + 1 })}</span>
                  <span
                    id={`merge-keep-detail-${index}`}
                    className="text-xs leading-normal font-normal text-muted-foreground"
                  >
                    {record.description}
                  </span>
                </FieldLabel>
              </Field>
            ))}
          </RadioGroup>
        </FieldSet>
        <Table
          aria-label={t(($) => $.peopleMerge.comparisonLabel)}
          scrollRegionLabel={t(($) => $.peopleMerge.comparisonLabel)}
          className="min-w-lg leading-normal"
        >
          <TableHeader>
            <TableHead isRowHeader className="h-auto w-34 px-0 pb-2 text-xs leading-normal">
              <span className="sr-only">{t(($) => $.peopleMerge.field)}</span>
            </TableHead>
            {detail.records.map((record, index) => (
              <TableHead
                key={index}
                className={cn(
                  "h-auto pr-4 pb-2 pl-0 text-xs leading-normal last:text-left",
                  keptRecord === String(index) && "text-foreground",
                )}
              >
                {t(($) => $.peopleMerge.record, { number: index + 1 })}
                <span className="sr-only"> {record.name}</span>
                {keptRecord === String(index) && (
                  <Badge variant="success" className="ml-1.5">
                    {t(($) => $.peopleMerge.kept)}
                  </Badge>
                )}
              </TableHead>
            ))}
          </TableHeader>
          <TableBody>
            {detail.comparison.map((row) => (
              <TableRow key={row.field} className="hover:bg-transparent">
                <TableCell className="py-2.25 pr-4 pl-0 align-top text-muted-foreground">
                  {t(($) => $.peopleMerge.fields[row.field])}
                </TableCell>
                {row.values.map((value, index) => (
                  <TableCell
                    key={index}
                    className={cn(
                      "py-2.25 pr-4 pl-0 align-top wrap-anywhere whitespace-pre-line last:text-left",
                      row.values[0] !== row.values[1] && "font-medium",
                    )}
                  >
                    {value === t(($) => $.peopleMerge.accountLinked) ? (
                      <Badge variant="success">{value}</Badge>
                    ) : (
                      (value ?? (
                        <span className="text-muted-foreground">
                          <span aria-hidden="true">{unavailable}</span>
                          <span className="sr-only">{t(($) => $.peopleMerge.unknown)}</span>
                        </span>
                      ))
                    )}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

export interface MergeReviewActions {
  reason: string;
  reviewed: boolean;
  locked: boolean;
  applying: boolean;
  canApply: boolean;
  hasPreview: boolean;
  reasonError?: string;
  onReason?: (value: string) => void;
  onReasonBlur?: () => void;
  onReviewed: (checked: boolean) => void;
  onRetryPreview?: () => void;
  onApply: () => void;
  onDismiss?: () => void;
  applyLabel?: string;
  reviewHint?: string;
}

export function MergeImpactCard({
  detail,
  keptRecord,
  reason,
  reviewed,
  locked,
  applying,
  canApply,
  hasPreview,
  reasonError,
  onReason,
  onReasonBlur,
  onReviewed,
  onRetryPreview,
  onApply,
  onDismiss,
  applyLabel,
  reviewHint,
}: MergeReviewActions & { detail: MergeDetail; keptRecord: "0" | "1" }) {
  const { t } = useTranslation();
  const keep = Number(keptRecord) + 1;
  return (
    <Card className="min-w-0 gap-0 pt-4 pb-0">
      <CardHeader className="gap-0.5 px-5">
        <CardTitle>
          <h2 className="leading-[1.4] tracking-[-0.01em]">
            {t(($) => $.peopleMerge.impactTitle)}
          </h2>
        </CardTitle>
        <CardDescription className="leading-normal">
          {t(($) => $.peopleMerge.impactDescription, { keep, other: 3 - keep })}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 px-5 pt-3.5 pb-4">
        <ItemGroup className="gap-0 overflow-hidden rounded-[0.625rem] border">
          {detail.effects.map((effect) => (
            <Item
              key={effect.label}
              role="listitem"
              className="rounded-none border-0 border-b px-3 py-2.5 last:border-b-0"
            >
              <ItemContent className="gap-0.5">
                <ItemTitle className="flex w-full items-start justify-between gap-3 leading-normal">
                  <span className="font-normal">{effect.label}</span>
                  <strong className="text-right font-semibold">{effect.value}</strong>
                </ItemTitle>
                {effect.description && (
                  <ItemDescription className="text-[0.8125rem] leading-normal">
                    {effect.description}
                  </ItemDescription>
                )}
              </ItemContent>
            </Item>
          ))}
        </ItemGroup>
        {detail.blockers.map((blocker) => (
          <Alert key={blocker} variant="destructive">
            <BanIcon />
            <AlertDescription>{blocker}</AlertDescription>
          </Alert>
        ))}
        <form
          id="person-merge"
          method="post"
          aria-label={t(($) => $.peopleMerge.title)}
          onSubmit={(event) => {
            event.preventDefault();
            if (canApply && !locked) onApply();
          }}
        >
          <FieldGroup className="gap-3">
            <Field className="gap-1" data-invalid={Boolean(reasonError)}>
              <FieldLabel
                htmlFor="merge-reason"
                className="flex w-full flex-wrap justify-between gap-x-2"
              >
                {t(($) => $.peopleMerge.reason)}
                <span id="merge-reason-help" className="text-xs font-normal text-muted-foreground">
                  {t(($) => $.peopleMerge.reasonHelp)}
                </span>
              </FieldLabel>
              <Textarea
                id="merge-reason"
                name="reason"
                rows={2}
                maxLength={2000}
                required
                value={reason}
                disabled={locked || !onReason}
                onChange={(event) => onReason?.(event.target.value)}
                onBlur={onReasonBlur}
                aria-invalid={Boolean(reasonError)}
                aria-describedby={
                  reasonError ? "merge-reason-help merge-reason-error" : "merge-reason-help"
                }
                placeholder={t(($) => $.peopleMerge.reasonPlaceholder)}
                className="min-h-16 resize-y rounded-lg border-input bg-transparent px-3 text-sm leading-normal shadow-xs"
              />
              {reasonError && <FieldError id="merge-reason-error">{reasonError}</FieldError>}
            </Field>
            <Field
              orientation="horizontal"
              className="items-start gap-2.5 rounded-lg border px-3 py-2.5"
            >
              <Checkbox
                id="merge-reviewed"
                name="reviewed"
                isRequired
                isSelected={reviewed}
                onChange={onReviewed}
                isDisabled={locked}
                className="mt-0.5 border-muted-foreground/75 bg-transparent"
              />
              <FieldLabel
                htmlFor="merge-reviewed"
                className="flex flex-col items-start gap-0 leading-normal"
              >
                <span>{t(($) => $.peopleMerge.reviewed)}</span>
                <span className="text-xs leading-normal font-normal text-muted-foreground">
                  {reviewHint ?? t(($) => $.peopleMerge.irreversible)}
                </span>
              </FieldLabel>
            </Field>
          </FieldGroup>
        </form>
        {onRetryPreview && (
          <Button
            variant="outline-subtle"
            size="sm"
            className="self-start"
            onPress={onRetryPreview}
          >
            {t(($) => $.peopleMerge.freshPreview)}
          </Button>
        )}
        {!hasPreview && reason.trim() && !reasonError && locked && (
          <span role="status" className="sr-only">
            {t(($) => $.peopleMerge.loading)}
          </span>
        )}
      </CardContent>
      <CardFooter className="flex-wrap justify-between gap-2 border-t px-5 py-2.5 [.border-t]:pt-2.5">
        {onDismiss && (
          <AlertDialogTrigger>
            <Button variant="ghost" isDisabled={locked}>
              {t(($) => $.peopleMerge.notDuplicate)}
            </Button>
            <AlertDialog>
              <AlertDialogHeader>
                <AlertDialogTitle>{t(($) => $.peopleMerge.notDuplicateTitle)}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t(($) => $.peopleMerge.notDuplicateDescription)}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t(($) => $.peopleMerge.cancel)}</AlertDialogCancel>
                <Button slot="close" onPress={onDismiss}>
                  {t(($) => $.peopleMerge.notDuplicate)}
                </Button>
              </AlertDialogFooter>
            </AlertDialog>
          </AlertDialogTrigger>
        )}
        <PendingButton
          type="submit"
          form="person-merge"
          pending={applying}
          isDisabled={!canApply || locked}
        >
          {applyLabel ?? t(($) => $.peopleMerge.apply)}
        </PendingButton>
      </CardFooter>
    </Card>
  );
}
