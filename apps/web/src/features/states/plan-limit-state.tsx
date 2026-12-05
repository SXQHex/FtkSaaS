import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { StateView } from "./state-view";
import type { ReachedPlanLimit } from "../settings/settings-subscription";

export function PlanLimitState({
  capacity,
  planName,
  recovery,
  actions,
  headingLevel = 2,
}: {
  capacity: ReachedPlanLimit;
  planName: string;
  recovery?: string;
  actions?: ReactNode;
  headingLevel?: 2 | 3;
}) {
  const { t, i18n } = useTranslation();
  const resource = t(($) => $.states.planLimit.resources[capacity.key], { returnObjects: true });
  const number = new Intl.NumberFormat(i18n.resolvedLanguage);
  const usage = t(($) => $.states.planLimit.usage, {
    plan: planName,
    resource: resource.label,
    used: number.format(capacity.used),
    limit: number.format(capacity.limit),
  });
  return (
    <StateView
      kind="limit"
      headingLevel={headingLevel}
      compact
      title={resource.title}
      description={recovery ? usage + " " + recovery : usage}
      actions={actions}
    />
  );
}
