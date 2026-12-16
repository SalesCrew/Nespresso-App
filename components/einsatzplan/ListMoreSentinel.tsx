"use client";

import { useEffect, useRef, type RefObject } from "react";

// End of a long list that is rendered in parts: shows the next part as soon as
// the user scrolls within ~1600px of the end (or clicks). A new observer per
// step reports the current position right away, so the list keeps filling
// while the end is still in reach.
export default function ListMoreSentinel({
  shown,
  total,
  onMore,
  rootRef,
}: {
  shown: number;
  total: number;
  onMore: (shown: number) => void;
  rootRef: RefObject<HTMLElement | null>;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const onMoreRef = useRef(onMore);
  onMoreRef.current = onMore;

  useEffect(() => {
    const element = ref.current;
    if (!element || shown >= total || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onMoreRef.current(shown);
      },
      { root: rootRef.current ?? null, rootMargin: "0px 0px 1600px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [shown, total, rootRef]);

  if (shown >= total) return null;
  return (
    <div ref={ref} className="py-3 text-center" data-list-more="">
      <button
        type="button"
        onClick={() => onMoreRef.current(shown)}
        className="text-xs text-gray-500 hover:text-gray-700 transition-colors"
      >
        {shown.toLocaleString("de-AT")} von {total.toLocaleString("de-AT")} Einsätzen angezeigt · weitere anzeigen
      </button>
    </div>
  );
}
