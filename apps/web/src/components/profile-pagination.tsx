import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { Button } from "@ftksaas/ui/components/button";
import { Pagination, PaginationContent, PaginationItem } from "@ftksaas/ui/components/pagination";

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
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={previous.label}
              isDisabled={busy}
              onPress={previous.onPress}
            >
              <ChevronLeftIcon aria-hidden="true" className="rtl:rotate-180" />
            </Button>
          </PaginationItem>
        )}
        {next && (
          <PaginationItem>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={next.label}
              isDisabled={busy}
              onPress={next.onPress}
            >
              <ChevronRightIcon aria-hidden="true" className="rtl:rotate-180" />
            </Button>
          </PaginationItem>
        )}
      </PaginationContent>
    </Pagination>
  );
}
