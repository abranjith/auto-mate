import { Link } from '@tanstack/react-router';
import { formatBytes } from '@automate/core';
import { useTaskUploads } from '../../api/upload-mutations';
import { ProfilePanel } from '../ingestion/profile-panel';
import { ds } from '../../design-system/tokens';

/** Saved input files, their local profile views, and a way to open each one as a table. */
export function TaskInputs({ taskId }: { taskId: number }) {
  const query = useTaskUploads(taskId);
  if (!query.data?.uploads.length) return null;
  return <section><h3 className={ds.fieldLabel}>Input files</h3><ul className={ds.listPlain}>
    {query.data.uploads.map((item) => <li key={item.upload.id} className={ds.inputFile}><details><summary className={ds.codeCardSummary}>{item.upload.originalFilename} · {formatBytes(item.upload.byteSize)} · {item.profiles.map((profile) => `${profile.rowCount.toLocaleString()} rows × ${profile.columnCount} columns`).join(', ')}</summary><ProfilePanel upload={item} /></details>{item.upload.profileStatus === 'profiled' ? <Link to="/view/files/$uploadId" params={{ uploadId: String(item.upload.id) }} className={ds.btnPlainSmall} aria-label={`Open: ${item.upload.originalFilename}`}>Open</Link> : null}</li>)}
  </ul></section>;
}
