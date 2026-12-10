import { useEffect, useRef } from "react";
import { Card, CardContent } from "@ftksaas/ui/components/card";
import { LinkButton } from "@ftksaas/ui/components/button";
import { cn } from "@ftksaas/ui/lib/utils";

export function PanelMissingPage({
  title,
  description,
  href,
  label,
  pageGutter = true,
}: {
  title: string;
  description: string;
  href: string;
  label: string;
  pageGutter?: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <section className={cn("w-full max-w-304", pageGutter && "px-4 pt-5 pb-12 min-[901px]:px-8")}>
      <header className="mb-4 w-fit max-w-full">
        <h1
          ref={heading}
          tabIndex={-1}
          className="text-2xl leading-tight font-semibold tracking-tight outline-none"
        >
          {title}
        </h1>
        <p className="mt-1 text-sm leading-normal text-muted-foreground">{description}</p>
      </header>
      <Card className="rounded-[0.75rem] pt-3.5 leading-normal">
        <CardContent>
          <LinkButton href={href} variant="outline-subtle" className="rounded-[0.5rem] py-0">
            {label}
          </LinkButton>
        </CardContent>
      </Card>
    </section>
  );
}
