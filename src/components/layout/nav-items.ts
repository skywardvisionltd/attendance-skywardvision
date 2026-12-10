import {
  CalendarDays,
  Camera,
  ChartColumn,
  Building2,
  Contact,
  FaceSlightlySmiling,
  Globe2,
  LayoutDashboard,
  ScanLine,
  Settings,
  ShieldCheck,
  Users,
  type LucideIcon,
} from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  exact?: boolean;
  /** Rendered indented under the item above it — how a nested page shows in the rail. */
  child?: boolean;
};
export type NavSection = { label: string; items: NavItem[] };

/**
 * Only routes that actually exist are listed here — a nav entry is a promise that the
 * page works, so Phase 3 and Phase 4 screens stay out until they are built.
 */
export const navSections: NavSection[] = [
  {
    label: "Main",
    items: [
      { href: "/dashboard", label: "Overview", icon: LayoutDashboard, exact: true },
      { href: "/dashboard/employees", label: "Employees", icon: Users },
      { href: "/dashboard/attendance", label: "Attendance", icon: CalendarDays },
      { href: "/dashboard/scanner", label: "QR scanner", icon: ScanLine },
      // `exact` on the scanner itself: without it, the Faces page would light up both rows.
      { href: "/dashboard/face-scanner", label: "Face scanner", icon: Camera, exact: true },
      { href: "/dashboard/face-scanner/faces", label: "Faces", icon: FaceSlightlySmiling, child: true },
      { href: "/dashboard/reports", label: "Reports", icon: ChartColumn },
    ],
  },
  {
    label: "Management",
    items: [
      { href: "/dashboard/departments", label: "Departments", icon: Building2 },
      { href: "/dashboard/public-profiles", label: "Public profiles", icon: Globe2 },
      { href: "/dashboard/directory", label: "Public directory", icon: Contact },
      { href: "/dashboard/settings", label: "Company settings", icon: Settings, exact: true },
      { href: "/dashboard/settings/account", label: "Admin account", icon: ShieldCheck },
    ],
  },
];

export function isActive(pathname: string, item: NavItem) {
  if (item.exact) return pathname === item.href;
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

const allNavItems = navSections.flatMap((section) => section.items);

function tabItem(href: string): NavItem {
  const item = allNavItems.find((entry) => entry.href === href);
  if (!item) throw new Error(`Mobile tab points at a route missing from the sidebar: ${href}`);
  return item;
}

/**
 * The four real destinations of the phone tab bar. The scanner sits in the middle as the
 * raised action; the fifth slot is the "More" sheet, which lists every entry in `navSections`.
 */
export const mobileTabs = {
  employees: tabItem("/dashboard/employees"),
  reports: tabItem("/dashboard/reports"),
  scanner: tabItem("/dashboard/scanner"),
  face: tabItem("/dashboard/face-scanner"),
};

const mobileTabHrefs = new Set(Object.values(mobileTabs).map((item) => item.href));

/** True when the current page lives only in the More sheet, so that tab carries the active state. */
export function isMoreActive(pathname: string) {
  return allNavItems.some((item) => !mobileTabHrefs.has(item.href) && isActive(pathname, item));
}

/** Used for the header title so it always matches the section the admin is in. */
export function navLabelFor(pathname: string) {
  for (const section of navSections) {
    const match = section.items.find((item) => isActive(pathname, item));
    if (match) return match.label;
  }
  return "Skyward Vision";
}
