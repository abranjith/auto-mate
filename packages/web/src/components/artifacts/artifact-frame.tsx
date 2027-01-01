// ---------------------------------------------------------------------------
// Where generated HTML renders (FEAT-109 TASK-008, D12; FEAT-124).
//
// Nothing mounts until the person chooses to see it: with Open on the run's
// file, or with Show preview here when they came by an address. Then an
// <iframe> mounts with `sandbox={SANDBOX_ATTRIBUTE}` — scripts and nothing
// else: no same-origin token, no popups, no forms, no top navigation — over
// `/content`, whose response carries `ARTIFACT_CSP` and `Connection-Allowlist`.
// The document lands in an opaque origin with no access to this application's
// DOM, storage, or cookies. What stops it from sending anything out, and in
// which browsers, is told in core's `artifact-safety.ts`.
//
// That is a guarantee about the BROWSER only. The Python that wrote the report
// ran unisolated with this application's access (D03).
//
// The sandbox value comes from the shared constant and is never typed here; a
// source scan keeps the same-origin token out of this package entirely. No
// injected markup of any kind: the bytes never pass through this page's DOM.
// ---------------------------------------------------------------------------

import { useState } from 'react';
import { SANDBOX_ATTRIBUTE, describeArtifactSafety, formatBytes, type ArtifactView } from '@automate/core';
import { artifactContentUrl } from '../../api/artifact-queries';
import { ds } from '../../design-system/tokens';
import type { ViewerSize } from './table-viewer';

/** Under a chart: scripts saved before the charts rule may draw in a way the sealed frame cannot run. */
export const CHART_MISSING_SENTENCE = 'If the chart does not appear, download the file and open it in a browser, or ask for the chart to be made again.';

/** The sandboxed preview for generated HTML, behind an explicit choice. */
export function ArtifactFrame({ artifact, size = 'card', previewConfirmed = false }: { artifact: ArtifactView; size?: ViewerSize; previewConfirmed?: boolean }) {
  const [open, setOpen] = useState(previewConfirmed);
  return (
    <div className={ds.stackTight}>
      <ul className={ds.safetyNote} aria-label="About this preview">
        {describeArtifactSafety(artifact.renderMode).map((line) => <li key={line}>{line}</li>)}
      </ul>
      {open ? <>
        <iframe
          title={`Preview of ${artifact.filename}`}
          className={size === 'page' ? ds.previewFrameFull : ds.previewFrame}
          sandbox={SANDBOX_ATTRIBUTE}
          referrerPolicy="no-referrer"
          loading="lazy"
          src={artifactContentUrl(artifact.id)}
        />
        {artifact.type === 'plotly-html' ? <p className={ds.hint}>{CHART_MISSING_SENTENCE}</p> : null}
        <div className={ds.row}><button type="button" className={ds.btnPlainSmall} onClick={() => setOpen(false)}>Close preview</button></div>
      </> : (
        <div className={ds.row}>
          <button type="button" className={ds.btnPlain} onClick={() => setOpen(true)}>Show preview</button>
          <span className={ds.artifactMeta}>{formatBytes(artifact.byteSize)}</span>
        </div>
      )}
    </div>
  );
}
