import type { ReactNode } from "react";
import { CardContent } from "@ftksaas/ui/components/card";
import { Table } from "@ftksaas/ui/components/table";

export function StudioList({ label, children }: { label: string; children: ReactNode }) {
  return (
    <CardContent className="px-0 pb-1 [&_[data-slot=table-container]]:@container [&_[data-slot=table-container]]:px-5">
      <Table
        aria-label={label}
        scrollRegionLabel={label}
        className="min-w-[34rem] leading-normal [&_th]:leading-normal [&_td]:whitespace-normal [&_tbody_tr]:cursor-pointer [&_tbody_tr:hover]:bg-muted/60 [&_tbody_tr:focus-visible]:outline-2 [&_tbody_tr:focus-visible]:-outline-offset-2 [&_tbody_tr:focus-visible]:outline-ring [&_td:last-child]:pr-3 [&_th:last-child]:pr-3"
      >
        {children}
      </Table>
    </CardContent>
  );
}

/** Stays in view on phones, where the table is wider than its card. */
export function StudioListEmpty({ children }: { children: ReactNode }) {
  return <div className="sticky left-5 w-[100cqw]">{children}</div>;
}
