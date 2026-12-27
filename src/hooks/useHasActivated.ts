import { useState } from 'react';

/**
 * Latches to `true` once `active` becomes truthy so lazy-loaded popovers/modals/sidebars
 * are not fetched on cold start, while remaining mounted afterwards to preserve
 * internal `AnimatePresence` exit animations.
 */
export function useHasActivated(active: boolean): boolean {
  const [activated, setActivated] = useState(active);
  if (active && !activated) {
    setActivated(true);
  }
  return active || activated;
}
