// src/lib/view/useDraftSettle.ts
//
// The moment an open translation segment closes (the adapter's `final`), for the conversation list and the
// subtitle bands: whether its text changed on closing and, if it did, how much of its start stayed. Both
// surfaces morph only the changed suffix and glow once, then go back to their ordinary rendering.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { commonWordPrefix } from './textTransition';

export interface DraftSettle {
  /** Characters of the closed text that the open text already showed (0 when unchanged). */
  prefix: number;
  /** The text changed on closing: only then is there a suffix to morph. */
  changed: boolean;
}

/** How long a settle lasts: past the suffix morph (220 ms) and the glow (900 ms) both surfaces run. */
export const DRAFT_SETTLE_MS = 1400;

/**
 * The settle of a translation that was open and has just closed, or null. Set in a layout effect, so the frame
 * that shows the closed text already carries it, and cleared after `DRAFT_SETTLE_MS`, so karaoke, readings and
 * the tentative tail render as they always do afterwards. `active` is false for a source row, which never settles.
 */
export function useDraftSettle(active: boolean, open: boolean, text: string): DraftSettle | null {
  const [settle, setSettle] = useState<DraftSettle | null>(null);
  const before = useRef({ open, text });

  useLayoutEffect(() => {
    const prev = before.current;
    before.current = { open, text };
    if (!active) return;
    if (open) {
      setSettle(null);
      return;
    }
    if (!prev.open) {
      // A later update of the final text stops only the suffix morph; the settle (and its glow) runs on.
      if (prev.text !== text) setSettle((s) => (s && s.changed ? { ...s, changed: false } : s));
      return;
    }
    const changed = prev.text !== text;
    setSettle({ prefix: changed ? commonWordPrefix(prev.text, text) : 0, changed });
  }, [active, open, text]);

  useEffect(() => {
    if (!settle) return;
    const timer = setTimeout(() => setSettle(null), DRAFT_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [settle]);

  return settle;
}

const DRAFT_HEIGHT_HOLD_MS = 360;
const DRAFT_HEIGHT_RELEASE_MS = 220;

// Online meeting rows, Focus lines and face-to-face translations use the same draft height
// and cancellation rules. Only translating rows need a measured height or a settle.
export function useDraftPresentation<T extends HTMLElement>(
  isTranslation: boolean, isDraft: boolean, text: string, isPlayingRow: boolean,
) {
  // Open → closed motion: when an open translation closes, only the changed suffix morphs in, and a draft
  // that wrapped to more lines holds its height briefly instead of jumping up.
  const settled = useDraftSettle(isTranslation, isDraft, text);
  const textElRef = useRef<T>(null);
  const draftFloorRef = useRef(0);

  // The height the open translation has just before it closes, never the largest it reached: a draft that
  // grew tall and then got shorter (the window widened) must not leave a gap when it settles. Text changes
  // re-measure on render; layout-only changes (window resize) come through the ResizeObserver.
  useLayoutEffect(() => {
    if (isTranslation && isDraft && textElRef.current) draftFloorRef.current = textElRef.current.offsetHeight;
  }, [isDraft, isTranslation, text]);

  useLayoutEffect(() => {
    const el = textElRef.current;
    if (!el || !isTranslation || !isDraft || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      draftFloorRef.current = el.offsetHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [isDraft, isTranslation]);

  // Anti-shrink height floor: if a multi-line draft tightens into fewer lines on finalize, hold its height
  // briefly while the reader's eye finishes settling, then release smoothly. Depends only on the open/closed
  // state, so a later text update during the hold does not end it early; under reduced motion there is no hold.
  useLayoutEffect(() => {
    const el = textElRef.current;
    if (!el || !isTranslation || isDraft) return;
    const floor = draftFloorRef.current;
    draftFloorRef.current = 0;
    const reducedMotion = typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion || floor <= 0 || el.offsetHeight >= floor) return;

    el.style.minHeight = `${floor}px`;
    let releaseTimer: ReturnType<typeof setTimeout> | undefined;
    const holdTimer = setTimeout(() => {
      el.style.minHeight = '0px';
      releaseTimer = setTimeout(() => { el.style.minHeight = ''; }, DRAFT_HEIGHT_RELEASE_MS);
    }, DRAFT_HEIGHT_HOLD_MS);
    return () => {
      clearTimeout(holdTimer);
      if (releaseTimer !== undefined) clearTimeout(releaseTimer);
      el.style.minHeight = '';
    };
  }, [isDraft, isTranslation]);

  // Playback starting during the settle ends its glow and morph for good: once the playing tint
  // and karaoke leave, neither may start again from its first frame and then vanish when it ends.
  const [playedDuringSettle, setPlayedDuringSettle] = useState(false);
  if (!settled && playedDuringSettle) setPlayedDuringSettle(false);
  else if (settled && isPlayingRow && !playedDuringSettle) setPlayedDuringSettle(true);

  return { textElRef, settled: playedDuringSettle ? null : settled };
}
