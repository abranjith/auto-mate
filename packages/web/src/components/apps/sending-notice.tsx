import { describeAppSending } from '@automate/core';
import { useAgentConfig, useProviderCatalog } from '../../api/agent-queries';
import { ds } from '../../design-system/tokens';
import { selectionNames } from '../shared/service-names';

/** Says that the app's file goes to the AI, and to whom, wherever a button sends it (UX-063). */
export function SendingNotice({ id }: { readonly id?: string }) {
  const { data: config } = useAgentConfig();
  const { data: catalog } = useProviderCatalog();
  return <p id={id} className={ds.small}>{describeAppSending(selectionNames(config, catalog)?.service ?? 'the AI service chosen in Settings')}</p>;
}
