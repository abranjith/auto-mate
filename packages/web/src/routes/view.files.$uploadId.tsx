import { useCallback } from 'react';
import { Value } from '@sinclair/typebox/value';
import { createFileRoute, Link } from '@tanstack/react-router';
import { ArtifactIdParamsSchema, formatBytes } from '@automate/core';
import type { TableQuery } from '../api/artifact-queries';
import { getUploadTablePage, useUpload } from '../api/upload-mutations';
import { TableViewer } from '../components/artifacts/table-viewer';
import { ViewPage, ViewProblem } from '../components/artifacts/view-page';
import { ds } from '../design-system/tokens';

/** One file the person attached, as a table. It is read on this computer; nothing is sent to the AI provider. */
function FilePage({ id }: { id: number }) {
  const { data, error } = useUpload(id);
  const load = useCallback((query: TableQuery, signal: AbortSignal) => getUploadTablePage(id, query, signal), [id]);
  if (error) return <ViewProblem message={error.message} />;
  if (!data) return <p className={ds.statusMuted}>Opening the file…</p>;
  const { originalFilename, byteSize, taskId } = data.upload;
  return <ViewPage
    back={taskId === null ? undefined : <Link to="/tasks/$taskId" params={{ taskId: String(taskId) }} className={ds.linkButton}>Back to the task</Link>}
    name={originalFilename}
    facts={`Your file · ${formatBytes(byteSize)}`}
  ><TableViewer label={originalFilename} load={load} size="page" wholeFile="Open the file on your computer to" /></ViewPage>;
}

/** `/view/files/:uploadId`. An address that is no number asks the server for nothing. */
function FileRoute() {
  const { uploadId } = Route.useParams();
  if (!Value.Check(ArtifactIdParamsSchema, { id: uploadId })) return <ViewProblem message="There is no file at this address." />;
  return <FilePage key={uploadId} id={Number(uploadId)} />;
}

export const Route = createFileRoute('/view/files/$uploadId')({ component: FileRoute });
