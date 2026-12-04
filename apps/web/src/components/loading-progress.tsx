import { Spinner } from "@ftksaas/ui/components/spinner";
import { cn } from "@ftksaas/ui/lib/utils";

export function LoadingProgress({ label, className }: { label: string; className?: string }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      className={cn("flex items-center gap-2 text-sm", className)}
    >
      <Spinner aria-hidden="true" role="presentation" aria-label={undefined} />
      <span>{label}</span>
    </div>
  );
}
