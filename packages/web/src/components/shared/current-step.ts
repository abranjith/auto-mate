import { useCallback, useEffect, useRef } from 'react';

/** The heading of the panel that holds the current step. A page has one such panel. */
export const CURRENT_STEP_ID = 'current-step';

/**
 * Move focus to the new panel's heading when the person's own action changed it.
 * A change that happens by itself leaves focus alone.
 *
 * @param step What identifies the current panel, such as the run's status.
 * @returns Call it with `true` as the action starts, and `false` if it fails.
 * @example const acted = useFocusAfterAction(execution.status);
 */
export function useFocusAfterAction(step: string | undefined): (acted: boolean) => void {
  const acted = useRef(false);
  useEffect(() => {
    if (!acted.current) return;
    const heading = document.getElementById(CURRENT_STEP_ID);
    if (heading) { acted.current = false; heading.focus(); }
  }, [step]);
  return useCallback((value: boolean) => { acted.current = value; }, []);
}

/** Open a section and every fold around it, then go to it. A link into a closed fold would otherwise lead nowhere. */
export function revealSection(id: string): void {
  const target = document.getElementById(id);
  if (!target) return;
  for (let node: HTMLElement | null = target; node; node = node.parentElement) if (node instanceof HTMLDetailsElement) node.open = true;
  target.scrollIntoView?.();
  target.focus({ preventScroll: true });
}
