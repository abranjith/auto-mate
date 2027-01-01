import { useState } from 'react';
import { messageFor, useAgentConfig, useProviderCatalog, useUpdateAgentConfig } from '../../api/agent-queries';
import { ds } from '../../design-system/tokens';
import { ModelSelector } from '../settings/model-selector';
import { selectionNames } from '../shared/service-names';

/**
 * Choose another AI model without leaving the retry form. Nothing starts here:
 * the person still selects Try again, and approves what the new model is sent.
 *
 * @param props.sendsFiles Whether the task has files, which need a new approval.
 * @returns The button and its choices, or nothing when there is no other model.
 * @example <AnotherModel sendsFiles />
 */
export function AnotherModel({ sendsFiles }: { readonly sendsFiles: boolean }) {
  const [open, setOpen] = useState(false);
  const { data: config } = useAgentConfig();
  const { data: catalog } = useProviderCatalog();
  const update = useUpdateAgentConfig();
  const signedIn = catalog?.providers.filter(({ credentialAvailable }) => credentialAvailable) ?? [];
  if (!config || signedIn.reduce((sum, { models }) => sum + models.length, 0) < 2) return null;
  if (!open) return <>
    <div><button type="button" className={ds.btnPlain} onClick={() => { update.reset(); setOpen(true); }}>Try another AI model</button></div>
    {update.isSuccess ? <p role="status">Auto-Mate now uses {selectionNames(config, catalog)?.model ?? config.model}.{sendsFiles ? ' When you try again, you approve what is sent to it.' : ''}</p> : null}
  </>;
  return <div className={ds.stackTight} role="group" aria-label="Another AI model">
    <p className={ds.smallMuted}>This also changes the model for your next tasks.</p>
    <ModelSelector config={config} providers={signedIn} saving={update.isPending} onSave={(next) => update.mutate(next, { onSuccess: () => setOpen(false) })} {...(update.error ? { errorMessage: messageFor(update.error) } : {})} />
    <div><button type="button" className={ds.btnPlain} disabled={update.isPending} onClick={() => setOpen(false)}>Keep the current model</button></div>
  </div>;
}
