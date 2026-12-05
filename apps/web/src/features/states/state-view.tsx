import type { ReactNode } from "react";
import { cn } from "@ftksaas/ui/lib/utils";
import { useTranslation } from "react-i18next";
import {
  UsersIcon,
  SearchIcon,
  XIcon,
  ZapIcon,
  GitMergeIcon,
  PackageIcon,
  LockIcon,
  BanIcon,
  ClockIcon,
  CheckIcon,
} from "lucide-react";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
  EmptyContent,
} from "@ftksaas/ui/components/empty";
import { Alert, AlertTitle, AlertDescription } from "@ftksaas/ui/components/alert";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
import { Spinner } from "@ftksaas/ui/components/spinner";
import type { StateKind } from "./state-kinds";
export type { StateKind } from "./state-kinds";
const icons = {
  empty: UsersIcon,
  noResults: SearchIcon,
  error: XIcon,
  offline: ZapIcon,
  conflict: GitMergeIcon,
  limit: PackageIcon,
  planUnavailable: LockIcon,
  forbidden: LockIcon,
  readOnly: BanIcon,
  notFound: SearchIcon,
  expired: ClockIcon,
  received: CheckIcon,
};
export function StateView({
  kind,
  headingLevel = 2,
  actions,
  traceId,
  motionPaused = false,
  compact = false,
  title,
  description,
  showLoadingHeading = true,
}: {
  kind: StateKind;
  headingLevel?: 1 | 2 | 3;
  actions?: ReactNode;
  traceId?: string;
  motionPaused?: boolean;
  compact?: boolean;
  title?: string;
  description?: string | null;
  showLoadingHeading?: boolean;
}) {
  const { t } = useTranslation();
  const Heading = headingLevel === 1 ? "h1" : headingLevel === 2 ? "h2" : "h3";
  const label = title ?? t(($) => $.states.content[kind].title);
  if (kind === "loading")
    return (
      <div
        aria-busy="true"
        className={cn(
          "flex min-w-0 flex-col gap-4 p-5",
          motionPaused && "[&_*]:[animation-play-state:paused]",
        )}
      >
        {showLoadingHeading && (
          <div className="flex items-center gap-2">
            <Spinner
              aria-hidden="true"
              role="presentation"
              aria-label={undefined}
              className="motion-reduce:[animation-duration:6s]"
            />
            <Heading className="text-sm font-medium">{label}</Heading>
          </div>
        )}
        <div role="progressbar" aria-label={label} className="flex flex-col gap-3">
          <Skeleton className="h-3.5 w-2/5 rounded-md motion-reduce:animate-none" />
          <Skeleton className="h-3.5 w-full rounded-md motion-reduce:animate-none" />
          <Skeleton className="h-3.5 w-[85%] rounded-md motion-reduce:animate-none" />
          <Skeleton className="h-3.5 w-3/5 rounded-md motion-reduce:animate-none" />
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    );
  const Icon = icons[kind];
  const summary =
    description === undefined ? t(($) => $.states.content[kind].description) : description;
  return (
    <Empty
      role={kind === "error" ? "alert" : undefined}
      className={cn(
        "grid min-w-0 justify-items-center gap-2 text-wrap",
        compact ? "px-4 py-6" : "px-5 py-10",
      )}
    >
      <EmptyHeader className="contents">
        <EmptyMedia
          variant="icon"
          aria-hidden="true"
          className={cn(
            "mb-0 size-11 rounded-full text-muted-foreground",
            kind === "error" &&
              "bg-[color-mix(in_oklab,var(--destructive)_12%,var(--background))] text-destructive",
          )}
        >
          <Icon className="size-4" />
        </EmptyMedia>
        <EmptyTitle className="mt-1 leading-normal font-semibold tracking-normal">
          <Heading tabIndex={headingLevel === 1 ? -1 : undefined}>{label}</Heading>
        </EmptyTitle>
        {summary && (
          <EmptyDescription className="max-w-[30rem] leading-normal">{summary}</EmptyDescription>
        )}
      </EmptyHeader>
      {traceId && (
        <p className="max-w-full text-xs text-muted-foreground wrap-anywhere">
          {t(($) => $.states.trace)} <code>{traceId}</code>
        </p>
      )}
      {actions && (
        <EmptyContent className="mt-2 w-auto max-w-full">
          <div className="flex flex-wrap justify-center gap-2">{actions}</div>
        </EmptyContent>
      )}
    </Empty>
  );
}
export function StateBanner({ kind }: { kind: "offline" | "readOnly" }) {
  const { t } = useTranslation();
  const Icon = icons[kind];
  return (
    <Alert role={kind === "offline" ? "alert" : "status"} className="rounded-none">
      <Icon aria-hidden="true" />
      <AlertTitle>{t(($) => $.states.content[kind].title)}</AlertTitle>
      <AlertDescription>{t(($) => $.states.content[kind].description)}</AlertDescription>
    </Alert>
  );
}
