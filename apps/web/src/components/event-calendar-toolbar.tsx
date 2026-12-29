import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CalendarController } from "@fullcalendar/react";
import { Button } from "@ftksaas/ui/components/button";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@ftksaas/ui/components/pagination";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { cn } from "@ftksaas/ui/lib/utils";

export interface EventCalendarToolbarProps {
  className?: string;
  controller: CalendarController;
  availableViews: string[];
  content?: ReactNode;
  /** Stands at the end of the period title. */
  titleAction?: ReactNode;
  disabled?: boolean;
  timeZone?: string;
  variant?: "card";
  addButton?: {
    isPrimary?: boolean;
    text?: string;
    hint?: string;
    click?: () => void;
  };
}

export function EventCalendarToolbar({
  className,
  controller,
  availableViews,
  addButton,
  content,
  titleAction,
  disabled = false,
  timeZone,
  variant,
}: EventCalendarToolbarProps) {
  const { t, i18n } = useTranslation();
  const buttons = controller.getButtonState();
  const inCard = variant === "card";
  const buttonVariant = inCard ? "outline-subtle" : "outline";
  const view = controller.view;
  const title = view?.title.replace(/\s*–\s*/g, " - ");
  const weekday =
    view?.type === "timeGridDay"
      ? new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language, {
          weekday: "short",
          timeZone: timeZone === "local" ? undefined : timeZone,
        }).format(view.currentStart)
      : undefined;

  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-3",
        inCard && "gap-x-3 gap-y-2 py-3",
        className,
      )}
    >
      <div className="flex items-center min-w-0 flex-wrap gap-2">
        {addButton && (
          <Button onPress={addButton.click} isDisabled={disabled} aria-label={addButton.hint}>
            {addButton.text}
          </Button>
        )}
        <Button
          onPress={() => controller.today()}
          isDisabled={disabled}
          aria-label={buttons.today.hint}
          variant={buttonVariant}
          size="sm"
        >
          {buttons.today.text}
        </Button>
        <Pagination aria-label={t(($) => $.schedule.periodNavigation)} className="m-0 w-auto">
          <PaginationContent className="gap-2">
            <PaginationItem>
              <PaginationPrevious
                asButton
                text={false}
                onPress={() => controller.prev()}
                isDisabled={disabled || buttons.prev.isDisabled}
                aria-label={buttons.prev.hint}
                variant={buttonVariant}
                size={inCard ? "icon" : "icon-sm"}
              />
            </PaginationItem>
            <PaginationItem>
              <PaginationNext
                asButton
                text={false}
                onPress={() => controller.next()}
                isDisabled={disabled || buttons.next.isDisabled}
                aria-label={buttons.next.hint}
                variant={buttonVariant}
                size={inCard ? "icon" : "icon-sm"}
              />
            </PaginationItem>
          </PaginationContent>
        </Pagination>
        <div className={cn("text-sm leading-normal font-semibold tabular-nums", inCard && "ms-2")}>
          {weekday ? `${title}, ${weekday}` : title}
        </div>
        {titleAction}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {content}
        <ToggleGroup
          variant="segmented"
          size={inCard ? "segmented" : undefined}
          className={inCard ? "gap-0.5 rounded-[0.5rem]" : undefined}
          selectionMode="single"
          disallowEmptySelection
          aria-label={t(($) => $.schedule.viewLabel)}
          selectedKeys={[controller.view?.type ?? availableViews[0]!]}
          isDisabled={disabled}
          onSelectionChange={(keys) => {
            const view = [...keys][0];
            if (typeof view === "string" && availableViews.includes(view))
              controller.changeView(view);
          }}
        >
          {availableViews.map((view) => (
            <ToggleGroupItem
              key={view}
              id={view}
              aria-label={buttons[view]?.hint}
              className={inCard ? "rounded-[0.375rem]" : undefined}
            >
              {buttons[view]?.text}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
    </div>
  );
}
