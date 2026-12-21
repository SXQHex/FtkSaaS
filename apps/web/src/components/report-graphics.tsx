import { useTranslation } from "react-i18next";
import { Progress } from "@ftksaas/ui/components/progress";
import { formatMinorAmount } from "../lib/money";

export interface ReportChartPoint {
  id: string;
  label: string;
  currency: string;
  amount: bigint;
  count?: number | null;
  event?: boolean;
  value: number;
  display: string;
}

function WeeklySeries({
  points,
  currency,
  title,
}: {
  points: ReportChartPoint[];
  currency: string;
  title: string;
}) {
  const format = (minor: bigint) =>
    formatMinorAmount(String(minor), currency, { trimZeroFraction: true });
  const unit =
    10n **
    BigInt(
      new Intl.NumberFormat("tr-TR", { style: "currency", currency }).resolvedOptions()
        .maximumFractionDigits ?? 0,
    );
  const step = unit * 1000n;
  const peak = points.reduce((max, row) => (row.amount > max ? row.amount : max), 0n);
  const ceiling = peak ? ((peak + step - 1n) / step) * step : step;
  const left = Math.max(52, format(ceiling).length * 7 + 10);
  const width = Math.max(
    640,
    left +
      8 +
      points.length * (points.length <= 6 ? Math.max(70, format(ceiling).length * 7 + 12) : 40),
  );
  const slot = (width - left - 8) / points.length;
  const bar = Math.min(40, slot * 0.6);
  const label = title + ", " + points.map((row) => row.label + " " + row.display).join(", ");
  return (
    <div
      role="region"
      aria-label={title + " · " + currency}
      tabIndex={0}
      className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-ring"
    >
      <svg
        viewBox={`0 0 ${width} 240`}
        role="img"
        aria-label={label}
        className="block h-auto w-full overflow-visible text-[0.6875rem] tabular-nums"
        style={{ minWidth: `${width / 20}rem` }}
      >
        {[0, 1, 2, 3, 4].map((k) => (
          <g key={k}>
            <line
              className="stroke-border"
              x1={left}
              x2={width - 8}
              y1={212 - 49 * k}
              y2={212 - 49 * k}
            />
            <text className="fill-muted-foreground" x={left - 8} y={216 - 49 * k} textAnchor="end">
              {format((ceiling * BigInt(k)) / 4n)}
            </text>
          </g>
        ))}
        {points.map((row, i) => {
          const height = (196 * Number(row.amount)) / Number(ceiling);
          const x = left + slot * (i + 0.5);
          return (
            <g key={row.id}>
              <rect
                className="fill-primary hover:opacity-75"
                rx={3}
                x={x - bar / 2}
                y={212 - height}
                width={bar}
                height={height}
              >
                <title>
                  {row.label} · {row.display}
                </title>
              </rect>
              {points.length <= 6 && (
                <text
                  className="fill-foreground font-medium"
                  x={x}
                  y={206 - height}
                  textAnchor="middle"
                >
                  {format(row.amount)}
                </text>
              )}
              {(points.length - 1 - i) % (points.length > 6 ? 2 : 1) === 0 && (
                <text className="fill-muted-foreground" x={x} y={232} textAnchor="middle">
                  {row.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
export function WeeklyChart({ points }: { points?: ReportChartPoint[] }) {
  const { t } = useTranslation();
  if (!points?.length)
    return <p className="text-muted-foreground">{points ? t(($) => $.reports.empty) : "–"}</p>;
  return [
    ...Map.groupBy(
      points.filter((row) => row.currency),
      (row) => row.currency,
    ),
  ].map(([currency, series]) => (
    <WeeklySeries
      key={currency}
      currency={currency}
      points={series}
      title={t(($) => $.reports.weekly)}
    />
  ));
}

export function ReportBars({
  items,
}: {
  items: { id: string; label: string; detail: string; value: number }[];
}) {
  return (
    <div className="grid min-w-0 gap-3.5">
      {items.map((row) => (
        <div key={row.id} className="min-w-0">
          <div className="mb-1 flex flex-wrap justify-between gap-x-3">
            <b className="font-medium wrap-anywhere">{row.label}</b>
            <span className="text-muted-foreground tabular-nums">{row.detail}</span>
          </div>
          <Progress
            aria-label={row.label + " " + row.detail}
            value={Math.round(row.value)}
            className="[&_[data-slot=progress-indicator]]:rounded-full"
          />
        </div>
      ))}
    </div>
  );
}
