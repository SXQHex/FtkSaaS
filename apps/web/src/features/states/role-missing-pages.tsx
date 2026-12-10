import { getRouteApi, useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { PanelMissingPage } from "../../components/panel-missing-page";
import { useAccountProjection } from "../auth/use-account-projection";
import { InstructorLayout } from "../instructor/instructor-layout";
import { MemberLayout } from "../member/member-layout";
import { useWorkspaceQuery } from "../workspace/workspace-query";
import { workspaceRoles } from "../workspace/workspace";

const instructorRoute = getRouteApi("/instructor/$");
const memberRoute = getRouteApi("/member/$");

export function InstructorMissingPage() {
  const { t } = useTranslation();
  const account = useAccountProjection();
  const router = useRouter();
  const initial = instructorRoute.useSearch();
  const params = instructorRoute.useParams();
  const navigate = instructorRoute.useNavigate();
  const workspace = useWorkspaceQuery(account.id, initial.org);
  const title = t(($) => $.states.content.notFound.title);
  return (
    <InstructorLayout
      key={`${account.id}:${initial.org ?? ""}:${initial.center ?? ""}`}
      account={account}
      initial={initial}
      title={title}
      onScope={({ organizationId, centerId }) => {
        if (
          organizationId &&
          centerId &&
          (organizationId !== initial.org || centerId !== initial.center)
        )
          void navigate({
            to: "/instructor/$",
            params,
            search: { org: organizationId, center: centerId },
            replace: true,
          });
      }}
    >
      {({ scope }) => {
        const view = workspace.isSuccess ? workspace.data : undefined;
        const assigned =
          view?.selected?.id === scope.orgId &&
          (workspaceRoles(view, scope.centerId).includes("instructor") ||
            view.selected.self_context?.centers.some(
              (center) => center.center_id === scope.centerId && center.instructor,
            ));
        return (
          <PanelMissingPage
            pageGutter={false}
            title={title}
            description={t(($) => $.states.missingPageHint)}
            href={
              assigned
                ? router.buildLocation({
                    to: "/instructor/today",
                    search: { org: scope.orgId, center: scope.centerId },
                  }).href
                : "/account"
            }
            label={assigned ? t(($) => $.states.backToInstructorToday) : t(($) => $.states.home)}
          />
        );
      }}
    </InstructorLayout>
  );
}

export function MemberMissingPage() {
  const { t } = useTranslation();
  const account = useAccountProjection();
  const router = useRouter();
  const initial = memberRoute.useSearch();
  const params = memberRoute.useParams();
  const navigate = memberRoute.useNavigate();
  const title = t(($) => $.states.content.notFound.title);
  return (
    <MemberLayout
      account={account}
      initial={initial}
      title={title}
      onScope={(search) => void navigate({ to: "/member/$", params, search, replace: true })}
    >
      {({ scope }) => (
        <PanelMissingPage
          title={title}
          description={t(($) => $.states.missingPageHint)}
          href={
            router.buildLocation({
              to: "/member/classes",
              search: { org: scope.orgId, center: scope.centerId },
            }).href
          }
          label={t(($) => $.states.backToMemberClasses)}
        />
      )}
    </MemberLayout>
  );
}
