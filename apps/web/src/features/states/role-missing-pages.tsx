import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { PanelMissingPage } from "../../components/panel-missing-page";
import { useAccountProjection } from "../auth/use-account-projection";
import { InstructorLayout } from "../instructor/instructor-layout";
import { MemberLayout } from "../member/member-layout";
import { useWorkspaceQuery } from "../workspace/workspace-query";
import { workspaceRoles } from "../workspace/workspace";

export const roleMissingSearch = z.object({
  org: z.uuid().optional(),
  center: z.uuid().optional(),
});
type Search = z.output<typeof roleMissingSearch>;
type RoleMissingProps = { initial: Search; onScope: (search: Search) => void };

export function InstructorMissingPage({ initial, onScope }: RoleMissingProps) {
  const { t } = useTranslation();
  const account = useAccountProjection();
  const router = useRouter();
  const workspace = useWorkspaceQuery(account.id, initial.org);
  return (
    <InstructorLayout
      key={`${account.id}:${initial.org ?? ""}:${initial.center ?? ""}`}
      account={account}
      initial={initial}
      title={t(($) => $.states.content.notFound.title)}
      onScope={({ organizationId, centerId }) => {
        if (
          organizationId &&
          centerId &&
          (organizationId !== initial.org || centerId !== initial.center)
        )
          onScope({ org: organizationId, center: centerId });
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
            href={
              assigned
                ? router.buildLocation({
                    to: "/instructor/today",
                    search: { org: scope.orgId, center: scope.centerId },
                  }).href
                : "/account"
            }
            label={assigned ? t(($) => $.instructorSession.back) : t(($) => $.states.home)}
          />
        );
      }}
    </InstructorLayout>
  );
}

export function MemberMissingPage({ initial, onScope }: RoleMissingProps) {
  const { t } = useTranslation();
  const account = useAccountProjection();
  const router = useRouter();
  return (
    <MemberLayout
      account={account}
      initial={initial}
      title={t(($) => $.states.content.notFound.title)}
      onScope={onScope}
    >
      {({ scope }) => (
        <PanelMissingPage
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
