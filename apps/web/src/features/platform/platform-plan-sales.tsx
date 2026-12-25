import { useId, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Badge } from "@ftksaas/ui/components/badge";
import { Button } from "@ftksaas/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@ftksaas/ui/components/card";
import { Field, FieldError, FieldLabel } from "@ftksaas/ui/components/field";
import { Textarea } from "@ftksaas/ui/components/textarea";
import { cacheVerifiedReadback } from "../../lib/cache-invalidation";
import { usePlatformActivity } from "./platform-activity-context";
import { PlatformActionReview } from "./platform-action-review";
import { billingReason } from "./platform-payment";
import { PlatformReadError } from "./platform-read-error";
import {
  confirmPlanSale,
  planSaleIntent,
  platformPlanSalesKey,
  readPlanSaleResult,
  readPlanSales,
  writePlanSale,
  type PlanSaleIntent,
} from "./platform-provisioning";

export function PlatformPlanSales({
  accountId,
  onDenied,
}: {
  accountId: string;
  onDenied: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const client = useQueryClient();
  const { record } = usePlatformActivity();
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [reason, setReason] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [review, setReview] = useState<PlanSaleIntent>();
  const key = platformPlanSalesKey(accountId);
  const sales = useQuery({
    queryKey: key,
    queryFn: (context) => readPlanSales(accountId, context),
    retry: false,
    gcTime: 0,
    refetchOnMount: "always",
  });
  const title = t(($) => $.platform.planSales.title);
  const planName = (plan: PlanSaleIntent["plan"]) => t(($) => $.settings.subscriptionPlans[plan]);
  const action = (onSale: boolean) =>
    t(($) => (onSale ? $.platform.planSales.open : $.platform.planSales.close));
  function prepare(plan: PlanSaleIntent["plan"], onSale: boolean, version: number) {
    const parsed = billingReason.safeParse(reason);
    if (!parsed.success) {
      setInvalid(true);
      reasonRef.current?.focus();
      return;
    }
    setReview(planSaleIntent({ accountId, plan, onSale, version, reason: parsed.data }));
  }
  if (sales.isError)
    return <PlatformReadError error={sales.error} onRetry={() => void sales.refetch()} />;
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>
          <h2>{title}</h2>
        </CardTitle>
        <CardDescription>{t(($) => $.platform.planSales.description)}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {sales.isPending ? (
          <p role="status">{t(($) => $.platform.loading)}</p>
        ) : (
          <>
            <Field className="max-w-xl">
              <FieldLabel htmlFor={id + "-reason"}>{t(($) => $.platform.reason)}</FieldLabel>
              <Textarea
                id={id + "-reason"}
                ref={reasonRef}
                value={reason}
                maxLength={1000}
                required
                aria-invalid={invalid}
                aria-describedby={invalid ? id + "-reason-error" : undefined}
                onChange={(event) => {
                  setReason(event.target.value);
                  setInvalid(false);
                }}
              />
              {invalid && (
                <FieldError id={id + "-reason-error"}>
                  {t(($) => $.platform.reasonError)}
                </FieldError>
              )}
            </Field>
            <ul aria-label={title} className="divide-y rounded-lg border">
              {sales.data.map((row) => (
                <li
                  key={row.plan}
                  className="flex flex-wrap items-center justify-between gap-3 px-3 py-3"
                >
                  <p className="font-medium">{planName(row.plan)}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">
                      {t(($) =>
                        row.on_sale ? $.platform.planSales.onSale : $.platform.planSales.offSale,
                      )}
                    </Badge>
                    <Button
                      variant="outline"
                      size="sm"
                      isDisabled={sales.isFetching}
                      aria-label={t(($) => $.platform.planSales.actionFor, {
                        plan: planName(row.plan),
                        action: action(!row.on_sale),
                      })}
                      onPress={() => prepare(row.plan, !row.on_sale, row.version)}
                    >
                      {action(!row.on_sale)}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
      {review && (
        <PlatformActionReview
          intent={review}
          title={action(review.onSale)}
          completed={t(
            ($) =>
              review.onSale
                ? $.platform.completed.planSaleOpened
                : $.platform.completed.planSaleClosed,
            { plan: planName(review.plan) },
          )}
          description={t(($) =>
            review.onSale ? $.platform.planSales.openEffect : $.platform.planSales.closeEffect,
          )}
          rows={[
            {
              id: "plan",
              title: t(($) => $.platform.planSales.plan),
              detail: planName(review.plan),
            },
            { id: "reason", title: t(($) => $.platform.reason), detail: review.reason },
          ]}
          beforeWrite={confirmPlanSale}
          write={writePlanSale}
          read={readPlanSaleResult}
          onResult={async (current) => {
            record({
              key: review.key,
              kind: review.onSale ? "planSaleOpened" : "planSaleClosed",
              subject: planName(review.plan),
            });
            await cacheVerifiedReadback(client, key, current);
            setReason("");
          }}
          onClose={() => setReview(undefined)}
          onReload={() => {
            setReview(undefined);
            void sales.refetch();
          }}
          onDenied={onDenied}
        />
      )}
    </Card>
  );
}
