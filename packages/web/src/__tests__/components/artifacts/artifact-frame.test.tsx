import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { SANDBOX_ATTRIBUTE, describeArtifactSafety } from '@automate/core';
import { ArtifactFrame, CHART_MISSING_SENTENCE } from '../../../components/artifacts/artifact-frame';
import { artifact } from './artifact-fixtures';

afterEach(cleanup);

// Never typed: the literal token must appear nowhere in packages/web or packages/core, this file included.
const SAME_ORIGIN_TOKEN = ['allow', 'same', 'origin'].join('-');
const report = artifact({ id: 7, filename: 'report.html', type: 'plotly-html', extension: '.html', mimeType: 'text/html; charset=utf-8', renderMode: 'sandboxed_html', byteSize: 3_500_000 });

function sources(root: string): string[] {
  return readdirSync(root).flatMap((name) => {
    const full = path.join(root, name);
    return statSync(full).isDirectory() ? sources(full) : /\.(ts|tsx|css|html)$/.test(name) ? [full] : [];
  });
}
const PACKAGES = path.join(import.meta.dirname, '..', '..', '..', '..', '..');

describe('ArtifactFrame', () => {
  it('mounts nothing before the click, and shows the safety sentences verbatim', () => {
    const { container } = render(<ArtifactFrame artifact={report} />);
    expect(container.querySelector('iframe')).toBeNull();
    const shown = screen.getAllByRole('listitem').map((item) => item.textContent);
    expect(shown).toEqual(describeArtifactSafety('sandboxed_html'));
    expect(screen.getByText('3.3 MB')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show preview' })).toBeTruthy();
  });

  it('mounts exactly one frame that may run scripts and nothing else, over the content route', async () => {
    const { container } = render(<ArtifactFrame artifact={report} />);
    await userEvent.click(screen.getByRole('button', { name: 'Show preview' }));
    const frames = container.querySelectorAll('iframe');
    expect(frames).toHaveLength(1);
    const frame = frames[0]!;
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.getAttribute('sandbox')).toBe(SANDBOX_ATTRIBUTE);
    expect(frame.getAttribute('sandbox')).not.toContain(SAME_ORIGIN_TOKEN);
    expect(SANDBOX_ATTRIBUTE).not.toContain(SAME_ORIGIN_TOKEN);
    for (const grant of ['allow-popups', 'allow-forms', 'allow-top-navigation', 'allow-modals']) expect(frame.getAttribute('sandbox')).not.toContain(grant);
    expect(frame.getAttribute('src')).toBe('/api/artifacts/7/content');
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(frame.getAttribute('loading')).toBe('lazy');
    expect(frame.getAttribute('title')).toBe('Preview of report.html');
  });

  it('tears the frame down on Close preview rather than hiding it', async () => {
    const { container } = render(<ArtifactFrame artifact={report} />);
    await userEvent.click(screen.getByRole('button', { name: 'Show preview' }));
    expect(container.querySelectorAll('iframe')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Close preview' }));
    expect(container.querySelectorAll('iframe')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Show preview' })).toBeTruthy();
  });

  it('shows at once, with the safety sentences still above, when the person already chose to open it', () => {
    const { container } = render(<ArtifactFrame artifact={report} previewConfirmed />);
    expect(container.querySelectorAll('iframe')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Show preview' })).toBeNull();
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(describeArtifactSafety('sandboxed_html'));
  });

  it('says what to do about a chart that does not appear, under a chart and no other page', () => {
    const { unmount } = render(<ArtifactFrame artifact={report} previewConfirmed />);
    expect(screen.getByText(CHART_MISSING_SENTENCE)).toBeTruthy();
    expect(CHART_MISSING_SENTENCE).toBe('If the chart does not appear, download the file and open it in a browser, or ask for the chart to be made again.');
    unmount();
    render(<ArtifactFrame artifact={{ ...report, type: 'html' }} previewConfirmed />);
    expect(screen.queryByText(CHART_MISSING_SENTENCE)).toBeNull();
  });
});

describe('source guards', () => {
  it('the same-origin sandbox token appears nowhere in packages/web or packages/core', () => {
    const offenders = ['web', 'core'].flatMap((pkg) => sources(path.join(PACKAGES, pkg, 'src'))).filter((file) => readFileSync(file, 'utf8').includes(SAME_ORIGIN_TOKEN));
    expect(offenders).toEqual([]);
  });

  it('no artifact component, or its tests, injects raw HTML or enables the raw-HTML markdown plugin', () => {
    const files = [...sources(path.join(PACKAGES, 'web', 'src', 'components', 'artifacts')), ...sources(path.join(import.meta.dirname))];
    const unsafe = ['dangerously', 'SetInnerHTML'].join('');
    const raw = ['rehype', 'raw'].join('-');
    expect(files.filter((file) => { const text = readFileSync(file, 'utf8'); return text.includes(unsafe) || text.includes(raw); })).toEqual([]);
  });

  it('lets one module use PDF.js, which takes its worker from this package and no other address', () => {
    const folder = path.join(PACKAGES, 'web', 'src');
    const users = sources(folder).filter((file) => !file.includes('__tests__') && readFileSync(file, 'utf8').includes("'pdfjs-dist"));
    expect(users.map((file) => path.basename(file))).toEqual(['pdf-document.ts']);
    expect(readFileSync(users[0]!, 'utf8')).not.toMatch(/https?:|\/\/[a-z]+\./);
  });

  it('types the sandbox value nowhere: the frame takes it from the shared constant', () => {
    const frame = readFileSync(path.join(PACKAGES, 'web', 'src', 'components', 'artifacts', 'artifact-frame.tsx'), 'utf8');
    expect(frame).toContain('sandbox={SANDBOX_ATTRIBUTE}');
    expect(frame).not.toMatch(/sandbox=["']/);
  });
});
