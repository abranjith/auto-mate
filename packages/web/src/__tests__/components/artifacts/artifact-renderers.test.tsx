import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { ArtifactPreview, TablePage } from '@automate/core';
import { ArtifactTable, formulaNotice } from '../../../components/artifacts/artifact-table';
import { ArtifactImage } from '../../../components/artifacts/artifact-image';
import { ArtifactText } from '../../../components/artifacts/artifact-text';
import { ARTIFACT_MARKDOWN_OPTIONS, ArtifactMarkdown } from '../../../components/artifacts/artifact-markdown';
import { MARKDOWN_OPTIONS } from '../../../components/conversation/assistant-message';
import { ArtifactCard } from '../../../components/artifacts/artifact-card';
import { renderWithClient as render } from '../../support/fake-api';
import { HOSTILE, artifact } from './artifact-fixtures';
import '../../support/load-viewers';

vi.mock('@tanstack/react-router', () => import('../../support/link-double'));

afterEach(cleanup);

function page(overrides: Partial<TablePage> = {}): TablePage {
  return { columns: ['region', 'total'], rows: [['North', '10'], ['South', '20']], offset: 0, limit: 2, hasMore: false, scannedRowsCapped: false, scannedRows: 2, datesSortedAsText: false, truncatedCellCount: 0, sheet: null, otherSheets: [], formulaCellCount: null, ...overrides };
}
const preview = (text: string, overrides: Partial<ArtifactPreview> = {}): ArtifactPreview => ({ text, truncated: false, byteSize: text.length, previewBytes: text.length, ...overrides });
const textArtifact = artifact({ id: 5, filename: 'log.txt', type: 'text', renderMode: 'text', extension: '.txt', mimeType: 'text/plain; charset=utf-8' });
const markdownArtifact = artifact({ id: 6, filename: 'notes.md', type: 'markdown', renderMode: 'markdown', extension: '.md', mimeType: 'text/markdown; charset=utf-8' });
const imageArtifact = artifact({ id: 9, filename: 'chart.png', type: 'image', renderMode: 'image', extension: '.png', mimeType: 'image/png', title: 'Sales by month' });

describe('ArtifactTable', () => {
  it('reads its own rows and names the table after the file', async () => {
    const load = vi.fn(() => Promise.resolve(page()));
    render(<ArtifactTable artifact={artifact({ id: 4, title: 'Totals' })} pageSize={2} load={load} />);
    expect(await screen.findByRole('region', { name: 'Table: Totals' })).toBeTruthy();
    expect(load).toHaveBeenCalledWith(4, { offset: 0, limit: 2 }, expect.any(AbortSignal));
  });

  it('says how many cells look like formulas, without changing the file', async () => {
    const scanned = artifact({ contentScan: { scannedRows: 2, rowsAreCapped: false, formulaCellCount: 3, sampledColumns: 2 } });
    render(<ArtifactTable artifact={scanned} load={() => Promise.resolve(page())} />);
    expect(await screen.findByText(formulaNotice(scanned)!)).toBeTruthy();
    expect(formulaNotice(scanned)).toBe('3 cells start with =, +, -, or @. Excel will treat them as formulas when you open the file. They are shown here as plain text, and the file itself has not been changed.');
  });

  it('says when the formula count covers only the first rows, and nothing when there are none', () => {
    expect(formulaNotice(artifact({ contentScan: { scannedRows: 5_000, rowsAreCapped: true, formulaCellCount: 1, sampledColumns: 2 } }))).toMatch(/^1 cell in the first 5,000 rows start with/);
    expect(formulaNotice(artifact({ contentScan: { scannedRows: 5, rowsAreCapped: false, formulaCellCount: 0, sampledColumns: 1 } }))).toBeNull();
    expect(formulaNotice(artifact({ contentScan: null }))).toBeNull();
  });
});

describe('ArtifactMarkdown', () => {
  it('shares FEAT-103\'s markdown configuration object, by identity', () => {
    expect(ARTIFACT_MARKDOWN_OPTIONS).toBe(MARKDOWN_OPTIONS);
    expect(Object.isFrozen(MARKDOWN_OPTIONS)).toBe(true);
  });

  it('formats markdown, shows raw HTML as text, and opens links safely', async () => {
    const { container } = render(<ArtifactMarkdown artifact={markdownArtifact} load={() => Promise.resolve(preview('# Summary\n\n<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[site](https://example.com)'))} />);
    expect(await screen.findByRole('heading', { name: 'Summary' })).toBeTruthy();
    expect(container.querySelector('script, img')).toBeNull();
    const link = screen.getByRole('link', { name: 'site' });
    expect(link.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it('does not make a javascript: link clickable', async () => {
    const { container } = render(<ArtifactMarkdown artifact={markdownArtifact} load={() => Promise.resolve(preview('[click](javascript:alert(1))'))} />);
    await screen.findByText('click');
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
  });
});

describe('ArtifactImage', () => {
  it('uses the content route with the title as alt text', () => {
    render(<ArtifactImage artifact={imageArtifact} />);
    const image = screen.getByRole('img', { name: 'Sales by month' });
    expect(image.getAttribute('src')).toBe('/api/artifacts/9/content');
  });

  it('falls back to a sentence and a download when the picture will not load', () => {
    render(<ArtifactImage artifact={artifact({ ...imageArtifact, title: null })} />);
    fireEvent.error(screen.getByRole('img', { name: 'chart.png' }));
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('could not be shown here');
    expect(screen.getByRole('link', { name: 'Download: chart.png' })).toBeTruthy();
  });
});

describe('ArtifactText', () => {
  it('shows the head in a block with the truncation notice only above the cap', async () => {
    const { unmount } = render(<ArtifactText artifact={textArtifact} load={() => Promise.resolve(preview('line one\nline two'))} />);
    expect((await screen.findByText(/line one/)).tagName).toBe('PRE');
    expect(screen.queryByText(/Showing the first/)).toBeNull();
    unmount();
    render(<ArtifactText artifact={textArtifact} load={() => Promise.resolve(preview('head', { truncated: true, byteSize: 41_943_040, previewBytes: 5_242_880 }))} />);
    expect(await screen.findByText('Showing the first 5 MB of 40 MB.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Download the whole file: log.txt' }).getAttribute('href')).toBe('/api/artifacts/5/download');
  });
});

describe('every renderer shows FEAT-107\'s hostile corpus as literal text', () => {
  it.each(HOSTILE)('%s', async (payload) => {
    const { container, unmount } = render(<div>
      <ArtifactTable artifact={artifact()} load={() => Promise.resolve(page({ columns: [payload], rows: [[payload]] }))} />
      <ArtifactText artifact={textArtifact} load={() => Promise.resolve(preview(payload))} />
      <ArtifactMarkdown artifact={markdownArtifact} load={() => Promise.resolve(preview(payload))} />
      <ArtifactImage artifact={artifact({ ...imageArtifact, title: payload })} />
    </div>);
    await waitFor(() => expect(screen.getAllByText(payload).length).toBeGreaterThanOrEqual(3));
    expect(container.querySelector('script, iframe')).toBeNull();
    expect(container.querySelectorAll('img')).toHaveLength(1);
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    expect([...container.querySelectorAll('*')].flatMap((element) => element.getAttributeNames()).filter((name) => name.startsWith('on'))).toEqual([]);
    unmount();
  });
});

describe('ArtifactCard', () => {
  it('opens a file on its own page, and tells that page the person chose it', () => {
    const { container } = render(<ul><ArtifactCard artifact={artifact({ id: 7, filename: 'r.html', type: 'html', renderMode: 'sandboxed_html' })} /></ul>);
    const open = screen.getByRole('link', { name: 'Open: Totals' });
    expect([open.getAttribute('href'), open.dataset.state]).toEqual(['/view/outputs/7', '{"previewConfirmed":true}']);
    expect(container.querySelector('iframe, a[href*="/content"]')).toBeNull();
    expect(screen.queryByRole('button', { name: /Open|Show preview/ })).toBeNull();
  });

  it('offers only a download for a file it cannot show', () => {
    render(<ul><ArtifactCard artifact={artifact({ renderMode: 'download_only' })} /></ul>);
    expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Favorite: Totals']);
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('aria-label'))).toEqual(['Download: totals.csv']);
    expect(screen.getByText('This file is not shown in the app. Download it to open it.')).toBeTruthy();
  });
});
