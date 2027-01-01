import { AutoMateError } from '@automate/core';
import { ds } from '../../design-system/tokens';

/** Something about apps could not be read, with its reference and a way to try again. */
export function LoadProblem({ what, error, onRetry }: { readonly what: string; readonly error: Error; readonly onRetry: () => void }) {
  const reference = error instanceof AutoMateError ? error.correlationId : undefined;
  return <div role="alert" className={ds.noteDanger}>
    <p>{what} could not be loaded.{reference ? ` Reference: ${reference}.` : ''}</p>
    <button type="button" className={ds.btnPlainSmall} onClick={onRetry}>Try again</button>
  </div>;
}
