import { useTranslation } from "react-i18next";
import { Badge } from "@ftksaas/ui/components/badge";
import { Button } from "@ftksaas/ui/components/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@ftksaas/ui/components/item";
import { cn } from "@ftksaas/ui/lib/utils";

export interface InstructorSessionRow {
  id: string;
  time: string;
  duration: string;
  title: string;
  context: string;
  state: string;
  action: string;
  current?: boolean;
  closed?: boolean;
}

export function InstructorSessionTimeline({
  label,
  rows,
  onOpen,
}: {
  label: string;
  rows: InstructorSessionRow[];
  onOpen?: (id: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <ItemGroup aria-label={label} className="gap-0 divide-y divide-border">
      {rows.map((row) => (
        <Item
          key={row.id}
          role="listitem"
          className={cn(
            "grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-2 rounded-none border-0 px-5 py-3.5 @md:grid-cols-[3.5rem_minmax(0,1fr)_auto]",
            row.current && "bg-muted/60",
            row.closed && "text-muted-foreground",
          )}
        >
          <div className="space-y-0.5 tabular-nums">
            <p className="font-semibold">{row.time}</p>
            <p className="text-xs text-muted-foreground">{row.duration}</p>
          </div>
          <ItemContent className="min-w-0 gap-0.5">
            <ItemTitle className="wrap-anywhere">{row.title}</ItemTitle>
            <ItemDescription className="wrap-anywhere">{row.context}</ItemDescription>
          </ItemContent>
          <ItemActions className="col-start-2 flex-wrap gap-2 @md:col-start-auto @md:justify-end">
            <Badge
              variant={row.closed ? "secondary" : "outline"}
              className="max-w-full whitespace-normal"
            >
              {row.state}
            </Badge>
            <Button
              size="sm"
              variant={row.current ? "default" : "outline"}
              isDisabled={!onOpen}
              aria-label={t(($) => $.instructorToday.openSession, {
                title: row.title,
                time: row.time,
                action: row.action,
              })}
              onPress={() => onOpen?.(row.id)}
            >
              {row.action}
            </Button>
          </ItemActions>
        </Item>
      ))}
    </ItemGroup>
  );
}
