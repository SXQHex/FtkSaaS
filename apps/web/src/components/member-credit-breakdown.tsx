import { useTranslation } from "react-i18next";

export interface MemberCreditCounts {
  available: number;
  reserved: number;
  consumed: number;
}

const creditBuckets = [
  { key: "available", className: "bg-primary" },
  { key: "reserved", className: "bg-[color-mix(in_oklab,var(--primary)_45%,transparent)]" },
  { key: "consumed", className: "bg-border" },
] as const;

export function MemberCreditBreakdown({ counts }: { counts: MemberCreditCounts }) {
  const { t } = useTranslation();
  const total = counts.available + counts.reserved + counts.consumed;

  return (
    <div data-credit-breakdown className="flex flex-col gap-2">
      {total > 0 && (
        <div aria-hidden="true" className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-muted">
          {creditBuckets.map(({ key, className }) => (
            <span
              key={key}
              className={className}
              style={{ width: `${(counts[key] / total) * 100}%` }}
            />
          ))}
        </div>
      )}
      <dl className="flex flex-wrap gap-x-5 gap-y-1 text-[0.8125rem] tabular-nums">
        {creditBuckets.map(({ key }) => (
          <div key={key} className="flex items-baseline gap-1">
            <dt className="order-2 text-muted-foreground">
              {t(($) => $.memberProfile.counts[key])}
            </dt>
            <dd className="font-semibold">{counts[key]}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
