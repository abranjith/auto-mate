import { lazy, Suspense, type ReactNode } from 'react';
import type { ArtifactView } from '@automate/core';
import { ds } from '../../design-system/tokens';
import type { ViewerSize } from './table-viewer';

const ArtifactFrame = lazy(() => import('./artifact-frame').then((module) => ({ default: module.ArtifactFrame })));
const ArtifactTable = lazy(() => import('./artifact-table').then((module) => ({ default: module.ArtifactTable })));
const ArtifactImage = lazy(() => import('./artifact-image').then((module) => ({ default: module.ArtifactImage })));
const ArtifactMarkdown = lazy(() => import('./artifact-markdown').then((module) => ({ default: module.ArtifactMarkdown })));
const ArtifactText = lazy(() => import('./artifact-text').then((module) => ({ default: module.ArtifactText })));
const PdfViewer = lazy(() => import('./pdf-viewer').then((module) => ({ default: module.PdfViewer })));

export interface ArtifactViewerProps {
  readonly artifact: ArtifactView;
  /** Among other content, or filling a page of its own. */
  readonly size?: ViewerSize;
  /** The person already chose to open this generated page, so its frame needs no second click. */
  readonly previewConfirmed?: boolean;
}

/** The right viewer for a render mode; only generated HTML goes into the sandboxed frame. */
function viewerFor({ artifact, size = 'card', previewConfirmed = false }: ArtifactViewerProps): ReactNode {
  switch (artifact.renderMode) {
    case 'sandboxed_html': return <ArtifactFrame artifact={artifact} size={size} previewConfirmed={previewConfirmed} />;
    case 'sandboxed_pdf': return <PdfViewer artifact={artifact} size={size} />;
    case 'table': return <ArtifactTable artifact={artifact} size={size} />;
    case 'image': return <ArtifactImage artifact={artifact} size={size} />;
    case 'markdown': return <ArtifactMarkdown artifact={artifact} size={size} />;
    case 'text': return <ArtifactText artifact={artifact} size={size} />;
    case 'download_only': return <p>This file is not shown in the app. Download it to open it.</p>;
  }
}

/** Show a file in the app, loading its viewer first. */
export function ArtifactViewer(props: ArtifactViewerProps) {
  return <Suspense fallback={<p className={ds.smallMuted}>Opening the file…</p>}>{viewerFor(props)}</Suspense>;
}
