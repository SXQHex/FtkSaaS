import { useLayoutEffect, useRef, useState, type KeyboardEvent as CardKeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Avatar, AvatarFallback } from "@ftksaas/ui/components/avatar";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import {
  Kanban,
  KanbanBoard,
  KanbanColumn,
  KanbanItem,
  KanbanItemHandle,
} from "@ftksaas/ui/components/kanban";
import { Card, CardHeader, CardTitle, CardContent } from "@ftksaas/ui/components/card";
import { Button } from "@ftksaas/ui/components/button";
import { Badge } from "@ftksaas/ui/components/badge";
import type { CrmLossReason, CrmPipelineStage, CrmStageCount } from "@ftksaas/api-contracts";
import { cn } from "@ftksaas/ui/lib/utils";
import { formatDisplayNumber } from "@/lib/display-number";
import { personInitials } from "@/lib/person-initials";
export interface LeadRow {
  id: string;
  name: string;
  source: string;
  interest: string;
  stageKey: string | null;
  stageName: string | null;
  stageKind: CrmPipelineStage["kind"] | null;
  lossReason: CrmLossReason | null;
  assignedName: string | null;
  nextAction: string | null;
  due: string | null;
  overdue: boolean;
  tags: string[];
  movable: boolean;
}

export function LeadsBoard({
  rows,
  stages,
  stageCounts,
  showLateCounts = false,
  disabled,
  replacing = false,
  onSelect,
  onStage,
}: {
  rows: LeadRow[];
  stages: CrmPipelineStage[];
  stageCounts?: CrmStageCount[];
  showLateCounts?: boolean;
  disabled: boolean;
  replacing?: boolean;
  onSelect: (id: string) => void;
  onStage?: (id: string, stage: string) => void;
}) {
  const { t } = useTranslation();
  const unassignedCount = stageCounts
    ?.filter((row) => !stages.some((stage) => stage.key === row.stage_key))
    .reduce((sum, row) => sum + row.count, 0);
  const columnCount = (key: string) =>
    key === "__unassigned"
      ? unassignedCount
      : stageCounts?.find((row) => row.stage_key === key)?.count;
  const stageKeys = stages.map((stage) => stage.key);
  const columns = Object.fromEntries(stageKeys.map((key) => [key, [] as LeadRow[]]));
  if (unassignedCount) columns.__unassigned = [];
  for (const row of rows) {
    const key = row.stageKey && stageKeys.includes(row.stageKey) ? row.stageKey : "__unassigned";
    (columns[key] ??= []).push(row);
  }
  const [preview, setPreview] = useState<Record<string, LeadRow[]>>(),
    dragging = useRef(false);
  const value = preview ?? columns;
  const boardRef = useRef<HTMLDivElement>(null),
    activeHandle = useRef<string | undefined>(undefined),
    keyboardDrag = useRef(false);
  useLayoutEffect(() => {
    if (!keyboardDrag.current || !activeHandle.current) return;
    const handle = boardRef.current?.querySelector<HTMLElement>(
      `[data-lead-handle="${CSS.escape(activeHandle.current)}"]`,
    );
    if (handle && document.activeElement !== handle) {
      handle
        .closest('[data-slot="kanban-item"]')
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
      handle.focus({ preventScroll: true });
    }
  }, [preview]);
  const stageLabel = (key: string) =>
    stages.find((stage) => stage.key === key)?.name ?? t(($) => $.leads.noStageGroup);
  const itemName = (id: unknown) =>
    rows.find((row) => row.id === String(id))?.name ?? t(($) => $.leads.candidate);
  function handleCardKeys(event: CardKeyboardEvent<HTMLButtonElement>, row: LeadRow) {
    if (event.key === "Enter" && !event.altKey && !dragging.current) {
      event.preventDefault();
      event.stopPropagation();
      onSelect(row.id);
      return;
    }
    if (
      !event.altKey ||
      (event.key !== "ArrowRight" && event.key !== "ArrowLeft") ||
      dragging.current
    )
      return;
    const current = stageKeys.indexOf(row.stageKey ?? "");
    if (!row.movable || !onStage || current < 0) return;
    event.preventDefault();
    const destination = stageKeys[current + (event.key === "ArrowRight" ? 1 : -1)];
    if (destination) onStage(row.id, destination);
  }
  return (
    <div
      ref={boardRef}
      role="region"
      aria-label={t(($) => $.leads.boardRegion)}
      tabIndex={0}
      className="min-w-0 overflow-x-auto px-5 pt-1 pb-5 focus-visible:outline focus-visible:outline-foreground focus-visible:-outline-offset-2"
    >
      <Kanban
        value={value}
        getItemValue={(row) => row.id}
        onValueChange={(next) => {
          if (dragging.current) setPreview(next);
        }}
        onDragStart={(event) => {
          activeHandle.current = String(event.active.id);
          keyboardDrag.current = event.activatorEvent instanceof KeyboardEvent;
          dragging.current = true;
        }}
        onDragCancel={() => {
          dragging.current = false;
          activeHandle.current = undefined;
          keyboardDrag.current = false;
          setPreview(undefined);
        }}
        onDragEnd={(event) => {
          // The sortable preview is the actual destination after a drag-over.
          // Native keyboard sensors (notably WebKit) can finish with `over=null`
          // after the focused handle is moved across columns. In that case,
          // use the preview's current column rather than discarding the move.
          const previewColumn = preview
            ? Object.keys(preview).find((key) =>
                preview[key]?.some((item) => item.id === event.active.id),
              )
            : undefined;
          const overColumn = event.over
            ? Object.keys(value).find(
                (key) =>
                  key === event.over?.id || value[key].some((item) => item.id === event.over?.id),
              )
            : undefined;
          const key = previewColumn ?? overColumn;
          const row = rows.find((item) => item.id === event.active.id);
          dragging.current = false;
          activeHandle.current = undefined;
          keyboardDrag.current = false;
          setPreview(undefined);
          if (!disabled && row?.movable && key && key !== "__unassigned" && key !== row.stageKey)
            onStage?.(row.id, key);
        }}
        accessibility={{
          screenReaderInstructions: { draggable: t(($) => $.leads.dragInstructions) },
          announcements: {
            onDragStart: ({ active }) => t(($) => $.leads.dragStart, { name: itemName(active.id) }),
            onDragOver: ({ active, over }) =>
              over
                ? t(($) => $.leads.dragOver, {
                    name: itemName(active.id),
                    stage: stageLabel(
                      Object.keys(value).find(
                        (key) => key === over.id || value[key].some((row) => row.id === over.id),
                      ) ?? "",
                    ),
                  })
                : undefined,
            onDragEnd: ({ active }) => t(($) => $.leads.dragEnd, { name: itemName(active.id) }),
            onDragCancel: ({ active }) =>
              t(($) => $.leads.dragCancel, { name: itemName(active.id) }),
          },
        }}
      >
        <KanbanBoard
          aria-orientation={undefined}
          className={cn("flex h-auto w-full items-stretch gap-3", replacing && "opacity-60")}
        >
          {Object.entries(value).map(([key, items]) => {
            const stage = stages.find((stage) => stage.key === key);
            const late =
              showLateCounts && stage?.kind === "open"
                ? (columns[key] ?? []).filter((item) => item.overdue).length
                : 0;
            return (
              <KanbanColumn
                key={key}
                value={key}
                className={cn(
                  "h-auto min-h-56 w-auto shrink-0 gap-0 rounded-(--radius) border-transparent bg-muted/55! p-0",
                  stage?.kind === "open" ? "grow basis-50" : "basis-40 opacity-[.92]",
                )}
              >
                <div className="flex items-center gap-2 px-3 pt-3 pb-2">
                  <h2 className="text-[0.8125rem] leading-normal font-medium">{stageLabel(key)}</h2>
                  {late > 0 && (
                    <Badge variant="destructive-outline" className="shrink-0 tabular-nums">
                      {t(($) => $.leads.columnLate, { count: late })}
                    </Badge>
                  )}
                  <Badge variant="counter" className="ml-auto font-medium tabular-nums">
                    {columnCount(key) === undefined ? "—" : formatDisplayNumber(columnCount(key)!)}
                  </Badge>
                </div>
                <div className="grid content-start gap-2 px-2 pb-2">
                  {items.map((row) => (
                    <KanbanItem
                      key={row.id}
                      value={row.id}
                      disabled={disabled || !row.movable || !onStage}
                      render={<Card />}
                      className="relative min-w-0 gap-1.5 rounded-(--radius) px-3 py-2.5 has-focus-visible:ring-2 has-focus-visible:ring-ring motion-reduce:transition-none data-dragging:opacity-45 data-disabled:opacity-100 data-disabled:pointer-events-auto"
                    >
                      <CardHeader className="flex flex-row items-center gap-2 p-0">
                        <Avatar size="sm" aria-hidden="true">
                          <AvatarFallback className="group-data-[size=sm]/avatar:text-[0.625rem]">
                            {personInitials(row.name)}
                          </AvatarFallback>
                        </Avatar>
                        <CardTitle className="min-w-0 flex-1 truncate text-sm leading-normal font-medium">
                          {row.name}
                        </CardTitle>
                        {row.assignedName && (
                          <span
                            className="ml-auto shrink-0 text-[0.6875rem] text-muted-foreground"
                            title={`${t(($) => $.leads.owner)}: ${row.assignedName}`}
                          >
                            {personInitials(row.assignedName)}
                          </span>
                        )}
                      </CardHeader>
                      <CardContent className="flex min-w-0 flex-col gap-1.5 p-0">
                        <div className="flex flex-wrap gap-1">
                          <Badge variant="secondary">{row.interest}</Badge>
                          {row.tags.map((tag) => (
                            <Badge key={tag} variant="outline">
                              {tag}
                            </Badge>
                          ))}
                          {row.movable && !row.due && (
                            <Badge variant="destructive-outline">
                              {t(($) => $.leads.noFollowupPlan)}
                            </Badge>
                          )}
                        </div>
                        {row.lossReason ? (
                          <p className="text-xs leading-normal text-muted-foreground">
                            {t(($) => $.leads.lossReason)}:{" "}
                            {t(($) => $.leads.lossReasons[row.lossReason!])}
                          </p>
                        ) : row.nextAction ? (
                          <div className="leading-[1.3]">
                            <p>{row.nextAction}</p>
                            {row.due && (
                              <p
                                className={cn(
                                  "text-xs leading-[1.3] text-muted-foreground",
                                  row.overdue && "text-(--now)",
                                )}
                              >
                                {row.due}
                              </p>
                            )}
                          </div>
                        ) : (
                          <p className="text-xs leading-normal text-muted-foreground">
                            {t(($) => $.leads.noNext)}
                          </p>
                        )}
                      </CardContent>
                      {row.movable && onStage ? (
                        <KanbanItemHandle
                          data-lead-handle={row.id}
                          aria-label={row.name}
                          disabled={disabled}
                          onKeyDownCapture={(event) => handleCardKeys(event, row)}
                          onClick={() => {
                            if (!dragging.current) onSelect(row.id);
                          }}
                          className="absolute inset-0 rounded-(--radius) outline-offset-1 [-webkit-user-select:none]"
                        />
                      ) : (
                        <Button
                          variant="ghost"
                          className="absolute inset-0 size-full rounded-(--radius) hover:bg-transparent"
                          aria-label={row.name}
                          isDisabled={disabled}
                          onPress={() => onSelect(row.id)}
                        />
                      )}
                    </KanbanItem>
                  ))}
                  {items.length === 0 && (
                    <Empty className="px-2 py-4">
                      <EmptyDescription className="text-xs">
                        {t(($) => $.leads.emptyStage)}
                      </EmptyDescription>
                    </Empty>
                  )}
                </div>
              </KanbanColumn>
            );
          })}
        </KanbanBoard>
      </Kanban>
    </div>
  );
}
