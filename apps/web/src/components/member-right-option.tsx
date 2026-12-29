import type { ReactNode } from "react";
import { RadioGroupItem } from "@ftksaas/ui/components/radio-group";

export function MemberRightOption({
  value,
  isDisabled,
  children,
}: {
  value: string;
  isDisabled?: boolean;
  children: ReactNode;
}) {
  return (
    <RadioGroupItem
      value={value}
      isDisabled={isDisabled}
      className="aspect-auto h-auto w-full min-w-0 items-start gap-2.5 rounded-lg border-border bg-card px-3 py-2.5 text-left text-card-foreground data-selected:border-primary data-selected:bg-card data-selected:text-card-foreground dark:data-selected:bg-card *:data-[slot=radio-group-indicator]:relative *:data-[slot=radio-group-indicator]:mt-0.5 *:data-[slot=radio-group-indicator]:shrink-0 *:data-[slot=radio-group-indicator]:rounded-full *:data-[slot=radio-group-indicator]:border *:data-[slot=radio-group-indicator]:border-muted-foreground data-selected:*:data-[slot=radio-group-indicator]:border-primary [&>[data-slot=radio-group-indicator]>span]:bg-primary dark:[&>[data-slot=radio-group-indicator]>span]:size-2"
    >
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </RadioGroupItem>
  );
}
