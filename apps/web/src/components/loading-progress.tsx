import { Spinner } from "@ftksaas/ui/components/spinner";
import { lateAppearance } from "../lib/late-appearance";
import { cn } from "@ftksaas/ui/lib/utils";

export function LoadingProgress({ label, className }: { label: string; className?: string }) {
  return (
    <div className={cn("flex items-center gap-2 text-sm", lateAppearance, className)}>
      <progress className="sr-only" aria-label={label} />
      <Spinner aria-hidden="true" role="presentation" aria-label={undefined} />
      <span aria-hidden="true">{label}</span>
    </div>
  );
}
