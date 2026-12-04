import { useLayoutEffect, useRef, type ReactNode } from "react";
import { LinkButton } from "@ftksaas/ui/components/button";
import { cn } from "@ftksaas/ui/lib/utils";
export function MemberShellView({
  contentKey,
  brand,
  subtitle,
  navigationLabel,
  links,
  actions,
  linksDisabled = false,
  checkingAccess = false,
  children,
}: {
  contentKey?: string;
  brand: string;
  subtitle: string;
  navigationLabel: string;
  links: {
    id: string;
    label: string;
    mobileLabel?: string;
    href?: string;
    icon: ReactNode;
    current: boolean;
  }[];
  actions?: ReactNode;
  linksDisabled?: boolean;
  checkingAccess?: boolean;
  children: ReactNode;
}) {
  const content = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = 0;
  }, [contentKey]);
  return (
    <div className="mx-auto grid h-dvh max-w-5xl grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden text-sm lg:grid-cols-[auto_1fr] lg:grid-rows-[auto_1fr]">
      <header
        inert={checkingAccess}
        className={cn(
          "flex min-w-0 flex-wrap items-center justify-between gap-3 border-b px-4 py-3 lg:col-start-1 lg:row-start-1",
          checkingAccess && "[&>*]:invisible",
        )}
      >
        <div className="min-w-0">
          <p className="break-words font-semibold">{brand}</p>
          <p className="text-xs text-muted-foreground">{subtitle}</p>
        </div>
        {actions}
      </header>
      <nav
        inert={checkingAccess}
        aria-label={navigationLabel}
        className="z-30 col-start-1 row-start-3 border-t bg-background lg:static lg:col-start-2 lg:row-start-1 lg:self-stretch lg:border-t-0 lg:border-b lg:px-4 lg:py-2"
      >
        <ul
          className={cn(
            "grid grid-cols-5 items-stretch lg:flex lg:h-full lg:flex-wrap lg:items-center lg:justify-end lg:gap-1",
            checkingAccess && "invisible",
          )}
        >
          {links.map((link) => (
            <li key={link.id} className="min-w-0">
              <LinkButton
                href={link.href}
                isDisabled={linksDisabled || !link.href}
                variant="ghost"
                aria-current={link.current ? "page" : undefined}
                className={cn(
                  "h-full min-h-14 w-full min-w-0 flex-col gap-1 px-0.5 py-1.5 text-center text-[0.6875rem]/3 whitespace-normal [&_svg]:size-5",
                  "lg:min-h-0 lg:flex-row lg:px-3 lg:py-2 lg:text-sm [&_svg]:lg:size-4",
                  link.current
                    ? "font-semibold lg:bg-secondary lg:font-bold lg:underline lg:decoration-2 lg:underline-offset-4"
                    : "text-muted-foreground lg:text-foreground",
                )}
              >
                <span aria-hidden="true">{link.icon}</span>
                {link.mobileLabel && (
                  <span className="wrap-anywhere lg:hidden">{link.mobileLabel}</span>
                )}
                <span className={link.mobileLabel ? "hidden lg:inline" : "wrap-anywhere"}>
                  {link.label}
                </span>
              </LinkButton>
            </li>
          ))}
        </ul>
      </nav>
      <main
        ref={content}
        className="col-start-1 row-start-2 min-h-0 min-w-0 overflow-y-auto overscroll-contain lg:col-span-2"
      >
        {children}
      </main>
    </div>
  );
}
