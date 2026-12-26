import { useEffect, useRef, useState } from "react";
import { Navigate, getRouteApi } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { CenterView } from "@ftksaas/api-contracts";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button, LinkButton } from "@ftksaas/ui/components/button";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
import { AuthLayout } from "../auth/auth-layout";
import { useAccountProjection } from "../auth/use-account-projection";
import { WorkspaceEntry } from "./workspace-entry";
import { refreshWorkspace, useWorkspaceQuery } from "./workspace-query";
import { workspaceHome } from "./workspace-home";

const route = getRouteApi("/account_/workspace");
// Organization ids are UUIDs, so this option can never match a studio.
const platformChoice = "platform";

export function WorkspaceEntryPage() {
  const { t } = useTranslation();
  const { org } = route.useSearch();
  const navigate = route.useNavigate();
  const account = useAccountProjection(true);
  const queries = useQueryClient();
  const workspace = useWorkspaceQuery(account.id, org);
  const [lastOrganization, setLastOrganization] = useState(org);
  const snapshot = workspace.data;
  const selected = snapshot?.selected;
  const operator = account.platform_scope?.organizations === true;
  // An operator always starts at the first step, even with one studio or none.
  const platform = operator && !org;
  const centers = snapshot?.centers.filter((center) => center.state === "active") ?? [];
  const unavailable =
    !platform &&
    (!snapshot?.organizations.length ||
      (org && !selected) ||
      (selected && (selected.state !== "active" || selected.access_mode === "closed")));
  const close = () =>
    navigate({
      to: "/account",
      search: { org: unavailable ? undefined : selected?.id, personal: true },
      replace: true,
    });
  if (workspace.isPending)
    return (
      <AuthLayout>
        <div role="status" className="grid gap-3">
          <p>{t(($) => $.workspace.entry.loading)}</p>
          <Skeleton className="h-24" />
        </div>
      </AuthLayout>
    );
  if (workspace.isError)
    return (
      <AuthLayout>
        <div className="grid gap-4">
          <Alert variant="destructive">
            <AlertDescription>{t(($) => $.auth.readError)}</AlertDescription>
          </Alert>
          <div className="flex flex-wrap gap-2">
            <Button onPress={() => void workspace.refetch()}>{t(($) => $.auth.retry)}</Button>
            <Button variant="outline" onPress={() => void close()}>
              {t(($) => $.workspace.entry.account)}
            </Button>
          </div>
        </div>
      </AuthLayout>
    );
  if (unavailable)
    return (
      <AuthLayout>
        <UnavailableWorkspace onAccount={() => void close()} />
      </AuthLayout>
    );
  if (selected && !platform)
    return (
      <AuthLayout>
        <WorkspaceCenterEntry
          key={selected.id}
          organizationId={selected.id}
          centers={centers}
          home={centers.length === 1 ? workspaceHome(snapshot, centers[0]?.id) : undefined}
          onChoose={async (centerId) => {
            const verified = await refreshWorkspace(queries, account.id, selected.id).catch(
              () => undefined,
            );
            if (
              verified?.selected?.state !== "active" ||
              verified.selected.access_mode === "closed" ||
              !verified.centers.some(
                (center) => center.id === centerId && center.state === "active",
              )
            )
              return;
            const home = workspaceHome(verified, centerId);
            if (home) {
              await navigate({ href: home, replace: true });
              return;
            }
            await navigate({
              to: "/account",
              search: { org: selected.id, center: centerId, personal: true },
              replace: true,
            });
          }}
          onBack={
            operator || (snapshot?.organizations.length ?? 0) > 1
              ? () => void navigate({ search: {}, replace: true })
              : undefined
          }
          onAccount={() => void close()}
        />
      </AuthLayout>
    );
  return (
    <AuthLayout>
      <WorkspaceEntry
        key="organization"
        step="organization"
        platform={platform}
        initialChoice={lastOrganization}
        options={[
          ...(platform
            ? [
                {
                  id: platformChoice,
                  name: t(($) => $.platform.title),
                  detail: t(($) => $.workspace.entry.platformDetail),
                },
              ]
            : []),
          ...(snapshot?.organizations ?? []).map((organization) => {
            const scope = organization.self_management_scope;
            const role = scope?.owner
              ? "owner"
              : scope?.org_manager
                ? "org_manager"
                : scope?.managed_center_ids.length
                  ? "center_manager"
                  : organization.self_center_permissions?.some((center) => center.staff)
                    ? "staff"
                    : organization.self_context?.centers.some((center) => center.instructor)
                      ? "instructor"
                      : undefined;
            return {
              id: organization.id,
              name: organization.name,
              disabled: organization.state !== "active" || organization.access_mode === "closed",
              detail: role && t(($) => $.workspace.roles[role]),
            };
          }),
        ]}
        onChoose={(id) => {
          if (platform && id === platformChoice) return navigate({ to: "/platform" });
          setLastOrganization(id);
          return navigate({ search: { org: id }, replace: true });
        }}
        onAccount={() => void close()}
      />
    </AuthLayout>
  );
}

function WorkspaceCenterEntry({
  organizationId,
  centers,
  home,
  onChoose,
  onBack,
  onAccount,
}: {
  organizationId: string;
  centers: CenterView[];
  home?: string;
  onChoose: (centerId: string) => Promise<void>;
  onBack?: () => void;
  onAccount: () => void;
}) {
  const [chooseCenter] = useState(() => centers.length > 1);
  if (!chooseCenter)
    return (
      <Navigate
        to="/account"
        search={{ org: organizationId, center: centers[0]?.id, personal: true }}
        href={home}
        replace
      />
    );
  if (!centers.length) return <UnavailableWorkspace onAccount={onAccount} />;
  return (
    <WorkspaceEntry
      step="center"
      options={centers}
      onChoose={onChoose}
      onBack={onBack}
      onAccount={onAccount}
    />
  );
}

function UnavailableWorkspace({ onAccount }: { onAccount: () => void }) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <section className="grid gap-4" aria-labelledby="workspace-entry-unavailable">
      <div>
        <h1 id="workspace-entry-unavailable" ref={heading} tabIndex={-1} className="outline-none">
          {t(($) => $.workspace.entry.unavailable)}
        </h1>
        <p className="mt-1 text-muted-foreground">{t(($) => $.workspace.entry.unavailableHint)}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <LinkButton href="/login">{t(($) => $.auth.backLogin)}</LinkButton>
        <Button variant="outline" onPress={onAccount}>
          {t(($) => $.workspace.entry.account)}
        </Button>
      </div>
    </section>
  );
}
