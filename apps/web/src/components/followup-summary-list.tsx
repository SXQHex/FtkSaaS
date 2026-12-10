import type { ReactNode } from "react";
import { Item, ItemContent, ItemDescription, ItemGroup } from "@ftksaas/ui/components/item";
import { cn } from "@ftksaas/ui/lib/utils";

export interface FollowupSummaryEntry {
  id: string;
  label: ReactNode;
  value?: ReactNode;
  detail?: ReactNode;
}

export function FollowupSummaryList({
  entries,
  emphasizeValue = false,
}: {
  entries: FollowupSummaryEntry[];
  emphasizeValue?: boolean;
}) {
  return (
    <ItemGroup className="overflow-hidden rounded-[0.625rem] border has-data-[size=xs]:gap-0 [&>[data-slot=item]+[data-slot=item]]:border-t [&>[data-slot=item]+[data-slot=item]]:border-border">
      {entries.map(({ id, label, value, detail }) => (
        <Item key={id} role="listitem" size="xs" className="rounded-none border-0 px-3 py-2.5">
          <ItemContent className="min-w-0 gap-0.5 leading-normal">
            <div className="flex justify-between gap-3">
              <span>{label}</span>
              {value && (
                <span
                  className={cn(
                    "min-w-0 max-w-[70%] text-right wrap-break-word tabular-nums",
                    emphasizeValue ? "font-semibold" : "text-muted-foreground",
                  )}
                >
                  {value}
                </span>
              )}
            </div>
            {detail && <ItemDescription size="sm">{detail}</ItemDescription>}
          </ItemContent>
        </Item>
      ))}
    </ItemGroup>
  );
}
