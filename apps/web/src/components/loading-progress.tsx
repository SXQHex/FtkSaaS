import { Spinner } from "@ftksaas/ui/components/spinner";
import { cn } from "@ftksaas/ui/lib/utils";

export function LoadingProgress({ label, className }: { label: string; className?: string }) {
  return (
    // Hidden for 400 ms, so a short read does not flash.
    <div
      className={cn(
        "flex animate-in items-center gap-2 text-sm delay-400 fade-in-0 fill-mode-backwards",
        className,
      )}
    >
      <progress className="sr-only" aria-label={label} />
      <Spinner aria-hidden="true" role="presentation" aria-label={undefined} />
      <span aria-hidden="true">{label}</span>
    </div>
  );
}
