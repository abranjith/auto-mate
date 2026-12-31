import { useCallback, useSyncExternalStore } from 'react';

/**
 * Follow a CSS media query.
 *
 * @param query The media query.
 * @param fallback The answer where the browser cannot say.
 * @returns Whether the query matches now.
 * @example const wide = useMediaQuery('(min-width: 768px)', true);
 */
export function useMediaQuery(query: string, fallback: boolean): boolean {
  const subscribe = useCallback((changed: () => void) => {
    const list = window.matchMedia?.(query);
    list?.addEventListener('change', changed);
    return () => list?.removeEventListener('change', changed);
  }, [query]);
  return useSyncExternalStore(subscribe, () => window.matchMedia?.(query).matches ?? fallback);
}
