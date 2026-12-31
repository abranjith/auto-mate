// One output file (FEAT-109 TASK-007, FEAT-117 TASK-011). Name, type, size, and
// the model-written title and description render as TEXT; an undeclared file
// says so. Every viewer is lazy-loaded below the row; generated HTML and PDF go
// only through the sandboxed frame, which keeps its own explicit Show preview.

import { lazy, Suspense, useState, type ReactNode } from 'react';
import { artifactName, describeArtifactType, formatBytes, type ArtifactView } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { UntrustedText } from '../shared/untrusted-text';
import { DownloadLink } from './download-controls';
import { FavoriteButton } from './favorite-button';

const ArtifactFrame = lazy(() => import('./artifact-frame').then((module) => ({ default: module.ArtifactFrame })));
const ArtifactTable = lazy(() => import('./artifact-table').then((module) => ({ default: module.ArtifactTable })));
const ArtifactImage = lazy(() => import('./artifact-image').then((module) => ({ default: module.ArtifactImage })));
const ArtifactMarkdown = lazy(() => import('./artifact-markdown').then((module) => ({ default: module.ArtifactMarkdown })));
const ArtifactText = lazy(() => import('./artifact-text').then((module) => ({ default: module.ArtifactText })));

/** The sentence under an undeclared file. */
export const UNDECLARED_SENTENCE = 'The script wrote this but did not list it.';

/** The right viewer for a render mode; the sandboxed ones gate themselves. */
function viewerFor(artifact: ArtifactView): ReactNode {
  switch (artifact.renderMode) {
    case 'sandboxed_html':
    case 'sandboxed_pdf': return <ArtifactFrame artifact={artifact} />;
    case 'table': return <ArtifactTable artifact={artifact} />;
    case 'image': return <ArtifactImage artifact={artifact} />;
    case 'markdown': return <ArtifactMarkdown artifact={artifact} />;
    case 'text': return <ArtifactText artifact={artifact} />;
    case 'download_only': return null;
  }
}

/** Show a file in the app, loading its viewer first. */
export function ArtifactViewer({ artifact }: { artifact: ArtifactView }) {
  return <Suspense fallback={<p className={ds.smallMuted}>Opening the file…</p>}>{viewerFor(artifact)}</Suspense>;
}

/** One output file as a row: what it is, what was measured about it, and the ways to look at it. */
export function ArtifactCard({ artifact, facts }: { artifact: ArtifactView; facts?: ReactNode }) {
  const [showing, setShowing] = useState(false);
  const name = artifactName(artifact);
  const viewable = artifact.renderMode !== 'download_only';
  return (
    <li className={ds.resultRow}>
      <div className={ds.resultRowHead}>
        <div>
          <p className={ds.resultName}><UntrustedText value={name} /></p>
          <p className={ds.smallMuted}>{describeArtifactType(artifact.type)} · <UntrustedText value={artifact.filename} />, {formatBytes(artifact.byteSize)}</p>
          {artifact.description ? <p className={ds.small}><UntrustedText value={artifact.description} /></p> : null}
          {artifact.declared ? null : <p className={ds.small}>{UNDECLARED_SENTENCE}</p>}
          {viewable ? null : <p className={ds.small}>This file is not shown in the app. Download it to open it.</p>}
        </div>
        <div className={ds.row}>
          {viewable ? <button type="button" className={ds.btnPlainSmall} aria-expanded={showing} aria-label={`${showing ? 'Close' : 'Open'}: ${name}`} onClick={() => setShowing(!showing)}>{showing ? 'Close' : 'Open'}</button> : null}
          <DownloadLink artifact={artifact} />
          <FavoriteButton artifact={artifact} />
        </div>
      </div>
      {facts}
      {showing ? <ArtifactViewer artifact={artifact} /> : null}
    </li>
  );
}
