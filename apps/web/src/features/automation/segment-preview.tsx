import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { SegmentDefinition } from "@ftksaas/api-contracts";
import type { ClientScope } from "../../lib/scoped-backend";
import { automationDiscoveryKey, readSegmentPreview } from "./automation-discovery";

/** Typing a number should not read once per key press. */
const settleMs = 400;

/**
 * "Şu an eşleşen" (target sg-res): XREQ-089 #12 discovery:preview of the unsaved definition in the
 * open center. Read-only; nothing is shown until the definition is valid and the read returns.
 */
export function SegmentMatchPreview({
  scope,
  definition,
  onAccessLost,
}: {
  scope: ClientScope;
  definition: SegmentDefinition | undefined;
  onAccessLost: (cause: unknown) => boolean;
}) {
  const { t } = useTranslation();
  const wanted = definition ? JSON.stringify(definition) : undefined;
  const [settled, setSettled] = useState(wanted);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(wanted), settleMs);
    return () => clearTimeout(timer);
  }, [wanted]);
  const query = useQuery({
    queryKey: [...automationDiscoveryKey(scope), "preview", settled],
    queryFn: (context) =>
      readSegmentPreview(scope, JSON.parse(settled!) as SegmentDefinition, context, {
        includeEmailEffect: true,
      }),
    enabled: !!settled,
    retry: false,
    refetchOnWindowFocus: false,
  });
  useEffect(() => {
    if (query.error) onAccessLost(query.error);
  }, [query.error, onAccessLost]);
  const current = !!wanted && wanted === settled;
  const activeMembers = definition?.all?.some(
    (condition) =>
      condition.field === "active_student" &&
      condition.operator === "eq" &&
      condition.value === true,
  );
  function displayMatch(row: { name: string; emailEffect?: { permission: string } }) {
    const permission = row.emailEffect?.permission;
    return permission === "disabled" || permission === "unavailable"
      ? t(($) => $.automation.recipientPermission, {
          name: row.name,
          permission: t(($) => $.automation.emailPermissions[permission]),
        })
      : row.name;
  }
  return (
    <div aria-live="polite" className="grid gap-1 text-sm">
      {!wanted ? (
        <p className="text-muted-foreground">{t(($) => $.automation.preview.incomplete)}</p>
      ) : !current || query.isPending ? (
        <p className="text-muted-foreground">{t(($) => $.automation.preview.loading)}</p>
      ) : query.isError || !query.data.summary ? (
        <p className="text-muted-foreground">{t(($) => $.automation.preview.error)}</p>
      ) : (
        <div className="rounded-lg border px-3 py-2.5">
          <div className="flex flex-wrap justify-between gap-x-3">
            <p className="font-medium">
              {t(($) => $.automation.preview.count, { count: query.data.summary.matched_count })}
            </p>
            {activeMembers && (
              <p className="text-muted-foreground">
                {t(($) => $.automation.preview.activeMembers)}
              </p>
            )}
          </div>
          <p className="text-[0.8125rem] text-muted-foreground">
            {query.data.summary.matched_count === 0
              ? t(($) => $.automation.preview.none)
              : query.data.summary.matched_count > query.data.items.length
                ? t(($) => $.automation.preview.namesMore, {
                    names: query.data.items.map(displayMatch).join(", "),
                    count: query.data.summary.matched_count - query.data.items.length,
                  })
                : query.data.items.map(displayMatch).join(", ")}
          </p>
        </div>
      )}
    </div>
  );
}
