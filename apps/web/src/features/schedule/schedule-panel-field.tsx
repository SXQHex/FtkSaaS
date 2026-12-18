import type { ComponentProps } from "react";
import { Field } from "@ftksaas/ui/components/field";
import { cn } from "@ftksaas/ui/lib/utils";

export function SchedulePanelField({ className, ...props }: ComponentProps<typeof Field>) {
  return <Field className={cn("gap-1", className)} {...props} />;
}
