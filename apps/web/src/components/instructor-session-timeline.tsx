import { Badge } from "@ftksaas/ui/components/badge";
import { Button, buttonVariants } from "@ftksaas/ui/components/button";
import { Item, ItemGroup } from "@ftksaas/ui/components/item";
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
  return (
    <ItemGroup aria-label={label} className="gap-0 divide-y divide-border">
      {rows.map((row) => (
        <Item key={row.id} role="listitem" className="min-w-0 rounded-none border-0 p-0">
          <Button
            variant="ghost"
            className={cn(
              "grid w-full grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-2 rounded-none border-0 px-5 py-3.5 text-start font-normal ring-inset @md:grid-cols-[3.5rem_minmax(0,1fr)_auto]",
              row.current && "bg-muted/60",
              row.closed && "text-muted-foreground",
            )}
            isDisabled={!onOpen}
            onPress={() => onOpen?.(row.id)}
          >
            <span className="grid gap-0.5 tabular-nums">
              <span className="font-semibold">{row.time}</span>
              <span className="text-xs text-muted-foreground">{row.duration}</span>
            </span>
            <span className="grid min-w-0 gap-0.5">
              <span className="font-medium wrap-anywhere">{row.title}</span>
              <span className="sr-only"> · </span>
              <span className="text-sm wrap-anywhere text-muted-foreground">{row.context}</span>
            </span>
            <span className="col-start-2 flex flex-wrap items-center gap-2 @md:col-start-auto @md:justify-end">
              <Badge
                variant={row.closed ? "secondary" : "outline"}
                className="max-w-full whitespace-normal"
              >
                {row.state}
              </Badge>
              <span
                className={buttonVariants({
                  variant: row.current ? "default" : "outline",
                  size: "sm",
                })}
              >
                {row.action}
              </span>
            </span>
          </Button>
        </Item>
      ))}
    </ItemGroup>
  );
}
