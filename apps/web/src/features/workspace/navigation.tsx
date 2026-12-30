import type common from "../../i18n/common.ts";
import type { ReactNode } from "react";
import type { Permission } from "@ftksaas/api-contracts";
import type { workspaceRoles } from "./workspace";
import {
  LayoutDashboardIcon,
  CalendarDaysIcon,
  SparklesIcon,
  UsersIcon,
  TargetIcon,
  ZapIcon,
  InboxIcon,
  ClockIcon,
  PackageIcon,
  CreditCardIcon,
  WalletIcon,
  ChartNoAxesCombinedIcon,
  DoorOpenIcon,
  Building2Icon,
  UserCogIcon,
  ReceiptIcon,
  Settings2Icon,
  GraduationCapIcon,
  LayoutGridIcon,
  FileTextIcon,
  ShieldIcon,
  UserIcon,
} from "lucide-react";
export type NavigationView = "management" | "instructor" | "account";
export type NavigationKey = keyof typeof common.workspace.links;
export interface NavigationItem {
  key: NavigationKey;
  url?: string;
  icon: ReactNode;
}
export interface NavigationGroup {
  key: keyof typeof common.workspace.groups;
  items: NavigationItem[];
}

// A section opens with any of these; the server still authorizes every read in it.
const sectionPermissions: Partial<Record<NavigationKey, Permission[]>> = {
  schedule: ["schedule.read"],
  events: ["schedule.read"],
  people: ["person.read"],
  leads: ["crm.read"],
  automation: ["crm.manage"],
  requests: ["request.write", "request.resolve"],
  products: ["product.read"],
  finance: ["finance.read"],
  earnings: ["earnings.read"],
  reports: ["report.read"],
  instructors: ["center.manage"],
  rooms: ["center.manage"],
  businessCenters: ["center.manage"],
  documents: ["document.manage"],
  sharedDocuments: ["document.manage"],
  audit: ["center.manage"],
  team: ["center.manage"],
};

export function workspacePersonalHref(path: string, orgId?: string, centerId?: string) {
  return orgId && centerId
    ? `${path}?${new URLSearchParams({ org: orgId, center: centerId })}`
    : path;
}

export function workspaceNavigation(
  view: NavigationView,
  orgId?: string,
  centerId?: string,
  starter = false,
  business = false,
  allowed: (permission: Permission) => boolean = () => true,
  roles: ReturnType<typeof workspaceRoles> = [],
): NavigationGroup[] {
  const base =
    orgId && centerId
      ? `/o/${encodeURIComponent(orgId)}/c/${encodeURIComponent(centerId)}`
      : undefined;
  const scoped = (path: string) => (base ? `${base}/${path}` : undefined);
  const personal = (path: string) => workspacePersonalHref(path, orgId, centerId);
  if (view === "instructor")
    return [
      {
        key: "work",
        items: [
          { key: "today", url: personal("/instructor/today"), icon: <LayoutDashboardIcon /> },
          { key: "mySchedule", url: personal("/instructor/schedule"), icon: <CalendarDaysIcon /> },
          { key: "myEarnings", url: personal("/instructor/earnings"), icon: <WalletIcon /> },
        ],
      },
    ];
  if (view === "account")
    return [
      {
        key: "general",
        items: [{ key: "account", url: personal("/account"), icon: <UserIcon /> }],
      },
    ];
  const groups: NavigationGroup[] = [
    {
      key: "general",
      items: [
        { key: "overview", url: scoped("overview"), icon: <LayoutDashboardIcon /> },
        { key: "schedule", url: scoped("schedule"), icon: <CalendarDaysIcon /> },
        { key: "events", url: scoped("events"), icon: <SparklesIcon /> },
        { key: "people", url: scoped("people"), icon: <UsersIcon /> },
        { key: "leads", url: scoped("leads"), icon: <TargetIcon /> },
        { key: "automation", url: scoped("automation"), icon: <ZapIcon /> },
        { key: "inbox", url: personal("/inbox"), icon: <InboxIcon /> },
        { key: "requests", url: scoped("requests"), icon: <ClockIcon /> },
      ],
    },
    {
      key: "sales",
      items: [
        { key: "products", url: scoped("products"), icon: <PackageIcon /> },
        { key: "finance", url: scoped("finance"), icon: <CreditCardIcon /> },
        { key: "earnings", url: scoped("earnings"), icon: <WalletIcon /> },
        { key: "reports", url: scoped("reports"), icon: <ChartNoAxesCombinedIcon /> },
      ],
    },
    {
      key: "studio",
      items: [
        { key: "instructors", url: scoped("instructors"), icon: <GraduationCapIcon /> },
        { key: "rooms", url: scoped("rooms"), icon: <DoorOpenIcon /> },
        { key: "team", url: scoped("team"), icon: <UserCogIcon /> },
        { key: "documents", url: scoped("documents"), icon: <FileTextIcon /> },
        { key: "audit", url: scoped("audit"), icon: <ShieldIcon /> },
        ...(roles.includes("center_manager")
          ? [
              {
                key: "centerSettings" as const,
                url: scoped("center-settings"),
                icon: <Settings2Icon />,
              },
            ]
          : []),
      ],
    },
    {
      key: "organization",
      items: [
        ...(roles.includes("owner") || roles.includes("org_manager")
          ? [
              {
                key: "organization" as const,
                url: scoped("organization"),
                icon: <Building2Icon />,
              },
              {
                key: "sharedDocuments" as const,
                url: scoped("shared-documents"),
                icon: <FileTextIcon />,
              },
            ]
          : []),
        ...(roles.includes("owner")
          ? [{ key: "plan" as const, url: scoped("plan"), icon: <ReceiptIcon /> }]
          : []),
        ...(business
          ? [{ key: "businessCenters" as const, url: scoped("centers"), icon: <LayoutGridIcon /> }]
          : []),
      ],
    },
  ];
  const hidden = starter ? ["events", "earnings", "automation"] : [];
  return groups
    .map((group) => ({
      ...group,
      items: group.items.filter(
        ({ key }) => !hidden.includes(key) && (sectionPermissions[key]?.some(allowed) ?? true),
      ),
    }))
    .filter((group) => group.items.length > 0);
}
