import type { ReactNode } from "react";
import type { TFunction } from "i18next";
import type { PlanLimitRejection } from "@ftksaas/api-contracts";
import { useTranslation } from "react-i18next";
import { StateView } from "./state-view";

function planLimitCopy(
  t: TFunction<"common">,
  locale: string | undefined,
  capacity: PlanLimitRejection,
  plan?: string,
) {
  const resource = t(($) => $.states.planLimit.resources[capacity.key], { returnObjects: true });
  const { usage, threshold, unit } = capacity;
  if (capacity.key === "retained_resources" || (usage === undefined && threshold === undefined)) {
    return { title: resource.title };
  }

  const number = new Intl.NumberFormat(
    locale,
    unit === "bytes" || unit === "days"
      ? { style: "unit", unit: unit === "bytes" ? "byte" : "day", unitDisplay: "long" }
      : undefined,
  );
  let description: string | undefined;
  if (usage !== undefined && threshold !== undefined) {
    const used = number.format(usage);
    const limit = number.format(threshold);
    description = plan
      ? t(($) => $.states.planLimit.usage, { plan, resource: resource.label, used, limit })
      : t(($) => $.states.planLimit.measuredUsage, { used, limit });
  } else if (threshold !== undefined) {
    description = t(($) => $.states.planLimit.thresholdOnly, { limit: number.format(threshold) });
  } else if (usage !== undefined) {
    description = t(($) => $.states.planLimit.usageOnly, { used: number.format(usage) });
  }
  return { title: resource.title, description };
}

export function PlanLimitState({
  capacity,
  planName,
  recovery,
  actions,
  headingLevel = 2,
  traceId,
}: {
  capacity: PlanLimitRejection;
  planName?: string;
  recovery?: string;
  actions?: ReactNode;
  headingLevel?: 1 | 2 | 3;
  traceId?: string;
}) {
  const { t, i18n } = useTranslation();
  const { title, description } = planLimitCopy(t, i18n.resolvedLanguage, capacity, planName);
  return (
    <StateView
      kind="limit"
      headingLevel={headingLevel}
      compact={headingLevel !== 1}
      title={title}
      description={[description, recovery].filter(Boolean).join(" ") || null}
      actions={actions}
      traceId={traceId}
    />
  );
}

export function PlanLimitMessage({
  limit,
  fallback,
}: {
  limit?: PlanLimitRejection;
  fallback?: string;
}) {
  const { t, i18n } = useTranslation();
  if (!limit) return fallback ?? null;
  const { title, description } = planLimitCopy(t, i18n.resolvedLanguage, limit);
  return description ? `${title}. ${description}` : title;
}
