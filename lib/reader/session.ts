"use client";

import { useSyncExternalStore } from "react";

/**
 * The book open in the reader in this tab. It is kept in sessionStorage, so
 * it survives a refresh and moving around the app, ends with the tab or with
 * Exit, and can't be changed by another tab or device. What was read last on
 * any device is a separate, stored fact: see recentReading().
 */
const KEY = "mlh:reader-session"; // "<document id>" or "<document id>?page=7"
const listeners = new Set<() => void>();

function read(): string | null {
  try {
    return window.sessionStorage.getItem(KEY);
  } catch {
    return null; // storage blocked
  }
}

function write(target: string | null) {
  try {
    if (target) window.sessionStorage.setItem(KEY, target);
    else window.sessionStorage.removeItem(KEY);
  } catch {
    /* storage blocked: Study Reader then always opens on Continue Reading */
  }
  listeners.forEach((l) => l());
}

const isOpen = (target: string | null, documentId: string) => target?.split("?")[0] === documentId;

/** `query` is the part of the address that picked a page, as in a link from a note or search. */
export function startReaderSession(documentId: string, query = "") {
  const target = query ? `${documentId}?${query}` : documentId;
  if (read() !== target) write(target);
}

/** The book now has a newer saved position, so returning to it should use that and not the linked page. */
export function dropLinkedPage(documentId: string) {
  const target = read();
  if (isOpen(target, documentId) && target !== documentId) write(documentId);
}

/** Ends the session of this book only, never that of a book opened since. */
export function endReaderSession(documentId: string) {
  if (isOpen(read(), documentId)) write(null);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Where the book open in this tab is, below /reader/, or null. */
export function useReaderSession(): string | null {
  return useSyncExternalStore(subscribe, read, () => null);
}

export function useOpenDocumentId(): string | null {
  return useReaderSession()?.split("?")[0] ?? null;
}
