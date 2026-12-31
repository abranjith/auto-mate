import type { ReactNode } from 'react';
import type { ArtifactListResponse } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { ArtifactCard } from './artifact-card';
import { DownloadAll } from './download-controls';

/**
 * A run's outputs: any difference between what was declared, written, and
 * kept, in words, then one row per file. `factsFor` adds what was measured
 * about a file to its row (FEAT-117).
 */
export function ArtifactList({ list, factsFor }: { list: ArtifactListResponse; factsFor?: (artifactId: number) => ReactNode }) {
  return (
    <section className={ds.stackTight} aria-label="What it produced">
      {list.discrepancies.map((entry) => <p key={entry.kind} className={ds.discrepancyLine}>{entry.message}</p>)}
      {list.artifacts.length > 0 ? (
        <ul className={ds.resultList}>
          {list.artifacts.map((artifact) => <ArtifactCard key={artifact.id} artifact={artifact} facts={factsFor?.(artifact.id)} />)}
        </ul>
      ) : null}
      <DownloadAll executionId={list.executionId} count={list.artifacts.length} totalBytes={list.totalBytes} />
    </section>
  );
}
