"use client";

import { ChevronDown, GraduationCap, Menu, MoreHorizontal, Search, Wrench, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, Suspense, useCallback, useEffect, useId, useState } from "react";
import { AccountMenu } from "@/components/auth/account-menu";
import { markResuming, ReaderOriginTracker } from "@/components/reader/reader-origin";
import { useLocalValue } from "@/lib/hooks/use-local-value";
import { AREA_NAV, isActive, MAIN_NAV, type NavItem, navTarget, TOOLS_NAV } from "@/lib/navigation";
import { useReaderSession } from "@/lib/reader/session";
import { OpenNavigationContext } from "./open-navigation";

/** Search box entry in the sidebar; Ctrl/Cmd+K opens search from anywhere. */
function SearchEntry() {
  const router = useRouter();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        router.push("/search");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);
  return (
    <Link
      href="/search"
      className="flex h-9 items-center gap-2 rounded-[var(--radius-control)] border border-line bg-canvas px-3 text-sm text-muted hover:border-blue/40 hover:text-ink"
    >
      <Search className="size-4" aria-hidden />
      <span className="flex-1">Search</span>
      <kbd className="rounded border border-line bg-surface px-1.5 text-[10px] font-medium">Ctrl K</kbd>
    </Link>
  );
}

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2.5 px-2">
      <span className="flex size-8 items-center justify-center rounded-lg bg-navy text-white">
        <GraduationCap className="size-4.5" aria-hidden />
      </span>
      <span className="leading-tight">
        <span className="block text-sm font-semibold tracking-wide text-navy">MY LEARNING HUB</span>
        <span className="block text-[11px] text-muted">Your Knowledge. Anywhere. Anytime.</span>
      </span>
    </Link>
  );
}

function NavLink({ item, pathname, onNavigate }: { item: NavItem; pathname: string; onNavigate?: () => void }) {
  const active = isActive(pathname, item.href);
  const href = navTarget(item.href, useReaderSession());
  const Icon = item.icon;
  return (
    <Link
      href={href}
      onClick={onNavigate}
      onNavigate={href === item.href ? undefined : markResuming}
      aria-current={active ? "page" : undefined}
      className={`flex items-center gap-3 rounded-[var(--radius-control)] px-3 py-2 text-sm transition-colors ${
        active ? "bg-blue-soft font-medium text-navy" : "text-muted hover:bg-canvas hover:text-ink"
      }`}
    >
      <Icon className={`size-4.5 shrink-0 ${active ? "text-blue" : ""}`} aria-hidden />
      {item.label}
    </Link>
  );
}

/**
 * The current path is only known at request time, so components that read it
 * sit inside <Suspense>. The fallback renders the same links without an
 * active highlight, which keeps the static shell instant.
 */
function NavContent({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <Suspense fallback={<NavList pathname="" onNavigate={onNavigate} />}>
      <CurrentNavList onNavigate={onNavigate} />
    </Suspense>
  );
}

function CurrentNavList({ onNavigate }: { onNavigate?: () => void }) {
  return <NavList pathname={usePathname()} onNavigate={onNavigate} />;
}

function NavList({ pathname, onNavigate }: { pathname: string; onNavigate?: () => void }) {
  return (
    <nav aria-label="Main" className="flex flex-col gap-6">
      <ul className="flex flex-col gap-0.5">
        {MAIN_NAV.map((item) => (
          <li key={item.href}>
            <NavLink item={item} pathname={pathname} onNavigate={onNavigate} />
          </li>
        ))}
      </ul>
      <div>
        <p className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
          Learning areas
        </p>
        <ul className="flex flex-col gap-0.5">
          {AREA_NAV.map((item) => (
            <li key={item.href}>
              <NavLink item={item} pathname={pathname} onNavigate={onNavigate} />
            </li>
          ))}
        </ul>
      </div>
      <StudyTools pathname={pathname} onNavigate={onNavigate} />
    </nav>
  );
}

/** Secondary pages, one line high until opened. The choice is remembered on this device. */
function StudyTools({ pathname, onNavigate }: { pathname: string; onNavigate?: () => void }) {
  const [saved, setSaved] = useLocalValue("mlh:study-tools-open");
  const listId = useId();
  const open = saved === "1";
  const current = TOOLS_NAV.find((i) => isActive(pathname, i.href));
  const highlight = current && !open;
  return (
    <div className="border-t border-line pt-3">
      <button
        type="button"
        onClick={() => setSaved(open ? null : "1")}
        aria-expanded={open}
        aria-controls={listId}
        className={`flex w-full items-center gap-3 rounded-[var(--radius-control)] px-3 py-2 text-left text-sm transition-colors ${
          highlight ? "bg-blue-soft font-medium text-navy" : "text-muted hover:bg-canvas hover:text-ink"
        }`}
      >
        <Wrench className={`size-4.5 shrink-0 ${highlight ? "text-blue" : ""}`} aria-hidden />
        <span className="min-w-0 flex-1">
          Study Tools
          {highlight && <span className="block truncate text-xs font-normal text-muted">{current.label}</span>}
        </span>
        <ChevronDown className={`size-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      <ul id={listId} hidden={!open} className="mt-0.5 pl-3">
        {TOOLS_NAV.map((item) => (
          <li key={item.href}>
            <NavLink item={item} pathname={pathname} onNavigate={onNavigate} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function CurrentBottomNav({ onMore }: { onMore: () => void }) {
  return <BottomNav pathname={usePathname()} onMore={onMore} />;
}

function BottomNav({ pathname, onMore }: { pathname: string; onMore: () => void }) {
  const mobileItems = MAIN_NAV.filter((i) => i.mobilePrimary);
  const openBook = useReaderSession();
  return (
        <ul className="grid grid-cols-5">
          {mobileItems.map((item) => {
            const active = isActive(pathname, item.href);
            const href = navTarget(item.href, openBook);
            const Icon = item.icon;
            return (
              <li key={item.href}>
                <Link
                  href={href}
                  onNavigate={href === item.href ? undefined : markResuming}
                  aria-current={active ? "page" : undefined}
                  className={`flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] ${
                    active ? "font-medium text-blue" : "text-muted"
                  }`}
                >
                  <Icon className="size-5" aria-hidden />
                  {item.label.replace(/^(My|Study) /, "")}
                </Link>
              </li>
            );
          })}
          <li>
            <button
              type="button"
              onClick={onMore}
              className="flex h-14 w-full flex-col items-center justify-center gap-0.5 text-[11px] text-muted"
            >
              <MoreHorizontal className="size-5" aria-hidden />
              More
            </button>
          </li>
        </ul>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Close the drawer with Escape and lock background scroll while open.
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrawerOpen(false);
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [drawerOpen]);

  const closeDrawer = () => setDrawerOpen(false);
  const openDrawer = useCallback(() => setDrawerOpen(true), []);

  return (
    <div className="min-h-dvh">
      <Suspense fallback={null}>
        <ReaderOriginTracker />
      </Suspense>
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-line bg-surface lg:flex">
        <div className="flex h-16 items-center border-b border-line px-3">
          <Brand />
        </div>
        <div className="px-3 pt-3">
          <SearchEntry />
        </div>
        <div className="flex-1 overflow-y-auto p-3">
          <NavContent />
        </div>
        <div className="border-t border-line p-3">
          <AccountMenu />
        </div>
      </aside>

      {/* Tablet and mobile top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-surface/95 px-3 backdrop-blur lg:hidden">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="flex size-10 items-center justify-center rounded-[var(--radius-control)] text-ink hover:bg-canvas"
          aria-label="Open navigation"
          aria-expanded={drawerOpen}
          aria-controls="mobile-drawer"
        >
          <Menu className="size-5" aria-hidden />
        </button>
        <Brand />
        <Link href="/search" aria-label="Search" className="ml-auto flex size-10 items-center justify-center rounded-[var(--radius-control)] text-ink hover:bg-canvas">
          <Search className="size-5" aria-hidden />
        </Link>
      </header>

      {/* Navigation drawer: tablet and mobile, and over the full-screen reader on any size */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Navigation">
          <button
            type="button"
            className="absolute inset-0 bg-ink/30"
            aria-label="Close navigation"
            onClick={closeDrawer}
          />
          <div
            id="mobile-drawer"
            className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-surface shadow-[var(--shadow-pop)]"
          >
            <div className="flex h-14 items-center justify-between border-b border-line px-3">
              <Brand />
              <button
                type="button"
                onClick={closeDrawer}
                className="flex size-10 items-center justify-center rounded-[var(--radius-control)] hover:bg-canvas"
                aria-label="Close navigation"
              >
                <X className="size-5" aria-hidden />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3">
              <NavContent onNavigate={closeDrawer} />
            </div>
            <div className="border-t border-line p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <AccountMenu />
            </div>
          </div>
        </div>
      )}

      <main className="pb-24 lg:pb-10 lg:pl-64">
        <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <OpenNavigationContext value={openDrawer}>{children}</OpenNavigationContext>
        </div>
      </main>

      {/* Mobile bottom navigation */}
      <nav
        aria-label="Quick"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] sm:hidden"
      >
        <Suspense fallback={<BottomNav pathname="" onMore={() => setDrawerOpen(true)} />}>
          <CurrentBottomNav onMore={() => setDrawerOpen(true)} />
        </Suspense>
      </nav>
    </div>
  );
}
