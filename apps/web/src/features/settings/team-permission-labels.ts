import { useTranslation } from "react-i18next";
import type { TeamPermission } from "./settings-team";

export function useTeamPermissionLabels() {
  const { t } = useTranslation();
  const labels = t(($) => $.settings.teamNative.permissions, { returnObjects: true });
  return {
    "person.read": labels.person.read,
    "person.manage": labels.person.manage,
    "person.activate": labels.person.activate,
    "invite.student": labels.invite.student,
    "reservation.write": labels.reservation.write,
    "attendance.draft": labels.attendance.draft,
    "sale.write": labels.sale.write,
    "finance.collect": labels.finance.collect,
    "sale.discount": labels.sale.discount,
    "schedule.read": labels.schedule.read,
    "schedule.manage": labels.schedule.manage,
    "event.manage": labels.event.manage,
    "product.read": labels.product.read,
    "crm.read": labels.crm.read,
    "request.write": labels.request.write,
    "request.resolve": labels.request.resolve,
    "crm.daily": labels.crm.daily,
  } satisfies Record<TeamPermission, string>;
}
