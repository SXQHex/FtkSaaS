import type { ComponentProps, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Avatar, AvatarFallback } from "@ftksaas/ui/components/avatar";
import { Badge } from "@ftksaas/ui/components/badge";
import { Button } from "@ftksaas/ui/components/button";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import { FollowupSummaryList } from "./followup-summary-list";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@ftksaas/ui/components/table";
import { cn } from "@ftksaas/ui/lib/utils";
import { personInitials } from "@/lib/person-initials";

const dueGroups = ["late", "today", "week", "later"] as const;

type DueGroup = (typeof dueGroups)[number];

export interface LeadFollowupRow {
  id: string;
  name: string;
  kind: string;
  subject: string;
  note: string | null;
  due: string;
  dueAt: string;
  group: DueGroup;
  owner: string | null;
  completedAt: string | null;
  outcome?: string | null;
  completedLabel: string | null;
  /** Another person's lead can be read but its followup is not theirs to close. */
  readOnly?: boolean;
}

export function LeadFollowups({
  rows,
  disabled,
  replacing = false,
  onPerson,
  onActivity,
  children,
}: {
  rows: LeadFollowupRow[];
  children?: ReactNode;
  disabled: boolean;
  replacing?: boolean;
  onPerson: (id: string) => void;
  onActivity: (id: string, action: "complete" | "reschedule") => void;
}) {
  const { t } = useTranslation();
  const active = rows
    .filter((row) => !row.completedAt)
    .sort((left, right) => Date.parse(left.dueAt) - Date.parse(right.dueAt));
  const recent = rows
    .filter((row) => row.completedAt)
    .sort((left, right) => Date.parse(right.completedAt!) - Date.parse(left.completedAt!))
    .slice(0, 4);
  const headings = [
    t(($) => $.leads.candidate),
    t(($) => $.leads.next),
    t(($) => $.leads.when),
    t(($) => $.leads.owner),
    t(($) => $.leads.followupActions),
  ];
  return (
    <>
      {!active.length && (
        <Empty className="p-6 md:p-6">
          <EmptyDescription>{t(($) => $.leads.noOpenFollowups)}</EmptyDescription>
        </Empty>
      )}
      {dueGroups.map((group) => {
        const items = active.filter((row) => row.group === group);
        if (!items.length) return null;
        const label = t(($) => $.leads.followupGroups[group]);
        return (
          <section key={group}>
            <h2 className="mb-1 flex items-center gap-2 text-[0.8125rem] font-medium">
              {label}
              <Badge variant={group === "late" ? "destructive-outline" : "secondary"}>
                {items.length}
              </Badge>
            </h2>
            <Table
              aria-label={label}
              scrollRegionLabel={label}
              className={cn(
                "min-w-2xl leading-normal [&_td]:border-t [&_td]:whitespace-normal",
                replacing && "opacity-60",
              )}
            >
              <TableHeader className="sr-only">
                {headings.map((heading, index) => (
                  <TableHead key={heading} isRowHeader={index === 0}>
                    {heading}
                  </TableHead>
                ))}
              </TableHeader>
              <TableBody>
                {items.map((row) => (
                  <TableRow
                    key={row.id}
                    id={row.id}
                    textValue={row.name}
                    onAction={disabled ? undefined : () => onPerson(row.id)}
                    className="border-0 hover:bg-transparent"
                  >
                    <TableCell>
                      <span className="flex items-center gap-2.5">
                        <Avatar className="size-6" aria-hidden="true">
                          <AvatarFallback>{personInitials(row.name)}</AvatarFallback>
                        </Avatar>
                        <span className="grid leading-[1.3]">
                          <span>{row.name}</span>
                          <small className="text-xs leading-[1.3] text-muted-foreground">
                            {row.subject}
                          </small>
                        </span>
                      </span>
                    </TableCell>
                    <TableCell>
                      <span className="grid justify-items-start leading-[1.3]">
                        <span>{row.note ?? row.kind}</span>
                        {row.note && (
                          <small className="text-xs leading-[1.3] text-muted-foreground">
                            {row.kind}
                          </small>
                        )}
                      </span>
                    </TableCell>
                    <TableCell className="tabular-nums">
                      <span
                        className={cn(
                          group === "late" && "font-medium text-(--now)",
                          group === "today" && "font-medium",
                        )}
                      >
                        {row.due}
                      </span>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {row.owner ?? t(($) => $.leads.unassigned)}
                    </TableCell>
                    <TableCell
                      focusMode="child"
                      render={
                        disabled
                          ? undefined
                          : (props) => (
                              // Keep the grid cell programmatically reachable and let its buttons own tab focus.
                              <td {...(props as ComponentProps<"td">)} tabIndex={-1} />
                            )
                      }
                    >
                      {!row.readOnly && (
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="outline-subtle"
                            size="sm"
                            className="rounded-lg"
                            isDisabled={disabled}
                            onPress={() => onActivity(row.id, "complete")}
                          >
                            {t(($) => $.leads.completeFollowup)}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            isDisabled={disabled}
                            onPress={() => onActivity(row.id, "reschedule")}
                          >
                            {t(($) => $.leads.postponeFollowup)}
                          </Button>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
        );
      })}
      {children}
      {recent.length > 0 && (
        <section>
          <h2 className="mb-1 text-[0.8125rem] font-medium">{t(($) => $.leads.recentFollowups)}</h2>
          <FollowupSummaryList
            entries={recent.map((row) => ({
              id: row.id,
              label: `${row.name} · ${row.note ?? row.kind}`,
              value: row.completedLabel,
              detail: row.outcome,
            }))}
          />
        </section>
      )}
    </>
  );
}
