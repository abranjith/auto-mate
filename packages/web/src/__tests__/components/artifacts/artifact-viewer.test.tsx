import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import type { ArtifactView, TablePage } from '@automate/core';
import { ArtifactViewer } from '../../../components/artifacts/artifact-viewer';
import { ds } from '../../../design-system/tokens';
import { fakeApi, renderWithClient } from '../../support/fake-api';
import '../../support/load-viewers';
import '../../../components/artifacts/pdf-viewer';
import { artifact } from './artifact-fixtures';

vi.mock('../../../components/artifacts/pdf-document', () => ({ openPdf: () => Promise.reject(new Error('damaged')) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const TABLE: TablePage = { columns: ['region'], rows: [['North']], offset: 0, limit: 100, hasMore: false, scannedRows: 1, scannedRowsCapped: false, datesSortedAsText: false, truncatedCellCount: 0, sheet: null, otherSheets: [], formulaCellCount: null };
const PREVIEW = { text: 'Some words', truncated: false, byteSize: 10, previewBytes: 10 };

describe('ArtifactViewer', () => {
  it.each<[ArtifactView['renderMode'], 'card' | 'page', () => Promise<Element | null>, string]>([
    ['table', 'card', () => screen.findByRole('region', { name: 'Table: Totals' }), ds.tableScroll],
    ['table', 'page', () => screen.findByRole('region', { name: 'Table: Totals' }), ds.tableScrollFull],
    ['image', 'card', () => screen.findByRole('img', { name: 'Totals' }), ds.artifactImage],
    ['image', 'page', () => screen.findByRole('img', { name: 'Totals' }), ds.artifactImageFull],
    ['text', 'card', () => screen.findByText('Some words'), ds.artifactText],
    ['text', 'page', () => screen.findByText('Some words'), ds.artifactTextFull],
    ['markdown', 'card', () => screen.findByRole('article'), ds.artifactMarkdown],
    ['markdown', 'page', () => screen.findByRole('article'), ds.artifactMarkdownFull],
    ['sandboxed_html', 'card', () => screen.findByTitle('Preview of totals.csv'), ds.previewFrame],
    ['sandboxed_html', 'page', () => screen.findByTitle('Preview of totals.csv'), ds.previewFrameFull],
  ])('shows %s at %s size', async (renderMode, size, find, className) => {
    fakeApi({ 'GET /artifacts/1/rows': () => TABLE, 'GET /artifacts/1/preview': () => PREVIEW });
    renderWithClient(<ArtifactViewer artifact={artifact({ renderMode })} size={size} previewConfirmed />);
    expect((await find())!.className).toBe(className);
  });

  it('gives a PDF to its own viewer, never to the frame', async () => {
    const { container } = renderWithClient(<ArtifactViewer artifact={artifact({ renderMode: 'sandboxed_pdf', type: 'pdf' })} previewConfirmed />);
    expect((await screen.findByRole('alert')).textContent).toContain('This PDF could not be shown here.');
    expect(container.querySelector('iframe')).toBeNull();
  });

  it('points to the download for a file it cannot show', () => {
    renderWithClient(<ArtifactViewer artifact={artifact({ renderMode: 'download_only' })} />);
    expect(screen.getByText('This file is not shown in the app. Download it to open it.')).toBeTruthy();
  });
});
