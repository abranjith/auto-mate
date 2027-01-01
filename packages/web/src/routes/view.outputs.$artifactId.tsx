import { Value } from '@sinclair/typebox/value';
import { createFileRoute, Link, useLocation } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { ArtifactIdParamsSchema, artifactName, describeArtifactType, formatBytes } from '@automate/core';
import { getArtifact } from '../api/artifact-queries';
import { UNDECLARED_SENTENCE } from '../components/artifacts/artifact-card';
import { ArtifactViewer } from '../components/artifacts/artifact-viewer';
import { DownloadLink } from '../components/artifacts/download-controls';
import { ViewPage, ViewProblem } from '../components/artifacts/view-page';
import { UntrustedText } from '../components/shared/untrusted-text';
import { ds } from '../design-system/tokens';

/** One output, full size. A generated page waits for Show preview unless Open on its run led here. */
function OutputPage({ id }: { id: number }) {
  const { data: artifact, error } = useQuery({ queryKey: ['artifact', id], queryFn: () => getArtifact(id) });
  const previewConfirmed = useLocation({ select: ({ state }) => state.previewConfirmed === true });
  if (error) return <ViewProblem message={error.message} />;
  if (!artifact) return <p className={ds.statusMuted}>Opening the file…</p>;
  const run = { taskId: String(artifact.taskId), executionId: String(artifact.executionId) };
  return <ViewPage
    back={<Link to="/tasks/$taskId/runs/$executionId" params={run} className={ds.linkButton}>Back to the result</Link>}
    name={artifactName(artifact)}
    facts={<>{describeArtifactType(artifact.type)} · <UntrustedText value={artifact.filename} /> · {formatBytes(artifact.byteSize)}{artifact.declared ? null : <> · {UNDECLARED_SENTENCE}</>}</>}
    action={<DownloadLink artifact={artifact} />}
  ><ArtifactViewer artifact={artifact} size="page" previewConfirmed={previewConfirmed} /></ViewPage>;
}

/** `/view/outputs/:artifactId`. An address that is no number asks the server for nothing. */
function OutputRoute() {
  const { artifactId } = Route.useParams();
  if (!Value.Check(ArtifactIdParamsSchema, { id: artifactId })) return <ViewProblem message="There is no file at this address." />;
  return <OutputPage key={artifactId} id={Number(artifactId)} />;
}

export const Route = createFileRoute('/view/outputs/$artifactId')({ component: OutputRoute });
