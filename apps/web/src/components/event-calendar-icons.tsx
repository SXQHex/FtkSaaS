import { XIcon, ChevronDownIcon } from "lucide-react";
import { cn } from "@ftksaas/ui/lib/utils";

const hoverIconClassName =
  "text-muted-foreground group-hover:text-foreground group-focus-visible:text-foreground";

export function EventCalendarCloseIcon() {
  return <XIcon className={cn("size-5", hoverIconClassName)} />;
}

export function EventCalendarExpanderIcon(props: { isExpanded: boolean }) {
  return (
    <ChevronDownIcon
      className={cn(
        "size-4 m-px",
        hoverIconClassName,
        !props.isExpanded && "-rotate-90 in-[[dir=rtl]]:rotate-90",
      )}
    />
  );
}
