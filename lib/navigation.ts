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

export const READER_HREF = "/reader";

export const MAIN_NAV: readonly NavItem[] = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard, mobilePrimary: true },
  { href: "/library", label: "My Library", icon: Library, mobilePrimary: true },
  { href: READER_HREF, label: "Study Reader", icon: BookOpen, mobilePrimary: true },
  { href: "/notes", label: "My Notes", icon: NotebookPen, mobilePrimary: true },
  { href: "/knowledge", label: "Knowledge Workspace", icon: BrainCircuit },
];

export const AREA_NAV: readonly NavItem[] = [
  { href: "/learn/engineering", label: "Engineering", icon: Cpu },
  { href: "/learn/languages", label: "Languages", icon: Languages },
];

/** Shown in the collapsible "Study Tools" section. */
export const TOOLS_NAV: readonly NavItem[] = [
  { href: "/review", label: "Review Center", icon: Repeat2 },
  { href: "/progress", label: "Learning Progress", icon: TrendingUp },
];

export function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Study Reader goes back to the book open in this tab; every other item has a fixed address. */
export function navTarget(href: string, openBook: string | null): string {
  return href === READER_HREF && openBook ? `${READER_HREF}/${openBook}` : href;
}
