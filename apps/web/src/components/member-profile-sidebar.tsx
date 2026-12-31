import { useDisplayDateTimeFormat } from "../lib/display-time-zone";
import type { ReactNode } from "react";
import type { MemberProfileCalendarLink } from "@ftksaas/api-contracts";
import { Badge } from "@ftksaas/ui/components/badge";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
import { summaryUnavailableLabel } from "../features/people/people-summary";
import { Card, CardContent, CardHeader, CardTitle } from "@ftksaas/ui/components/card";
import { LockIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

export interface ProfileContact {
  id: string;
  label: string;
  value: string;
  verified: boolean;
  source: string | null;
}

export function MemberProfileSidebar({
  contacts,
  contactsAccountManaged,
  calendarLink,
  timezone,
  loading,
  tools,
}: {
  contacts: ProfileContact[] | null;
  contactsAccountManaged: boolean;
  calendarLink?: MemberProfileCalendarLink;
  timezone?: string;
  loading: boolean;
  tools?: ReactNode;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation();
  const createdAt = calendarLink?.status === "active" ? calendarLink.created_at : undefined;
  const calendarStatus = calendarLink?.status ?? "unknown";
  return (
    <aside className="grid min-w-0 gap-4">
      <Card className="gap-0">
        <CardHeader>
          <CardTitle className="leading-[1.4] tracking-[-0.01em]">
            <h2>{t(($) => $.memberProfile.contact)}</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-3.5">
          <dl className="divide-y divide-border">
            {(contacts ?? []).map((row) => (
              <div
                key={row.id}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 py-2.5"
              >
                <dt className="col-start-1 text-xs leading-normal text-muted-foreground">
                  {row.label}
                </dt>
                <dd className="col-start-1 text-sm leading-normal break-all tabular-nums">
                  {row.value}
                </dd>
                {row.source && (
                  <dd className="col-start-1 mt-1 text-xs text-muted-foreground">{row.source}</dd>
                )}
                <dd className="col-start-2 row-start-1 row-span-2">
                  <Badge variant={row.verified ? "success" : "secondary"}>
                    {t(($) =>
                      row.verified ? $.memberProfile.verified : $.memberProfile.unverified,
                    )}
                  </Badge>
                </dd>
              </div>
            ))}
          </dl>
          {contacts === null && loading && <Skeleton className="h-16" />}
          {!contacts?.length && !(contacts === null && loading) && (
            <p className="text-sm text-muted-foreground">
              {t(($) =>
                contacts === null ? $.memberProfile.readRequired : $.memberProfile.noRecords,
              )}
            </p>
          )}
          <p className="mt-2 flex items-start gap-2 text-xs leading-normal text-muted-foreground">
            <LockIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            {t(($) =>
              contactsAccountManaged
                ? $.memberProfile.accountContactHint
                : $.memberProfile.contactHint,
            )}
          </p>
        </CardContent>
      </Card>
      <Card className="gap-0">
        <CardHeader>
          <CardTitle className="leading-[1.4] tracking-[-0.01em]">
            <h2>{t(($) => $.memberProfile.calendarLink.title)}</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-3.5">
          <dl className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 py-2.5">
            <dt className="col-start-1 text-xs leading-normal text-muted-foreground">
              {t(($) => $.memberProfile.calendarLink.state)}
            </dt>
            <dd className="col-start-1 text-sm leading-normal">
              {createdAt && timezone ? (
                <time dateTime={createdAt}>
                  {t(($) => $.memberProfile.calendarLink.created, {
                    date: displayDateTime({
                      dateStyle: "medium",
                      timeZone: timezone,
                    }).format(new Date(createdAt)),
                  })}
                </time>
              ) : calendarStatus === "absent" ? (
                t(($) => $.memberProfile.calendarLink.absent)
              ) : calendarStatus === "active" ? (
                t(($) => $.memberProfile.calendarLink.labels.active)
              ) : calendarLink?.status === "restricted" ||
                calendarLink?.status === "not_enabled" ? (
                summaryUnavailableLabel(calendarLink.status, t)
              ) : loading ? (
                <Skeleton className="h-5 w-24" />
              ) : (
                t(($) => $.memberProfile.readRequired)
              )}
            </dd>
            <dd className="col-start-2 row-start-1 row-span-2">
              <Badge variant={calendarStatus === "active" ? "success" : "secondary"}>
                {t(($) => $.memberProfile.calendarLink.labels[calendarStatus])}
              </Badge>
            </dd>
          </dl>
          <p className="mt-2 flex items-start gap-2 text-xs leading-normal text-muted-foreground">
            <LockIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            {t(($) => $.memberProfile.calendarLink.hint)}
          </p>
        </CardContent>
      </Card>
      {tools && <div className="flex flex-wrap gap-2">{tools}</div>}
    </aside>
  );
}
