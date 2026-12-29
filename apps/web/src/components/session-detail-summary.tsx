import { categoryCount, limitedCategories, totalBinds } from "@/lib/booking-categories";
import { useTranslation } from "react-i18next";
import type { SessionCapacityView } from "@ftksaas/api-contracts";
import { Avatar, AvatarFallback } from "@ftksaas/ui/components/avatar";
import { Badge } from "@ftksaas/ui/components/badge";
import { Button } from "@ftksaas/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@ftksaas/ui/components/card";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@ftksaas/ui/components/item";
import { Progress } from "@ftksaas/ui/components/progress";
import { cn } from "@ftksaas/ui/lib/utils";

export function SessionPersonAvatar({
  name,
  size = "sm",
}: {
  name: string;
  size?: "sm" | "default";
}) {
  const { i18n } = useTranslation();
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join("");
  return (
    <Avatar
      size={size}
      className="after:mix-blend-normal dark:after:mix-blend-normal"
      aria-hidden="true"
    >
      <AvatarFallback className="text-xs group-data-[size=sm]/avatar:text-[0.625rem]">
        {initials.toLocaleUpperCase(i18n.language)}
      </AvatarFallback>
    </Avatar>
  );
}

function SessionCapacity({ capacity }: { capacity: SessionCapacityView }) {
  const { t } = useTranslation();
  const { held, total, remaining, categories, category_held: categoryHeld } = capacity;
  const showSeats = total > 0 && total <= 24 && held + remaining === total;

  return (
    <Card className="gap-0">
      <CardHeader>
        <CardTitle>
          <h2 className="leading-[1.4] tracking-[-0.01em]">{t(($) => $.sessionDetail.capacity)}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-3.5">
        {categories ? (
          <div className="flex flex-col gap-2.5">
            {[
              ...limitedCategories(categories).map((category) => ({
                key: category,
                label: t(($) => $.sessionDetail[category]),
                limit: categoryCount(categories, category) ?? 0,
                filled: categoryCount(categoryHeld, category),
              })),
              ...(totalBinds(capacity)
                ? [
                    {
                      key: "total",
                      label: t(($) => $.sessionDetail.totalLimit),
                      limit: total,
                      filled: held,
                    },
                  ]
                : []),
            ].map(({ key, label, limit, filled }) => {
              return (
                <div key={key} className="flex flex-col gap-1">
                  <div className="flex justify-between gap-2 text-[0.8125rem] leading-normal tabular-nums">
                    <span>{label}</span>
                    <span>
                      {t(($) => $.sessionDetail.capacityValue, {
                        held: filled ?? t(($) => $.sessionDetail.unknown),
                        total: limit,
                      })}
                    </span>
                  </div>
                  {filled != null && (
                    <Progress
                      aria-label={label}
                      value={Math.min(filled, limit)}
                      maxValue={Math.max(1, limit)}
                      className="**:data-[slot=progress-track]:h-1 **:data-[slot=progress-indicator]:rounded-full"
                    />
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <>
            <p className="text-[2rem] leading-[1.1] font-semibold tracking-[-0.02em] tabular-nums">
              {held}
              <span className="text-[1.1rem] font-normal text-muted-foreground"> / {total}</span>
            </p>
            <p className="mb-3 leading-normal text-muted-foreground">
              {t(($) => $.sessionDetail.remaining, { remaining })}
            </p>
            <Progress
              aria-label={t(($) => $.sessionDetail.capacity)}
              value={Math.min(held, total)}
              maxValue={Math.max(total, 1)}
              className={cn(showSeats && "block *:data-[slot=progress-track]:hidden")}
            >
              {showSeats && (
                <div aria-hidden="true" className="grid grid-cols-12 gap-1">
                  {Array.from({ length: total }, (_, index) => (
                    <Badge
                      key={index}
                      variant={index < held ? "default" : "outline"}
                      className={cn(
                        "h-7 w-full rounded-[0.3125rem] p-0",
                        index >= held && "border-0 inset-ring-[1.5px] inset-ring-primary",
                      )}
                    />
                  ))}
                </div>
              )}
            </Progress>
            <div className="mt-2.5 flex flex-wrap gap-x-3.5 gap-y-1 text-xs leading-normal text-muted-foreground tabular-nums">
              <span className="inline-flex items-center gap-1.5">
                <Badge aria-hidden="true" className="size-2.5 rounded-[3px] p-0" />
                {t(($) => $.sessionDetail.allocatedSeats, { held })}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Badge
                  aria-hidden="true"
                  variant="outline"
                  className="size-2.5 rounded-[3px] border-0 p-0 inset-ring-[1.5px] inset-ring-primary"
                />
                {t(($) => $.sessionDetail.availableSeats, { remaining })}
              </span>
            </div>
          </>
        )}
        <p className="mt-3 text-xs leading-normal text-muted-foreground">
          {t(($) => $.sessionDetail.capacityHint)}
        </p>
      </CardContent>
    </Card>
  );
}

export function SessionDetailSummary({
  capacity,
  instructors,
  locked,
  onChangeInstructor,
}: {
  capacity: SessionCapacityView;
  instructors: { id: string; name: string }[];
  locked?: boolean;
  onChangeInstructor?: () => void;
}) {
  const { t } = useTranslation();
  const teacher = t(($) => $.sessionDetail.teacher);
  return (
    <aside className="flex min-w-0 flex-col gap-4">
      <SessionCapacity capacity={capacity} />
      <Card className="pt-3.5">
        <CardHeader className="sr-only">
          <CardTitle>
            <h2>{teacher}</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex items-center gap-3">
          {instructors.length ? (
            <ItemGroup className="min-w-0 flex-1">
              {instructors.map((person) => (
                <Item
                  key={person.id}
                  role="listitem"
                  size="xs"
                  className="flex-nowrap gap-3 border-0 p-0"
                >
                  <SessionPersonAvatar name={person.name} size="default" />
                  <ItemContent className="min-w-0 group-data-[size=xs]/item:gap-0">
                    <ItemTitle className="leading-normal wrap-anywhere">{person.name}</ItemTitle>
                    <ItemDescription size="sm">{teacher}</ItemDescription>
                  </ItemContent>
                </Item>
              ))}
            </ItemGroup>
          ) : (
            <p className="min-w-0 flex-1 text-muted-foreground">
              {teacher} · {t(($) => $.sessionDetail.unknown)}
            </p>
          )}
          <Button
            variant="ghost"
            size="sm"
            isDisabled={locked || !onChangeInstructor}
            onPress={onChangeInstructor}
          >
            {t(($) => $.sessionDetail.changeTeacher)}
          </Button>
        </CardContent>
      </Card>
    </aside>
  );
}
