import { useState, type FormEvent } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { MAX_APP_CHANGE_CHARS } from '@automate/core';
import { changeApp, useRefreshApps } from '../../api/mini-app-queries';
import { ds } from '../../design-system/tokens';
import { PROVIDER_NOTICE_ID, ProviderNotice, useProviderMissing } from '../setup/provider-notice';
import { useOnce } from '../shared/use-once';
import { SendingNotice } from './sending-notice';

/** Ask the AI for a change to an app. It says what is sent, and to whom, before anything is (UX-063). */
export function ChangeAppForm({ appId, onClose }: { readonly appId: number; readonly onClose: () => void }) {
  const [request, setRequest] = useState('');
  const [blank, setBlank] = useState(false);
  const navigate = useNavigate();
  const refresh = useRefreshApps();
  const missing = useProviderMissing();
  const { pending, error, run } = useOnce();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setBlank(request.trim() === '');
    if (request.trim() === '' || missing) return;
    void run(async () => {
      try {
        const { taskId, executionId } = await changeApp(appId, { request, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
        await navigate({ to: '/tasks/$taskId/runs/$executionId', params: { taskId: String(taskId), executionId: String(executionId) } });
      } finally { void refresh(); }
    });
  };
  const problem = blank ? 'Say what should change.' : error;
  return <form className={ds.section} onSubmit={submit}>
    <label className={ds.fieldGroup}><span className={ds.fieldLabel}>What should change?</span>
      <textarea autoFocus className={ds.fieldArea} value={request} maxLength={MAX_APP_CHANGE_CHARS} onChange={(event) => setRequest(event.target.value)} /></label>
    <SendingNotice />
    <ProviderNotice />
    {problem ? <p role="alert" className={ds.dangerText}>{problem}</p> : null}
    <div className={ds.row}><button type="submit" className={ds.btnMain} disabled={pending || missing} aria-describedby={missing ? PROVIDER_NOTICE_ID : undefined}>{pending ? 'Starting…' : 'Make this change'}</button>
      <button type="button" className={ds.btnPlain} disabled={pending} onClick={onClose}>Cancel</button></div>
  </form>;
}
