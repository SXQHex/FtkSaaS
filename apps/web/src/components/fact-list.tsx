import type { ReactNode } from "react";
import { ChevronDownIcon } from "lucide-react";
import { Button } from "@ftksaas/ui/components/button";
import { Collapsible, CollapsibleContent } from "@ftksaas/ui/components/collapsible";
import { Item, ItemContent, ItemDescription, ItemGroup } from "@ftksaas/ui/components/item";
import { cn } from "@ftksaas/ui/lib/utils";
import { ReadRetryButton } from "./read-retry-button";

export interface Fact {
  /** Needed only when two facts may share a label. */
  id?: string;
  label: string;
  value: string;
  detail?: string;
  items?: string[];
  more?: ReactNode;
  /** Rows behind this one; the label opens them. */
  hidden?: { id: string; label: string; value: string }[];
  /** Set when the value could not be read. */
  onRetry?: () => void;
  quiet?: boolean;
}
export function FactList({ facts }: { facts: Fact[] }) {
  return (
    <ItemGroup className="gap-0 overflow-hidden rounded-[0.625rem] border has-data-[size=sm]:gap-0">
      {facts.map((fact) => (
        <Item
          key={fact.id ?? fact.label}
          role="listitem"
          size="sm"
          className="rounded-none border-0 border-t border-border px-3 py-2.5 first:border-t-0"
        >
          <ItemContent className="gap-0.5 leading-tight">
            {fact.hidden?.length ? (
              <Collapsible className="group/hidden-facts">
                <Button
                  type="button"
                  slot="trigger"
                  variant="ghost"
                  size="sm"
                  className="-my-1 -ms-2.5 font-normal"
                >
                  {fact.label}
                  <ChevronDownIcon className="group-data-expanded/hidden-facts:rotate-180" />
                </Button>
                <CollapsibleContent>
                  <ul className="mt-1.5 grid gap-1.5 text-xs text-muted-foreground tabular-nums">
                    {fact.hidden.map((row) => (
                      <li key={row.id} className="flex justify-between gap-3">
                        <span>{row.label}</span>
                        <span>{row.value}</span>
                      </li>
                    ))}
                  </ul>
                </CollapsibleContent>
              </Collapsible>
            ) : (
              <div className="flex justify-between gap-3">
                <span>{fact.label}</span>
                <span
                  className={cn(
                    "flex items-center gap-1 text-end font-semibold tabular-nums",
                    fact.quiet && "font-medium text-muted-foreground",
                  )}
                >
                  {fact.value}
                  {fact.onRetry && <ReadRetryButton onPress={fact.onRetry} />}
                </span>
              </div>
            )}
            {fact.detail && (
              <ItemDescription size="sm" className="leading-tight">
                {fact.detail}
              </ItemDescription>
            )}
            {fact.items && (
              <ul className="mt-1 grid gap-0.5 text-xs text-muted-foreground tabular-nums">
                {fact.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            )}
            {fact.more}
          </ItemContent>
        </Item>
      ))}
    </ItemGroup>
  );
}
