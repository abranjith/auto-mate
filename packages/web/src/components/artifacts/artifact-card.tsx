// One output file (FEAT-109, FEAT-117, FEAT-124). Name, type, size, and the
// model-written title and description render as TEXT; an undeclared file says
// so. Open leads to the file's own full-size page, the one way to look at it
// (UX-038). Choosing it is the explicit choice generated HTML needs, so the link
// says so in history state, which no address can carry.

import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { artifactName, describeArtifactType, formatBytes, type ArtifactView } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { UntrustedText } from '../shared/untrusted-text';
import { DownloadLink } from './download-controls';
import { FavoriteButton } from './favorite-button';

/** The sentence under an undeclared file. */
export const UNDECLARED_SENTENCE = 'The script wrote this but did not list it.';

/** One output file as a row: what it is, what was measured about it, and the way to open it. */
export function ArtifactCard({ artifact, facts }: { artifact: ArtifactView; facts?: ReactNode }) {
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
          {viewable ? <Link to="/view/outputs/$artifactId" params={{ artifactId: String(artifact.id) }} state={{ previewConfirmed: true }} className={ds.btnPlainSmall} aria-label={`Open: ${name}`}>Open</Link> : null}
          <DownloadLink artifact={artifact} />
          <FavoriteButton artifact={artifact} />
        </div>
      </div>
      {facts}
    </li>
  );
}
