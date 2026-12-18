import {
  BookOpen,
  BrainCircuit,
  Cpu,
  Languages,
  LayoutDashboard,
  Library,
  type LucideIcon,
  NotebookPen,
  Repeat2,
  TrendingUp,
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Shown in the compact mobile bottom bar. */
  mobilePrimary?: boolean;
}

export const MAIN_NAV: readonly NavItem[] = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard, mobilePrimary: true },
  { href: "/library", label: "My Library", icon: Library, mobilePrimary: true },
  { href: "/reader", label: "Study Reader", icon: BookOpen },
  { href: "/review", label: "Review Center", icon: Repeat2, mobilePrimary: true },
  { href: "/notes", label: "My Notes", icon: NotebookPen, mobilePrimary: true },
  { href: "/knowledge", label: "Knowledge Workspace", icon: BrainCircuit },
  { href: "/progress", label: "Learning Progress", icon: TrendingUp },
];

export const AREA_NAV: readonly NavItem[] = [
  { href: "/learn/engineering", label: "Engineering", icon: Cpu },
  { href: "/learn/languages", label: "Languages", icon: Languages },
];

export function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
