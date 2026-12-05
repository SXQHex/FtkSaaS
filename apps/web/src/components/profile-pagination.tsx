import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@ftksaas/ui/components/pagination";

type PageAction = { label: string; onPress: () => void };

export function ProfilePagination({
  label,
  busy,
  previous,
  next,
}: {
  label: string;
  busy: boolean;
  previous?: PageAction;
  next?: PageAction;
}) {
  if (!previous && !next) return null;

  return (
    <Pagination aria-label={label} className="justify-end">
      <PaginationContent>
        {previous && (
          <PaginationItem>
            <PaginationPrevious
              asButton
              text={false}
              size="icon-sm"
              aria-label={previous.label}
              isDisabled={busy}
              onPress={previous.onPress}
            />
          </PaginationItem>
        )}
        {next && (
          <PaginationItem>
            <PaginationNext
              asButton
              text={false}
              size="icon-sm"
              aria-label={next.label}
              isDisabled={busy}
              onPress={next.onPress}
            />
          </PaginationItem>
        )}
      </PaginationContent>
    </Pagination>
  );
}
