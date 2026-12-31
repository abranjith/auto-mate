import { ds } from '../../design-system/tokens';
import { looksLikeFormula } from '../ingestion/sample-rows-table';

/** Model- or script-written text, shown literally; formula-like text is marked, never interpreted. */
export function UntrustedText({ value }: { value: string }) {
  return looksLikeFormula(value) ? <span className={ds.formulaLike} title="Shown as text. It is not run as a formula.">{value}</span> : <>{value}</>;
}
