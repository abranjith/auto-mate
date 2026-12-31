import { ds } from '../../design-system/tokens';
export function DisclosurePayloadView({ text, byteSize }: { text: string; byteSize: number }) {
  return <details><summary>Show exactly what will be sent ({byteSize.toLocaleString()} bytes)</summary><pre className={ds.exactText} role="region" aria-label="Exactly what will be sent" tabIndex={0}>{text}</pre></details>;
}
