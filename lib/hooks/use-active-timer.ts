"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

/**
 * Time spent on one card, not counting while the page is hidden. Starts again
 * whenever `turn` changes. `seconds` is for display, read() is exact.
 */
export function useActiveTimer(turn: number, running: boolean) {
  const total = useRef(0);
  const since = useRef<number | null>(null);
  const [seconds, setSeconds] = useState(0);

  const read = useCallback(() => total.current + (since.current === null ? 0 : performance.now() - since.current), []);

  useEffect(() => {
    if (!running) return;
    total.current = 0;
    since.current = document.visibilityState === "visible" ? performance.now() : null;
    const tick = () => setSeconds(Math.floor(read() / 1000));
    const first = setTimeout(tick, 0);
    const interval = setInterval(tick, 1000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") since.current ??= performance.now();
      else {
        total.current = read();
        since.current = null;
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearTimeout(first);
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [turn, running, read]);

  return useMemo(() => ({ seconds, read }), [seconds, read]);
}
