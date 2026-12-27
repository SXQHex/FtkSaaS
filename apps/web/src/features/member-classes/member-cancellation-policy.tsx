import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { useTranslation } from "react-i18next";
import { cn } from "@ftksaas/ui/lib/utils";
import type { MemberLessonCancellation } from "@ftksaas/api-contracts";
export function MemberCancellationPolicy({
  value,
  timezone,
  compact = false,
}: {
  value: MemberLessonCancellation;
  timezone: string;
  compact?: boolean;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation();
  if (value.status !== "available" || !value.terms)
    return <p>{t(($) => $.memberClasses.policyUnknown)}</p>;
  const terms = value.terms;
  return (
    <div
      className={cn(
        "flex",
        compact
          ? "flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground"
          : "flex-col gap-2 text-sm",
      )}
    >
      <p>
        {t(($) => $.memberClasses.policyBefore, {
          effect: t(($) => $.memberClasses.effects[terms.before_cutoff]),
        })}
      </p>
      <p>
        {t(($) => $.memberClasses.policyAfter, {
          effect: t(($) => $.memberClasses.effects[terms.after_cutoff]),
        })}
      </p>
      <p>
        {t(($) => $.memberClasses.policyNoShow, {
          effect: t(($) => $.memberClasses.effects[terms.no_show]),
        })}
      </p>
      {value.cutoff_at && (
        <p>
          {t(($) => $.memberClasses.cutoff, {
            time: displayDateTime("tr-TR", {
              dateStyle: "medium",
              timeStyle: "short",
              timeZone: timezone,
            }).format(new Date(value.cutoff_at)),
          })}
        </p>
      )}
    </div>
  );
}
