import { createDisplayDateTimeFormat } from "../../lib/display-date-time";
import { v7 as uuidv7 } from "uuid";
import { scopedBackend, type ClientScope, type AccountReadContext } from "../../lib/scoped-backend";
import type { ManagementStateView, ManagementStatePage } from "@ftksaas/api-contracts";
import type {
  AccessAccountRow,
  AccessInvitationRow,
  AccessSummary,
  AccountDate,
  AccountFilter,
  InvitationFilter,
} from "@/components/access-view";

export async function readInvitationDirectory(
  scope: ClientScope,
  status: InvitationFilter | "pending",
  cursor?: string,
  context?: AccountReadContext,
  { includePendingTeamRoles = false } = {},
) {
  const backend = await scopedBackend(scope, undefined, context);
  return backend.call("management_state_get_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: scope.orgId,
    center_id: scope.centerId,
    operation: "account_access_revoke_v1",
    selector: {
      operation: "account_access_revoke_v1",
      key: {
        directory: "center",
        status,
        ...(includePendingTeamRoles ? { include_pending_team_roles: true } : {}),
      },
    },
    page: { limit: 20, sort: "created_at_asc", ...(cursor ? { cursor } : {}) },
  });
}
export async function readAccountDirectory(
  scope: ClientScope,
  status: AccountFilter,
  query: string,
  cursor?: string,
  context?: AccountReadContext,
) {
  const backend = await scopedBackend(scope, undefined, context);
  return backend.call("management_state_get_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: scope.orgId,
    center_id: scope.centerId,
    operation: "account_link_remove_v1",
    selector: {
      operation: "account_link_remove_v1",
      key: {
        directory: "center",
        view: "people",
        status,
        ...(query.trim() ? { query: query.trim() } : {}),
      },
    },
    page: { limit: 20, sort: "created_at_asc", ...(cursor ? { cursor } : {}) },
  });
}
function currentVersion(
  item: ManagementStateView,
  type: "people" | "invitations" | "account_links",
  id: string,
) {
  const versions = item.versions.filter(
    (entry) => entry.entity.type === type && entry.entity.id === id,
  );
  if (
    !item.exists ||
    item.entity?.type !== type ||
    item.entity.id !== id ||
    versions.length !== 1 ||
    !versions[0]?.version
  )
    throw new Error("ACCESS_DIRECTORY_UNAVAILABLE");
}
function label(instant: string | null, timezone?: string) {
  if (!instant || !timezone) return null;
  return createDisplayDateTimeFormat("tr-TR", {
    timeZone: timezone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(instant));
}
function shortDate(instant: string | null, timezone?: string) {
  if (!instant || !timezone) return null;
  return createDisplayDateTimeFormat("tr-TR", {
    timeZone: timezone,
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(instant));
}
function fullDate(instant: string | null, timezone?: string) {
  if (!instant || !timezone) return null;
  return createDisplayDateTimeFormat("tr-TR", {
    timeZone: timezone,
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(instant));
}
function linkedDate(instant: string | undefined, timezone?: string): AccountDate {
  const date = fullDate(instant ?? null, timezone);
  const title = label(instant ?? null, timezone);
  return instant && date && title
    ? { state: "known", at: instant, date, title }
    : { state: "unavailable" };
}
// last_used_on is already a calendar day of the used center; never shift it.
function lastUsedDate(day: string | null | undefined): AccountDate {
  if (day === undefined) return { state: "unavailable" };
  const date = fullDate(day && `${day}T00:00:00Z`, "UTC");
  return day && date ? { state: "known", at: day, date } : { state: "none" };
}
function localDay(instant: string, dayFormat: Intl.DateTimeFormat) {
  const parts = dayFormat.formatToParts(new Date(instant));
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  const day = Number(parts.find((part) => part.type === "day")?.value);
  return Date.UTC(year, month - 1, day) / 86_400_000;
}
export function invitationDirectoryRows(
  page: ManagementStatePage,
  centerId: string,
  timezone?: string,
  displayTimeZone = timezone,
): AccessInvitationRow[] {
  const dayFormat = timezone
    ? new Intl.DateTimeFormat("en-CA", {
        timeZone: timezone,
        calendar: "iso8601",
        numberingSystem: "latn",
        year: "numeric",
        month: "numeric",
        day: "numeric",
      })
    : null;
  const asOfDay = dayFormat ? localDay(page.as_of, dayFormat) : null;
  return page.items.map((item) => {
    const detail = item.access_detail;
    const current = item.current;
    if (
      item.operation !== "account_access_revoke_v1" ||
      current?.operation !== "account_access_revoke_v1" ||
      detail?.kind !== "invitation" ||
      current.values.center_id !== centerId ||
      !current.values.person_id ||
      !current.values.invitation_id
    )
      throw new Error("ACCESS_DIRECTORY_UNAVAILABLE");
    const id = current.values.invitation_id;
    currentVersion(item, "invitations", id);
    const state = item.state;
    if (state !== "pending" && state !== "expired" && state !== "accepted" && state !== "revoked")
      throw new Error("ACCESS_DIRECTORY_UNAVAILABLE");
    const sentAt = detail.delivery.visibility === "available" ? detail.delivery.sent_at : null;
    const daysUntilExpiry =
      state === "pending" && asOfDay !== null && dayFormat
        ? localDay(detail.expires_at, dayFormat) - asOfDay
        : null;
    return {
      id,
      personId: current.values.person_id,
      personName: detail.display_name,
      email: null,
      state,
      sentLabel: label(sentAt, displayTimeZone),
      sentDate: shortDate(sentAt, displayTimeZone),
      sentAt,
      expiresLabel: label(detail.expires_at, displayTimeZone),
      expiresDate: shortDate(detail.expires_at, displayTimeZone),
      expiresAt: detail.expires_at,
      remainingDays: daysUntilExpiry !== null && daysUntilExpiry >= 0 ? daysUntilExpiry : null,
      canResend: detail.can_resend,
      canRevoke: current.values.actionable === true,
    };
  });
}
export function accountDirectoryRows(
  page: ManagementStatePage,
  timezone?: string,
): AccessAccountRow[] {
  return page.items.map((item) => {
    const detail = item.access_detail;
    const current = item.current;
    if (
      item.operation !== "account_link_remove_v1" ||
      current?.operation !== "account_link_remove_v1" ||
      detail?.kind !== "person_account" ||
      current.values.person_id !== detail.person_id
    )
      throw new Error("ACCESS_DIRECTORY_UNAVAILABLE");
    const linkId = current.values.link_id;
    if (detail.linked) {
      if (!linkId || item.state !== "active") throw new Error("ACCESS_DIRECTORY_UNAVAILABLE");
      currentVersion(item, "account_links", linkId);
    } else {
      if (linkId || current.values.actionable === true)
        throw new Error("ACCESS_DIRECTORY_UNAVAILABLE");
      currentVersion(item, "people", detail.person_id);
    }
    return {
      id: detail.person_id,
      personId: detail.person_id,
      ...(linkId ? { linkId } : {}),
      name: detail.display_name,
      email: null,
      inactive: false,
      binding: detail.linked ? "linked" : "unlinked",
      // created_at is the person date, never a link/usage date.
      linkedAt: linkedDate(detail.linked_at, timezone),
      lastUsed: lastUsedDate(detail.last_used_on),
      canRemove: detail.linked && current.values.actionable === true,
      canInvite: detail.can_send_invitation,
    };
  });
}
export function directorySummary(
  invitations?: ManagementStatePage,
  accounts?: ManagementStatePage,
): AccessSummary {
  const invitationSummary = invitations?.access_summary;
  const accountSummary = accounts?.access_summary;
  const count = (
    summary: ManagementStatePage["access_summary"],
    state: "pending" | "expired" | "linked" | "unlinked",
  ) => summary?.by_state.find((item) => item.state === state)?.count ?? 0;
  const format = new Intl.NumberFormat("tr-TR");
  const pending = count(invitationSummary, "pending");
  const expired = count(invitationSummary, "expired");
  const unlinked = count(accountSummary, "unlinked");
  return {
    linked: accountSummary ? format.format(count(accountSummary, "linked")) : null,
    unlinked: accountSummary ? format.format(unlinked) : null,
    totalMembers: accountSummary ? format.format(accountSummary.total) : null,
    pending: invitationSummary ? format.format(pending) : null,
    expired: invitationSummary ? format.format(expired) : null,
    invitationBadge: invitationSummary ? pending + expired : null,
    accountBadge: accountSummary ? unlinked : null,
  };
}
