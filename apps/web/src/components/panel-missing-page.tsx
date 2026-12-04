import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Card, CardContent } from "@ftksaas/ui/components/card";
import { LinkButton } from "@ftksaas/ui/components/button";

export function PanelMissingPage({ href, label }: { href: string; label: string }) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <section className="w-full max-w-[76rem] px-4 pt-5 pb-12 min-[901px]:px-8">
      <header className="mb-4 w-fit max-w-full">
        <h1
          ref={heading}
          tabIndex={-1}
          className="text-2xl leading-tight font-semibold tracking-tight outline-none focus-visible:underline"
        >
          {t(($) => $.states.content.notFound.title)}
        </h1>
        <p className="mt-1 text-sm leading-normal text-muted-foreground">
          {t(($) => $.states.missingPageHint)}
        </p>
      </header>
      <Card className="rounded-[0.75rem] pt-3.5">
        <CardContent>
          <LinkButton href={href} variant="outline-surface" className="rounded-[0.5rem]">
            {label}
          </LinkButton>
        </CardContent>
      </Card>
    </section>
  );
}
