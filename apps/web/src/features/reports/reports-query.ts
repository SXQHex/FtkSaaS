import type { ClientScope } from "../../lib/scoped-backend";

export const reportKeys = {
  views: (scope: ClientScope) => ["report-view", scope] as const,
  debtors: (scope: ClientScope) =>
    [...reportKeys.views(scope), "debtors", "collections_debts"] as const,
  financeSummary: (scope: ClientScope) => ["report-finance-summary", scope] as const,
};

export function reportSessionMetricsFamilies(scope: ClientScope) {
  return (["sessions", "attendance", "revenue"] as const).map(
    (name) => [...reportKeys.views(scope), name, "session_metrics"] as const,
  );
}

export function reportCollectionFamilies(scope: ClientScope) {
  return [
    reportKeys.financeSummary(scope),
    reportKeys.debtors(scope),
    [...reportKeys.views(scope), "collections", "collection_breakdown"],
  ] as const;
}

export function reportSalesFamilies(scope: ClientScope) {
  return [
    [...reportKeys.views(scope), "weeks", "sales"],
    [...reportKeys.views(scope), "products", "sales"],
  ] as const;
}
