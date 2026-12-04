import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeftIcon, PlayIcon } from "lucide-react";
import { Button } from "@ftksaas/ui/components/button";
import { Badge } from "@ftksaas/ui/components/badge";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@ftksaas/ui/components/card";
export function InstructorSessionView({
  title,
  badges,
  facts,
  timezone,
  attendance,
  attendanceClosed,
  startEditor,
  overlays,
  notice,
  retry,
  fallback,
  backLabel,
  onBack,
  onStart,
  locked = false,
}: {
  title: string;
  badges: string[];
  facts: { label: string; value: string }[];
  timezone: string;
  attendance: ReactNode;
  attendanceClosed: boolean;
  startEditor?: ReactNode;
  overlays?: ReactNode;
  notice?: ReactNode;
  retry?: ReactNode;
  fallback?: ReactNode;
  backLabel: string;
  onBack: () => void;
  onStart?: () => void;
  locked?: boolean;
}) {
  const { t } = useTranslation();
  if (fallback)
    return (
      <>
        {fallback}
        {overlays}
      </>
    );
  return (
    <div className="@container flex min-w-0 flex-col gap-4 p-4 md:px-8 md:pt-5 md:pb-6">
      <header className="min-w-0 space-y-2">
        <Button
          variant="muted-link"
          className="min-h-6 px-0 py-0 has-data-[icon=inline-start]:pl-0"
          isDisabled={locked}
          onPress={onBack}
        >
          <ArrowLeftIcon data-icon="inline-start" />
          {backLabel}
        </Button>
        <h1 className="text-2xl leading-[1.25] font-semibold wrap-anywhere tracking-tight">
          {title}
        </h1>
        <div className="flex flex-wrap gap-1.5">
          {badges.map((text) => (
            <Badge key={text} variant="outline">
              {text}
            </Badge>
          ))}
        </div>
      </header>
      {notice}
      <Card className="min-w-0 py-0">
        <CardContent className="px-0">
          <dl className="grid min-w-0 grid-cols-2 @lg:grid-cols-4">
            {facts.map((row) => (
              <div
                key={row.label}
                className="min-w-0 border-border px-4 py-3 odd:border-e nth-[-n+2]:border-b @lg:border-e @lg:nth-[-n+2]:border-b-0 @lg:last:border-e-0"
              >
                <dt className="text-xs text-muted-foreground">{row.label}</dt>
                <dd className="mt-1 font-medium wrap-anywhere tabular-nums">{row.value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
      <Card className="min-w-0 gap-3">
        <CardHeader>
          <CardTitle>
            <h2>{t(($) => $.instructorSession.attendance)}</h2>
          </CardTitle>
          <CardDescription>
            {t(($) =>
              startEditor
                ? $.instructorSession.startHelp
                : attendanceClosed
                  ? $.instructorSession.closedHelp
                  : $.instructorSession.explicitSave,
            )}
          </CardDescription>
        </CardHeader>
        {(onStart || startEditor) && (
          <CardContent className="min-w-0 space-y-3">
            {startEditor}
            <Button className="min-w-42" isDisabled={locked || !onStart} onPress={onStart}>
              <PlayIcon data-icon="inline-start" />
              {t(($) => $.instructorSession.start)}
            </Button>
          </CardContent>
        )}
        {attendance}
      </Card>
      <p className="text-sm text-muted-foreground">{timezone}</p>
      <div>{retry}</div>
      {overlays}
    </div>
  );
}
