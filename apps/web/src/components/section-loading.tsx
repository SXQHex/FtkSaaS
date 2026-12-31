import { Skeleton } from "@ftksaas/ui/components/skeleton";

/** Satırları ilk kez okunan bölümün yer tutucusu. */
export function SectionLoading({ label }: { label: string }) {
  return (
    <div role="status" className="flex flex-col gap-2 pb-2">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
    </div>
  );
}
