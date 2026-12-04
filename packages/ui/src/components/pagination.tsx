import * as React from "react";
import { cn } from "cn";

import { Button, LinkButton } from "./button";
import { ChevronLeftIcon, ChevronRightIcon, MoreHorizontalIcon } from "lucide-react";

function Pagination({ className, ...props }: React.ComponentProps<"nav">) {
  return (
    <nav
      role="navigation"
      aria-label="pagination"
      data-slot="pagination"
      className={cn("mx-auto flex w-full justify-center", className)}
      {...props}
    />
  );
}

function PaginationContent({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="pagination-content"
      className={cn("flex items-center gap-1", className)}
      {...props}
    />
  );
}

function PaginationItem({ ...props }: React.ComponentProps<"li">) {
  return <li data-slot="pagination-item" {...props} />;
}

type PaginationLinkProps = {
  isActive?: boolean;
} & Omit<React.ComponentProps<typeof LinkButton>, "variant">;

function PaginationLink({ className, isActive, size = "icon", ...props }: PaginationLinkProps) {
  return (
    <LinkButton
      variant={isActive ? "outline" : "ghost"}
      size={size}
      className={cn(className)}
      aria-current={isActive ? "page" : undefined}
      data-slot="pagination-link"
      data-active={isActive}
      {...props}
    />
  );
}

type DirectionProps = { text?: string | false } & (
  | ({ asButton: true } & Omit<React.ComponentProps<typeof Button>, "children">)
  | ({ asButton?: false } & Omit<PaginationLinkProps, "children">)
);

function PaginationDirection({
  direction,
  text = direction === "previous" ? "Previous" : "Next",
  size = text === false ? "icon" : "default",
  className,
  ...props
}: DirectionProps & { direction: "previous" | "next" }) {
  const previous = direction === "previous";
  const content = (
    <>
      {previous && (
        <ChevronLeftIcon aria-hidden className="rtl:rotate-180" data-icon="inline-start" />
      )}
      {text !== false && <span className="hidden sm:block">{text}</span>}
      {!previous && (
        <ChevronRightIcon aria-hidden className="rtl:rotate-180" data-icon="inline-end" />
      )}
    </>
  );
  const controlProps = {
    "aria-label": previous ? "Go to previous page" : "Go to next page",
    size,
    className: cn(text !== false && (previous ? "ps-1.5!" : "pe-1.5!"), className),
  };
  if (props.asButton) {
    const { asButton: _asButton, ...buttonProps } = props;
    return (
      <Button {...controlProps} variant="ghost" data-slot="pagination-button" {...buttonProps}>
        {content}
      </Button>
    );
  }
  const { asButton: _asButton, ...linkProps } = props;
  return (
    <PaginationLink {...controlProps} {...linkProps}>
      {content}
    </PaginationLink>
  );
}

function PaginationPrevious(props: DirectionProps) {
  return <PaginationDirection direction="previous" {...props} />;
}

function PaginationNext(props: DirectionProps) {
  return <PaginationDirection direction="next" {...props} />;
}

function PaginationEllipsis({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      aria-hidden
      data-slot="pagination-ellipsis"
      className={cn(
        "flex size-8 items-center justify-center [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      <MoreHorizontalIcon />
      <span className="sr-only">More pages</span>
    </span>
  );
}

export {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
};
