import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRightIcon } from "lucide-react";
import { Text } from "react-aria-components";
import { Button } from "@ftksaas/ui/components/button";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import { Sheet, SheetDescription, SheetHeader, SheetTitle } from "@ftksaas/ui/components/sheet";
import { createDisplayDateTimeFormat } from "../../lib/display-date-time";
import type { ScheduleEvent } from "./schedule-view";

/** Every cancellation of the shown period, also those whose place another session took. */
export function ScheduleCancelledSheet({
  open,
  period,
  events,
  timezone,
  onClose,
  onEvent,
}: {
  open: boolean;
  period: "week" | "day";
  events: ScheduleEvent[];
  timezone: string;
  onClose: () => void;
  onEvent: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [day, time] = useMemo(
    () => [
      createDisplayDateTimeFormat({
        timeZone: timezone,
        weekday: "short",
        day: "numeric",
        month: "short",
      }),
      createDisplayDateTimeFormat({ timeZone: timezone, hour: "2-digit", minute: "2-digit" }),
    ],
    [timezone],
  );
  return (
    <Sheet
      isOpen={open}
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
      closeLabel={t(($) => $.schedule.close)}
      closeButtonStyle="ghost"
    >
      <SheetHeader className="pe-16">
        <SheetTitle>{t(($) => $.schedule.cancelledList.title)}</SheetTitle>
        <Text slot="description" elementType="div">
          <SheetDescription>{t(($) => $.schedule.cancelledList[period])}</SheetDescription>
        </Text>
      </SheetHeader>
      {events.length === 0 && (
        <Empty>
          <EmptyDescription>{t(($) => $.schedule.cancelledList.empty)}</EmptyDescription>
        </Empty>
      )}
      <ul className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {events
          .toSorted((a, b) => Date.parse(a.start) - Date.parse(b.start))
          .map((event) => {
            const start = new Date(event.start);
            return (
              <li key={event.id} className="border-b last:border-b-0">
                <Button
                  variant="ghost"
                  className="h-auto w-full justify-between gap-3 px-2 py-2.5 text-start font-normal whitespace-normal"
                  onPress={() => onEvent(event.id)}
                >
                  <span className="grid min-w-0 gap-0.5">
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {`${day.format(start)} · ${time.format(start)} - ${time.format(new Date(event.end))}`}
                    </span>
                    <span className="font-medium">
                      {[event.discipline, event.title].filter(Boolean).join(" · ")}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {[event.room, event.instructor].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <ChevronRightIcon className="text-muted-foreground" />
                </Button>
              </li>
            );
          })}
      </ul>
    </Sheet>
  );
}
