import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { artifactName, describeArtifactType, describeRunState, formatBytes, type ResultItem } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { ArtifactViewer } from '../artifacts/artifact-card';
import { DownloadLink } from '../artifacts/download-controls';
import { FavoriteButton } from '../artifacts/favorite-button';
import { RelativeTime } from '../history/relative-time';
import { UntrustedText } from '../shared/untrusted-text';

/** One output of any task: its title opens it below, and a link leads to the run that made it (UX-050). */
export function ResultCard({ item: { artifact, task, run }, index }: { item: ResultItem; index: number }) {
  const [showing, setShowing] = useState(false);
  const name = artifactName(artifact);
  const viewable = artifact.renderMode !== 'download_only';
  return <li className={ds.resultRow} data-result-index={index}>
    <div className={ds.resultRowHead}>
      <div>
        {viewable ? <button type="button" className={ds.resultOpen} aria-expanded={showing} onClick={() => setShowing(!showing)}><span><UntrustedText value={name} /></span></button> : <p className={ds.resultName}><UntrustedText value={name} /></p>}
        <p className={ds.smallMuted}>{describeArtifactType(artifact.type)} · {formatBytes(artifact.byteSize)} · <RelativeTime at={artifact.registeredAt} />{artifact.declared ? null : ' · Not listed'}</p>
        {run.status === 'completed' ? null : <p className={ds.small}>{describeRunState(run).label}</p>}
        <p className={ds.small}><Link to="/tasks/$taskId/runs/$executionId" params={{ taskId: String(task.id), executionId: String(run.id) }} className={ds.linkButton}><span>From <UntrustedText value={task.name} /> · Run {run.runNumber}</span></Link></p>
      </div>
      <div className={ds.row}><DownloadLink artifact={artifact} /><FavoriteButton artifact={artifact} /></div>
    </div>
    {showing ? <div className={ds.stackTight}>{name === artifact.filename ? null : <p className={ds.smallMuted}><UntrustedText value={artifact.filename} /></p>}<ArtifactViewer artifact={artifact} /></div> : null}
  </li>;
}
