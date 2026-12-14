import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { ClientScope } from "../../lib/scoped-backend";
import { formatMinorAmount } from "../../lib/money";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { productsKeys } from "./products-query";
import { readProductHistory } from "./products";

export function ProductHistory(props: {
  scope: ClientScope;
  productId: string;
  currentVersionId?: string;
  timeZone?: string;
  onAccessLost: (error: unknown) => boolean;
}) {
  return (
    <>
      <HistoryPage {...props} view="versions" />
      <HistoryPage {...props} view="sales" />
    </>
  );
}
function HistoryPage({
  scope,
  productId,
  currentVersionId,
  timeZone = "UTC",
  view,
  onAccessLost,
}: {
  scope: ClientScope;
  productId: string;
  currentVersionId?: string;
  timeZone?: string;
  view: "versions" | "sales";
  onAccessLost: (error: unknown) => boolean;
}) {
  const { t } = useTranslation();
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [index, setIndex] = useState(0);
  const query = useQuery({
    queryKey: [...productsKeys.history(scope, productId), view, cursors[index]],
    queryFn: (context) => readProductHistory(scope, productId, view, cursors[index], context),
    retry: false,
  });
  useEffect(() => {
    if (query.error) onAccessLost(query.error);
  }, [query.error, onAccessLost]);
  const title =
    view === "versions" ? t(($) => $.products.versions) : t(($) => $.products.recentPurchases);
  const rows = query.isError ? [] : (query.data?.items ?? []);
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label={title}>
      <h3 className="text-[0.8125rem] font-medium">{title}</h3>
      {query.isError ? (
        <Alert variant="destructive">
          <AlertDescription>
            {t(($) => $.products.historyError)}
            <Button
              variant="outline"
              isDisabled={query.isFetching}
              onPress={() => {
                void query.refetch();
              }}
            >
              {t(($) => $.products.retry)}
            </Button>
          </AlertDescription>
        </Alert>
      ) : query.isPending ? (
        <p>{t(($) => $.products.historyLoading)}</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t(($) => $.products.historyEmpty)}</p>
      ) : (
        <ul className="divide-y overflow-hidden rounded-[0.625rem] border">
          {rows.map((row) => {
            const created = new Date(row.created_at);
            // Matches the reference's short date; the year stays when it differs from the read time.
            const year = (date: Date) =>
              new Intl.DateTimeFormat("tr-TR", { year: "numeric", timeZone }).format(date);
            const sameYear =
              query.data !== undefined && year(created) === year(new Date(query.data.as_of));
            const when = new Intl.DateTimeFormat("tr-TR", {
              day: "numeric",
              month: "short",
              ...(sameYear ? {} : { year: "numeric" }),
              timeZone,
            }).format(created);
            // The history reader only returns version or sale rows for these views.
            if ("target_product_id" in row || "active_right_holders" in row) return null;
            const version = "terms" in row;
            const current = version && row.id === currentVersionId;
            return (
              <li key={row.id} className="grid gap-0.5 px-3 py-2.5">
                <span className="flex justify-between gap-3">
                  {version ? (
                    <span>
                      {current ? (
                        <b className="font-semibold">
                          {t(($) => $.products.versionLabel, { version: row.version_number })}
                        </b>
                      ) : (
                        t(($) => $.products.versionLabel, { version: row.version_number })
                      )}
                      {current && ` · ${t(($) => $.products.currentVersion)}`}
                    </span>
                  ) : (
                    <span>{row.display_name ?? row.product_name}</span>
                  )}
                  <span className={version ? "text-muted-foreground tabular-nums" : "tabular-nums"}>
                    {version ? when : formatMinorAmount(row.net_minor, row.currency)}
                  </span>
                </span>
                <span className="text-[0.8125rem] text-muted-foreground">
                  {version ? (
                    // The reference shows the immutable version note, or a dash without one.
                    <span>{row.version_note ?? "-"}</span>
                  ) : (
                    <>
                      <span className="tabular-nums">
                        {`${when} · ${t(($) => $.products.versionLabel, { version: row.product_version_number })}`}
                      </span>
                      {row.state !== "active" && ` · ${t(($) => $.products.saleStates[row.state])}`}
                    </>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {(index > 0 || Boolean(query.data?.next_cursor)) && (
        <div role="group" className="flex flex-wrap gap-2" aria-label={title}>
          <Button
            size="sm"
            variant="outline"
            isDisabled={index === 0 || query.isFetching}
            onPress={() => setIndex((value) => value - 1)}
          >
            {t(($) => $.products.previous)}
          </Button>
          <Button
            size="sm"
            variant="outline"
            isDisabled={query.isError || query.isFetching || !query.data?.next_cursor}
            onPress={() => {
              const next = query.data?.next_cursor;
              if (next) {
                setCursors((values) => [...values.slice(0, index + 1), next]);
                setIndex((value) => value + 1);
              }
            }}
          >
            {t(($) => $.products.next)}
          </Button>
        </div>
      )}
    </section>
  );
}
