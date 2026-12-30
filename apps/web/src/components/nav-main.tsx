// Flat navigation groups composed from official @shadcn/sidebar-07.
import type { ReactNode } from "react";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuBadge,
} from "@ftksaas/ui/components/sidebar";

/** Keeps the open page's link visible when the menu is taller than the window. */
const reveal = (item: HTMLElement | null) => item?.scrollIntoView?.({ block: "nearest" });

export function NavMain({
  title,
  items,
  className,
  onNavigate,
}: {
  title?: string;
  className?: string;
  onNavigate?: () => void;
  items: {
    title: string;
    url?: string;
    icon: ReactNode;
    isActive?: boolean;
    isCurrentSection?: boolean;
    count?: number;
  }[];
}) {
  return (
    <SidebarGroup className={className ?? "gap-0.5 px-2 py-0"}>
      {title && (
        <SidebarGroupLabel className="h-auto px-2 pb-1 leading-normal group-data-[collapsible=icon]:hidden">
          {title}
        </SidebarGroupLabel>
      )}
      <SidebarMenu className="group-data-[collapsible=icon]:items-center">
        {items.map((item) => (
          <SidebarMenuItem
            key={item.title}
            ref={item.isActive || item.isCurrentSection ? reveal : undefined}
          >
            <SidebarMenuButton
              className="rounded-[6px] px-2 has-[>svg:first-child]:pl-2 has-[>svg:last-child]:pr-2"
              href={item.url ?? "#"}
              isDisabled={!item.url}
              isActive={item.isActive || item.isCurrentSection}
              aria-current={item.isActive ? "page" : item.isCurrentSection ? "location" : undefined}
              onPress={(event) => {
                if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey)
                  onNavigate?.();
              }}
              tooltip={item.title}
            >
              {item.icon}
              <span>{item.title}</span>
            </SidebarMenuButton>
            {item.count !== undefined && <SidebarMenuBadge>{item.count}</SidebarMenuBadge>}
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  );
}
