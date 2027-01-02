import { useRef, useState, type ReactNode } from 'react';
import { Link, createFileRoute } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import type { AgentConfigResponse, AgentConfigUpdate, ProviderCatalogEntryResponse } from '@automate/core';
import { messageFor, useAgentConfig, useProviderCatalog, useTestConnection, useUpdateAgentConfig } from '../api/agent-queries';
import { useHealth } from '../api/health-query';
import { refreshConnection, useReadiness } from '../api/connection-queries';
import { AllowedLibraries } from '../components/settings/allowed-libraries';
import { ConnectionState, ConnectionTestResult } from '../components/settings/connection-test';
import { ModelSelector } from '../components/settings/model-selector';
import { SignInSource } from '../components/settings/sign-in-source';
import { SignInForm } from '../components/setup/sign-in-form';
import { ThemeChoice } from '../components/theme-choice';
import { TechnicalDetails } from '../components/shared/technical-details';
import { selectionNames } from '../components/shared/service-names';
import { ds } from '../design-system/tokens';
import { UnrestrictedRunNotice } from '../components/safeguards/unrestricted-run-notice';
import { RuntimePanel } from '../components/runtime/runtime-panel';

type OpenPanel = 'none' | 'model' | 'sign-in';

/** The one box on the page: what the person is changing now. */
function ChangePanel({ open, config, providers, saving, errorMessage, onSave, onOpen }: { readonly open: Exclude<OpenPanel, 'none'>; readonly config: AgentConfigResponse; readonly providers: readonly ProviderCatalogEntryResponse[]; readonly saving: boolean; readonly errorMessage?: string; readonly onSave: (update: AgentConfigUpdate) => void; readonly onOpen: (panel: OpenPanel) => void }) {
  const client = useQueryClient();
  const signedIn = providers.filter(({ credentialAvailable }) => credentialAvailable);
  const choosing = open === 'model' && config !== null && signedIn.length > 0;
  return <section className={ds.panel} aria-label="Change the AI service">
    {choosing
      ? <><h3 className={ds.panelTitle}>Change service or model</h3><ModelSelector config={config} providers={signedIn} saving={saving} onSave={onSave} {...(errorMessage === undefined ? {} : { errorMessage })} /></>
      : <SignInForm providers={providers} initialProvider={config?.provider ?? null} onDone={() => { void refreshConnection(client); onOpen('none'); }} />}
    <div className={ds.row}>
      {choosing ? <button type="button" className={ds.linkButton} onClick={() => onOpen('sign-in')}>Sign in to another AI service</button> : null}
      <button type="button" className={ds.linkButton} onClick={() => onOpen('none')}>Close</button>
    </div>
  </section>;
}

/** The exact names behind the words on this page. Never a key. */
function technicalText(config: AgentConfigResponse, providers: readonly ProviderCatalogEntryResponse[], schemaVersion: string | undefined): string {
  const connection = config === null ? [] : [`Service: ${config.provider}`, `Model: ${config.model}`, `Sign-in: ${config.auth.mode}`];
  const variables = providers.flatMap(({ label, credentialSource, credentialLabel }) => (credentialSource === 'environment' && credentialLabel ? [`${label}: ${credentialLabel}`] : []));
  return [...connection, ...(config && variables.length > 0 ? ['Set up on this computer:', ...variables] : []), `Database version: ${schemaVersion ?? 'not known'}`].join('\n');
}

/** The connection: its state, a test, and what can be changed about it. */
function AiService({ config, providers, listFailed }: { readonly config: AgentConfigResponse; readonly providers: readonly ProviderCatalogEntryResponse[]; readonly listFailed: ReactNode }) {
  const readiness = useReadiness();
  const save = useUpdateAgentConfig();
  const test = useTestConnection();
  const testing = useRef(false);
  const [open, setOpen] = useState<OpenPanel>('none');
  const names = selectionNames(config, { providers: [...providers] });
  if (!test.isPending) testing.current = false;
  const errorMessage = save.isError ? messageFor(save.error) : undefined;
  const show = (panel: OpenPanel): void => { save.reset(); setOpen(panel); };
  const update = (value: AgentConfigUpdate): void => save.mutate(value, { onSuccess: () => { test.reset(); setOpen('none'); } });
  return <section className={ds.section} aria-labelledby="ai-service">
    <h2 id="ai-service" className={ds.panelTitle}>AI service</h2>
    <ConnectionState names={names} readiness={readiness.data} />
    {listFailed}
    <div className={ds.row}>
      <button type="button" className={ds.btnPlain} disabled={config === null || test.isPending} onClick={() => { if (testing.current) return; testing.current = true; test.mutate(); }}>{test.isPending ? 'Testing…' : 'Test connection'}</button>
      <button type="button" className={ds.btnPlain} aria-expanded={open !== 'none'} onClick={() => show(open === 'none' ? 'model' : 'none')}>{config === null ? 'Connect an AI service' : 'Change service or model'}</button>
    </div>
    <ConnectionTestResult pending={test.isPending} result={test.data} service={names?.service ?? 'The AI service'} {...(test.isError ? { errorMessage: messageFor(test.error) } : {})} />
    {open === 'none' ? null : <ChangePanel key={open} open={open} config={config} providers={providers} saving={save.isPending} onSave={update} onOpen={show} {...(errorMessage === undefined ? {} : { errorMessage })} />}
    <SignInSource config={config} providers={providers} saving={save.isPending} onSave={update} onSignIn={() => show('sign-in')} {...(errorMessage !== undefined && open === 'none' ? { errorMessage } : {})} />
  </section>;
}

/** See and change the AI service, and read what runs on this computer. @returns The settings page. */
function Settings() {
  const config = useAgentConfig();
  const catalog = useProviderCatalog();
  const health = useHealth();
  if (config.isPending || catalog.isPending) return <section className={ds.narrowPage}><h1 className={ds.pageTitle}>Settings</h1><p className={ds.smallMuted}>Loading your settings…</p></section>;
  if (config.isError) return <section className={ds.narrowPage}><h1 className={ds.pageTitle}>Settings</h1><p className={ds.dangerText} role="alert">{messageFor(config.error)}</p></section>;
  const providers = catalog.data?.providers ?? [];
  const listFailed = catalog.isError || providers.length === 0
    ? <p className={ds.dangerText} role="alert">{catalog.isError ? messageFor(catalog.error) : 'The list of AI services could not be read.'} <button type="button" className={ds.linkButton} onClick={() => void catalog.refetch()}>Try again</button></p>
    : null;
  return <div className={ds.narrowPage}>
    <h1 className={ds.pageTitle}>Settings</h1>
    <AiService config={config.data} providers={providers} listFailed={listFailed} />
    <AllowedLibraries />
    <section className={ds.section} aria-labelledby="appearance">
      <h2 id="appearance" className={ds.panelTitle}>Appearance</h2>
      <ThemeChoice />
    </section>
    <div className={ds.section}>
      <details>
        <summary className={ds.foldSummary}>What runs on your computer</summary>
        <div className={ds.foldBody}><UnrestrictedRunNotice /><RuntimePanel /></div>
      </details>
      <p><Link className={ds.linkButton} to="/setup">Open setup again</Link></p>
      <TechnicalDetails text={technicalText(config.data, providers, health.data?.database.schemaVersion)} />
    </div>
  </div>;
}

export const Route = createFileRoute('/settings')({ component: Settings });
