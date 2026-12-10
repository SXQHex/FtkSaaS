import { useTranslation } from "react-i18next";
import { Badge } from "@ftksaas/ui/components/badge";
import { Item, ItemSeparator } from "@ftksaas/ui/components/item";

export function OverviewCurrentTime({ time }: { time: string }) {
  const { t } = useTranslation();

  return (
    <Item
      role="listitem"
      aria-label={t(($) => $.overview.now, { time })}
      className="overview-current-time relative z-1 h-px border-0 p-0 first:mt-3 last:mb-3"
    >
      <ItemSeparator aria-hidden className="absolute inset-x-0 top-0 m-0" />
      <Badge
        variant="secondary"
        aria-hidden
        className="absolute -top-2.25 inset-s-8 h-4.5 rounded-none border-0 px-1.5 py-0"
      >
        <time dateTime={time} className="font-semibold tabular-nums">
          {time}
        </time>
      </Badge>
    </Item>
  );
}
