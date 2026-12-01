import { useSyncExternalStore } from 'react';

/**
 * Lets a component render one thing or the other rather than rendering both
 * and hiding one with CSS. Hiding with `hidden lg:block` leaves the markup in
 * the DOM, which for the sidebar meant two mounted copies on a phone, each
 * with its own dialog and its own duplicated form field ids.
 *
 * useSyncExternalStore rather than useState plus an effect, so the first
 * render already has the right answer instead of flashing the wrong layout.
 */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    () => window.matchMedia(query).matches,
    // Server snapshot. Nothing renders on a server here, but React requires it.
    () => false,
  );
}

export const DESKTOP_QUERY = '(min-width: 1024px)';
