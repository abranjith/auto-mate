// Stands in for `@tanstack/react-router` where a component only needs its links:
// `vi.mock('@tanstack/react-router', () => import('../../support/link-double'))`.
// Not a test file: it registers no `describe` blocks.
import type { ReactNode } from 'react';

interface LinkDoubleProps { readonly to: string; readonly params?: Record<string, string>; readonly state?: unknown; readonly className?: string; readonly children: ReactNode; readonly 'aria-label'?: string }

/** A plain anchor to the filled-in path. The history state it would carry is readable in `data-state`. */
export function Link({ to, params = {}, state, children, ...rest }: LinkDoubleProps) {
  const href = to.replace(/\$(\w+)/g, (_match, name: string) => params[name] ?? '');
  return <a href={href} data-state={state === undefined ? undefined : JSON.stringify(state)} {...rest}>{children}</a>;
}
