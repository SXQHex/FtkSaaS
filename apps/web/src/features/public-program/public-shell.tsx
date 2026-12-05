import { Link as AriaLink } from "react-aria-components";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { LinkButton } from "@ftksaas/ui/components/button";
import { Avatar, AvatarFallback } from "@ftksaas/ui/components/avatar";

const menuLinkClass =
  "min-h-9 rounded-md border-0 py-0 whitespace-nowrap text-muted-foreground hover:bg-accent aria-[current=page]:bg-accent aria-[current=page]:text-foreground max-[560px]:min-h-7 max-[560px]:justify-end dark:hover:bg-accent";

export function PublicShell({
  heading,
  calendarHref,
  calendarCurrent,
  applyHref,
  applyCurrent,
  children,
}: {
  heading?: { name?: string; subtitle?: string; phone?: string };
  calendarHref: string;
  calendarCurrent?: boolean;
  applyHref?: string;
  applyCurrent?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { name, subtitle, phone } = heading ?? {};
  const initials = name
    ? name
        .split(/\s+/)
        .slice(0, 2)
        .map((word) => word[0])
        .join("")
        .toLocaleUpperCase("tr")
    : "FT";
  return (
    <div className="min-h-svh bg-background text-foreground">
      <a href="#public-main" className="sr-only focus:not-sr-only focus:block focus:p-3">
        {t(($) => $.publicProgram.skip)}
      </a>
      <header className="border-b">
        <div className="mx-auto flex min-h-16 max-w-3xl items-center gap-4 ps-[max(1rem,env(safe-area-inset-left,0px))] pe-[max(1rem,env(safe-area-inset-right,0px))] max-[560px]:py-2">
          <AriaLink
            href={calendarHref}
            className="flex min-w-0 max-w-full items-center gap-2.5 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
          >
            <Avatar className="rounded-md after:hidden" aria-hidden="true">
              <AvatarFallback className="rounded-md bg-primary text-xs font-semibold text-primary-foreground">
                {initials}
              </AvatarFallback>
            </Avatar>
            <span className="grid min-w-0 text-sm leading-[1.2] wrap-anywhere">
              <span className="font-semibold">{name ?? "FtkSaaS"}</span>
              {(subtitle || phone) && (
                <small className="text-xs/[1.2] text-muted-foreground">
                  {subtitle}
                  {subtitle && phone && " · "}
                  {phone && <span className="inline-block">{phone}</span>}
                </small>
              )}
            </span>
          </AriaLink>
          <nav
            aria-label={t(($) => $.publicProgram.menu)}
            className="ml-auto flex shrink-0 items-center gap-0.5 max-[560px]:flex-col max-[560px]:items-stretch max-[560px]:gap-0"
          >
            <LinkButton
              href={calendarHref}
              aria-current={calendarCurrent ? "page" : undefined}
              variant="ghost"
              size="sm"
              className={menuLinkClass}
            >
              {t(($) => $.publicProgram.program)}
            </LinkButton>
            {applyHref && (
              <LinkButton
                href={applyHref}
                aria-current={applyCurrent ? "page" : undefined}
                variant="ghost"
                size="sm"
                className={menuLinkClass}
              >
                {t(($) => $.publicProgram.apply)}
              </LinkButton>
            )}
          </nav>
        </div>
      </header>
      <main id="public-main" className="mx-auto flex max-w-3xl flex-col gap-4 px-4 pt-6 pb-12">
        {children}
      </main>
      <footer className="mx-auto max-w-3xl border-t p-4 text-xs/normal text-muted-foreground">
        {t(($) => $.publicProgram.footer)}
      </footer>
    </div>
  );
}
