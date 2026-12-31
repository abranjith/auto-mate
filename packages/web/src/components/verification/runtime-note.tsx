import { ds } from '../../design-system/tokens';

/**
 * What the code was checked against, and what a change would mean. A result
 * is bound to this runtime: if Python or a package changes, the code is
 * checked again before it can run.
 */
export function RuntimeNote({ description }: { description: string }) {
  return (
    <div className={ds.runtimeNote}>
      <p>Checked against {description}. If Python or an installed package changes, the code is checked again before it can run.</p>
    </div>
  );
}
