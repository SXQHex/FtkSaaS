import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@ftksaas/ui/lib/utils";
import { useTranslation } from "react-i18next";
import {
  UsersIcon,
  SearchIcon,
  XIcon,
  ZapIcon,
  MergeIcon,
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
  conflict: MergeIcon,
  limit: PackageIcon,
  planUnavailable: LockIcon,
  forbidden: LockIcon,
  readOnly: BanIcon,
  notFound: SearchIcon,
  expired: ClockIcon,
  received: CheckIcon,
};

function LoadingState({
  label,
  heading: Heading,
  showHeading,
  motionPaused,
  delayMs,
  actions,
  announce,
}: {
  label: string;
  heading: "h1" | "h2" | "h3";
  showHeading: boolean;
  motionPaused: boolean;
  delayMs: number;
  actions?: ReactNode;
  announce: boolean;
}) {
  const [delayElapsed, setDelayElapsed] = useState(false);
  useEffect(() => {
    if (delayMs <= 0) return;
    const timer = window.setTimeout(() => setDelayElapsed(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs]);
  if (delayMs > 0 && !delayElapsed) return null;

  return (
    <div
      aria-busy={announce || undefined}
      className={cn("flex min-w-0 flex-col", motionPaused && "[&_*]:[animation-play-state:paused]")}
    >
      <div className="flex flex-col gap-4 p-5">
        {showHeading && (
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
        <div
          role={announce ? "progressbar" : undefined}
          aria-label={announce ? label : undefined}
          aria-hidden={announce ? undefined : true}
          className="flex flex-col gap-3"
        >
          <Skeleton className="h-3.5 w-2/5 rounded-md motion-reduce:animate-none" />
          <Skeleton className="h-3.5 w-full rounded-md motion-reduce:animate-none" />
          <Skeleton className="h-3.5 w-[85%] rounded-md motion-reduce:animate-none" />
          <Skeleton className="h-3.5 w-3/5 rounded-md motion-reduce:animate-none" />
        </div>
      </div>
      {actions && <div className="flex flex-wrap gap-2 px-5 pb-4">{actions}</div>}
    </div>
  );
}

export function StateView({
  kind,
  headingLevel = 2,
  actions,
  traceId,
  traceLabel,
  motionPaused = false,
  compact = false,
  title,
  description,
  showLoadingHeading = true,
  loadingDelayMs = 0,
  announce = true,
}: {
  kind: StateKind;
  headingLevel?: 1 | 2 | 3;
  actions?: ReactNode;
  traceId?: string;
  traceLabel?: string;
  motionPaused?: boolean;
  compact?: boolean;
  title?: string;
  description?: string | null;
  showLoadingHeading?: boolean;
  loadingDelayMs?: number;
  announce?: boolean;
}) {
  const { t } = useTranslation();
  const Heading = headingLevel === 1 ? "h1" : headingLevel === 2 ? "h2" : "h3";
  const label = title ?? t(($) => $.states.content[kind].title);
  if (kind === "loading")
    return (
      <LoadingState
        label={label}
        heading={Heading}
        showHeading={showLoadingHeading}
        motionPaused={motionPaused}
        delayMs={loadingDelayMs}
        actions={actions}
        announce={announce}
      />
    );
  const Icon = icons[kind];
  const summary =
    description === undefined ? t(($) => $.states.content[kind].description) : description;
  return (
    <Empty
      role={announce && kind === "error" ? "alert" : undefined}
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
        <p className="max-w-full font-mono text-xs leading-normal text-muted-foreground wrap-anywhere">
          {traceLabel ?? t(($) => $.states.trace)} <code>{traceId}</code>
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
    <Alert
      role={kind === "offline" ? "alert" : "status"}
      variant={kind === "offline" ? "destructive" : "default"}
      className="rounded-none"
    >
      <Icon aria-hidden="true" />
      <AlertTitle>{t(($) => $.states.content[kind].title)}</AlertTitle>
      <AlertDescription>{t(($) => $.states.content[kind].description)}</AlertDescription>
    </Alert>
  );
}
