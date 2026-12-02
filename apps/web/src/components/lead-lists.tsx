import { Field, FieldLabel } from "@ftksaas/ui/components/field";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { useTranslation } from "react-i18next";
import { LockKeyholeIcon } from "lucide-react";
import { Avatar, AvatarFallback } from "@ftksaas/ui/components/avatar";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@ftksaas/ui/components/table";
import { Button } from "@ftksaas/ui/components/button";
import { Badge } from "@ftksaas/ui/components/badge";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import {
  ItemGroup,
  Item,
  ItemContent,
  ItemTitle,
  ItemDescription,
} from "@ftksaas/ui/components/item";
import { personInitials } from "@/lib/person-initials";
export interface LeadActivityRow {
  id: string;
  name: string;
  kind: string;
  note: string | null;
  due: string | null;
  outcome: string | null;
  owner: string | null;
}
export function LeadActivitiesView({
  rows,
  onOpen,
  onAdd,
  disabled = false,
  outcomeLabel,
  showOutcome = true,
  showHint = true,
}: {
  rows: LeadActivityRow[];
  onOpen?: (id: string) => void;
  onAdd?: () => void;
  disabled?: boolean;
  outcomeLabel?: string;
  showOutcome?: boolean;
  showHint?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      {(showHint || onAdd) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {showHint && (
            <p className="text-sm text-muted-foreground">{t(($) => $.leads.activitiesHint)}</p>
          )}
          {onAdd && (
            <Button size="sm" variant="outline" isDisabled={disabled} onPress={onAdd}>
              {t(($) => $.leads.modes.activity)}
            </Button>
          )}
        </div>
      )}
      <Table aria-label={t(($) => $.leads.sections)}>
        <TableHeader>
          {[
            t(($) => $.leads.next),
            t(($) => $.leads.candidate),
            t(($) => $.leads.when),
            t(($) => $.leads.owner),
            ...(showOutcome ? [outcomeLabel ?? t(($) => $.leads.outcome)] : []),
          ].map((label, index) => (
            <TableHead id={label} isRowHeader={index === 0} key={label}>
              {label}
            </TableHead>
          ))}
        </TableHeader>
        <TableBody
          renderEmptyState={() => (
            <Empty>
              <EmptyDescription>{t(($) => $.leads.noActivities)}</EmptyDescription>
            </Empty>
          )}
        >
          {rows.map((row) => (
            <TableRow id={row.id} key={row.id} textValue={row.name}>
              <TableCell>
                <Button
                  variant="link"
                  className="h-auto p-0 text-left whitespace-normal"
                  isDisabled={disabled || !onOpen}
                  onPress={() => onOpen?.(row.id)}
                >
                  {row.note ?? row.kind}
                </Button>
              </TableCell>
              <TableCell>{row.name}</TableCell>
              <TableCell>{row.due ?? "—"}</TableCell>
              <TableCell>{row.owner ?? t(($) => $.leads.unassigned)}</TableCell>
              {showOutcome && <TableCell>{row.outcome ?? "—"}</TableCell>}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
export interface LeadApplicationRow {
  id: string;
  name: string;
  contact: string | null;
  interest: string;
  submitted: string;
  consent: number | null;
  suggestions: number | null;
  state: "pending" | "reviewed" | "closed";
}
export function LeadApplicationsView({
  rows,
  onOpen,
  disabled = false,
}: {
  rows: LeadApplicationRow[];
  onOpen?: (id: string) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <p className="flex items-start gap-2 text-xs leading-[1.5] text-muted-foreground">
        <LockKeyholeIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
        {t(($) => $.leads.applicationsDrawingNote)}
      </p>
      <Table
        aria-label={t(($) => $.leads.tabs.apps)}
        scrollRegionLabel={t(($) => $.leads.tabs.apps)}
        className="min-w-[44rem] leading-[1.5] [&_th]:leading-[1.5] [&_th:last-child]:text-left [&_td:last-child]:text-left"
      >
        <TableHeader>
          {[
            t(($) => $.leads.applicant),
            t(($) => $.leads.applicationInterest),
            t(($) => $.leads.submitted),
            t(($) => $.leads.consent),
            t(($) => $.leads.suggestions),
          ].map((label, index) => (
            <TableHead id={label} isRowHeader={index === 0} key={label}>
              {label}
            </TableHead>
          ))}
        </TableHeader>
        <TableBody
          renderEmptyState={() => (
            <Empty>
              <EmptyDescription>{t(($) => $.leads.noApplications)}</EmptyDescription>
            </Empty>
          )}
        >
          {rows.map((row) => (
            <TableRow
              id={row.id}
              key={row.id}
              textValue={row.name}
              onAction={disabled || !onOpen ? undefined : () => onOpen(row.id)}
            >
              <TableCell>
                <span className="flex items-center gap-2.5">
                  <Avatar className="size-6" aria-hidden="true">
                    <AvatarFallback>{personInitials(row.name)}</AvatarFallback>
                  </Avatar>
                  <span className="grid leading-[1.3]">
                    <Button
                      variant="ghost"
                      className="min-h-6 justify-start p-0 text-left font-normal hover:bg-transparent"
                      aria-describedby={
                        row.contact ? `lead-application-contact-${row.id}` : undefined
                      }
                      isDisabled={disabled || !onOpen}
                      onPress={() => onOpen?.(row.id)}
                    >
                      {row.name}
                    </Button>
                    {row.contact && (
                      <span
                        id={`lead-application-contact-${row.id}`}
                        className="text-xs text-muted-foreground"
                      >
                        {row.contact}
                      </span>
                    )}
                  </span>
                </span>
              </TableCell>
              <TableCell>{row.interest}</TableCell>
              <TableCell className="text-muted-foreground tabular-nums">{row.submitted}</TableCell>
              <TableCell>
                {row.consent === null ? (
                  <span className="text-muted-foreground">-</span>
                ) : (
                  <Badge variant={row.consent > 0 ? "success" : "destructive-outline"}>
                    {row.consent > 0
                      ? t(($) => $.leads.consentCount, { value: row.consent })
                      : t(($) => $.leads.noConsent)}
                  </Badge>
                )}
              </TableCell>
              <TableCell>
                {row.state !== "pending" ? (
                  <span className="text-muted-foreground">
                    {t(($) => $.leads.applicationStates[row.state])}
                  </span>
                ) : row.suggestions ? (
                  <Badge>{t(($) => $.leads.matchSuggestion)}</Badge>
                ) : (
                  <span className="text-muted-foreground">-</span>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
export function LeadHistoryView({ rows }: { rows: LeadActivityRow[] }) {
  const { t } = useTranslation();
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-medium">{t(($) => $.leads.history)}</h3>
      <ItemGroup>
        {rows.map((row) => (
          <Item key={row.id} role="listitem" size="xs">
            <ItemContent>
              <ItemTitle>{row.kind}</ItemTitle>
              <ItemDescription>
                {[row.note, row.due, row.outcome].filter(Boolean).join(" · ")}
              </ItemDescription>
            </ItemContent>
          </Item>
        ))}
      </ItemGroup>
      {!rows.length && (
        <p className="text-sm text-muted-foreground">{t(($) => $.leads.noActivities)}</p>
      )}
    </section>
  );
}

const followupKinds = ["manual", "renewal_due", "inactive_student", "automation_followup"] as const;
export type LeadFollowupKind = (typeof followupKinds)[number];
export function LeadFollowupPicker({
  value,
  onChange,
  disabled,
  advanced = true,
}: {
  value: LeadFollowupKind;
  onChange: (value: LeadFollowupKind) => void;
  disabled: boolean;
  advanced?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <search aria-label={t(($) => $.leads.followupKind)}>
      <Field>
        <FieldLabel htmlFor="lead-followup-kind">{t(($) => $.leads.followupKind)}</FieldLabel>
        <NativeSelect
          id="lead-followup-kind"
          name="followup-kind"
          value={value}
          disabled={disabled}
          onChange={(event) => {
            const next = followupKinds.find((kind) => kind === event.target.value);
            if (next) onChange(next);
          }}
        >
          {followupKinds
            .filter((kind) => advanced || kind === "manual")
            .map((kind) => (
              <NativeSelectOption key={kind} value={kind}>
                {t(($) => $.leads.followupKinds[kind])}
              </NativeSelectOption>
            ))}
        </NativeSelect>
      </Field>
    </search>
  );
}
