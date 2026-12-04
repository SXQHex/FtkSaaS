import { useCallback } from "react";
import { useLocation, useSearch, useParams, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { useAccountProjection } from "../auth/use-account-projection";
import type { WorkspaceSelection } from "../workspace/workspace-layout";
import { InstructorLayout } from "./instructor-layout";
import { InstructorSessionContent } from "./instructor-session-content";

const scheduleReturn = z.object({
  instructorScheduleReturn: z.object({ org: z.uuid(), center: z.uuid(), week: z.int().optional() }),
});

export function InstructorSessionRoutePage() {
  const account = useAccountProjection(),
    search = useSearch({ from: "/instructor/sessions/$sessionId" }),
    { sessionId } = useParams({ from: "/instructor/sessions/$sessionId" }),
    navigate = useNavigate();
  const { t } = useTranslation();
  const state = useLocation({ select: (location) => location.state });
  const returnRoute = scheduleReturn.safeParse(state).data?.instructorScheduleReturn;
  const resolve = useCallback(
    (selection: WorkspaceSelection) => {
      if (
        selection.organizationId &&
        selection.centerId &&
        (selection.organizationId !== search.org || selection.centerId !== search.center)
      )
        void navigate({
          to: "/instructor/today",
          search: { org: selection.organizationId, center: selection.centerId },
          replace: true,
        });
    },
    [navigate, search.org, search.center],
  );
  return (
    <InstructorLayout
      key={`${account.id}:${search.org ?? ""}:${search.center ?? ""}:${sessionId}`}
      account={account}
      initial={search}
      title={t(($) => $.instructorSession.title)}
      onScope={resolve}
    >
      {({ scope, onLockChange, preservePending }) => {
        const schedule =
          returnRoute?.org === scope.orgId && returnRoute.center === scope.centerId
            ? returnRoute
            : undefined;
        const search = { org: scope.orgId, center: scope.centerId };
        return (
          <InstructorSessionContent
            scope={scope}
            sessionId={sessionId}
            backLabel={t(($) => (schedule ? $.instructorSchedule.title : $.instructorToday.title))}
            onLockChange={onLockChange}
            preservePending={preservePending}
            onBack={() => {
              if (schedule)
                void navigate({
                  to: "/instructor/schedule",
                  search: { ...search, week: schedule.week },
                });
              else void navigate({ to: "/instructor/today", search });
            }}
          />
        );
      }}
    </InstructorLayout>
  );
}
