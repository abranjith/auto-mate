import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describeArtifactSafety } from '@automate/core';
import { PdfViewer } from '../../../components/artifacts/pdf-viewer';
import type { PageDrawing, PdfDocument } from '../../../components/artifacts/pdf-document';
import { deferred } from '../../support/deferred';
import { artifact } from './artifact-fixtures';

vi.mock('../../../components/artifacts/pdf-document', () => ({ openPdf: () => Promise.reject(new Error('not scripted')) }));
afterEach(cleanup);

const summary = artifact({ id: 8, filename: 'summary.pdf', type: 'pdf', extension: '.pdf', mimeType: 'application/pdf', renderMode: 'sandboxed_pdf' });

/** A PDF that records what is drawn. A drawing finishes unless `draw` says otherwise. */
function pdfOf(pageCount: number, draw: (page: number) => Promise<void> = () => Promise.resolve()) {
  const drawn: { page: number; width: number; cancelled: boolean }[] = [];
  const close = vi.fn(() => Promise.resolve());
  const pdf: PdfDocument = {
    pageCount, close,
    drawPage: (page, _canvas, width): PageDrawing => { const entry = { page, width, cancelled: false }; drawn.push(entry); return { finished: draw(page), cancel: () => { entry.cancelled = true; } }; },
    pageText: (page) => Promise.resolve(`Words on page ${page}`),
  };
  return { pdf, close, drawn, live: () => drawn.filter(({ cancelled }) => !cancelled) };
}
const show = (open: () => Promise<PdfDocument>) => render(<PdfViewer artifact={summary} open={open} />, { reactStrictMode: true });
const click = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const disabled = (name: string) => (screen.getByRole('button', { name }) as HTMLButtonElement).disabled;

describe('PdfViewer', () => {
  it('draws the first page as a picture with its words beside it, and never mounts a frame', async () => {
    const { pdf, live } = pdfOf(3);
    const open = vi.fn(() => Promise.resolve(pdf));
    const { container } = show(open);
    expect(await screen.findByText('Page 1 of 3')).toBeTruthy();
    expect(open).toHaveBeenCalledWith('/api/artifacts/8/content');
    await waitFor(() => expect(live()).toEqual([{ page: 1, width: 800, cancelled: false }]));
    expect(await screen.findByText('Words on page 1')).toBeTruthy();
    expect([container.querySelector('iframe'), container.querySelector('canvas')!.getAttribute('aria-hidden')]).toEqual([null, 'true']);
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(describeArtifactSafety('sandboxed_pdf'));
  });

  it('moves with Next, Previous, and the page field, and stops at both ends', async () => {
    const { pdf, live } = pdfOf(3);
    show(() => Promise.resolve(pdf));
    await screen.findByText('Page 1 of 3');
    expect([disabled('Previous'), disabled('Next')]).toEqual([true, false]);
    await click('Next');
    expect(screen.getByText('Page 2 of 3')).toBeTruthy();
    const field = screen.getByRole('textbox', { name: 'Go to page' });
    await userEvent.clear(field);
    await userEvent.type(field, '3{Enter}');
    expect(screen.getByText('Page 3 of 3')).toBeTruthy();
    expect([disabled('Previous'), disabled('Next')]).toEqual([false, true]);
    await click('Previous');
    expect(live().map(({ page }) => page)).toEqual([2]);
    expect(await screen.findByText('Words on page 2')).toBeTruthy();
  });

  it.each(['0', '99', 'two', '1.5', ''])('returns to the current page for %j', async (entry) => {
    const { pdf } = pdfOf(3);
    show(() => Promise.resolve(pdf));
    await screen.findByText('Page 1 of 3');
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Go to page' });
    await userEvent.clear(field);
    await userEvent.type(field, `${entry}{Enter}`);
    expect([field.value, screen.queryByText('Page 1 of 3') !== null]).toEqual(['1', true]);
  });

  it('draws again at the new width when zooming, between half and three times the fitted width', async () => {
    const { pdf, live } = pdfOf(1);
    show(() => Promise.resolve(pdf));
    await screen.findByText('Page 1 of 1');
    expect([disabled('Fit width'), screen.queryByRole('textbox')]).toEqual([true, null]);
    await click('Zoom in');
    expect(live()).toMatchObject([{ width: 1_000 }]);
    for (let step = 0; step < 4; step += 1) await click('Zoom in');
    expect([live()[0]!.width, disabled('Zoom in')]).toEqual([2_400, true]);
    await click('Fit width');
    for (let step = 0; step < 4; step += 1) await click('Zoom out');
    expect([live()[0]!.width, disabled('Zoom out')]).toEqual([400, true]);
  });

  it.each([[340, 340], [960, 960], [1_390, 960]])('fits a page to an area %i pixels wide, and no wider than 960', async (area, width) => {
    const measured = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(area);
    const { pdf, live } = pdfOf(1);
    show(() => Promise.resolve(pdf));
    await screen.findByText('Page 1 of 1');
    await waitFor(() => expect(live()).toMatchObject([{ width }]));
    measured.mockReturnValue(300);
    act(() => { window.dispatchEvent(new Event('resize')); });
    await waitFor(() => expect(live()).toMatchObject([{ width: 300 }]));
    measured.mockRestore();
  });

  it('leaves only the last page being drawn after fast paging', async () => {
    const never = new Promise<void>(() => undefined);
    const { pdf, live, drawn } = pdfOf(5, () => never);
    show(() => Promise.resolve(pdf));
    await screen.findByText('Page 1 of 5');
    for (let step = 0; step < 3; step += 1) await click('Next');
    expect(live().map(({ page }) => page)).toEqual([4]);
    expect(drawn.length).toBeGreaterThanOrEqual(4);
  });

  it('closes every PDF it opened, also one that opens after the person has left', async () => {
    const late = deferred<PdfDocument>();
    const [first, second] = [pdfOf(1), pdfOf(1)];
    const answers = [late.promise, Promise.resolve(second.pdf)];
    const { unmount } = show(() => answers.shift()!);
    await screen.findByText('Page 1 of 1');
    await act(async () => late.resolve(first.pdf));
    expect([first.close.mock.calls.length, first.drawn.length, second.close.mock.calls.length]).toEqual([1, 0, 0]);
    unmount();
    expect([second.close.mock.calls.length, second.live().length]).toEqual([1, 0]);
  });

  it.each([
    ['locked', Object.assign(new Error('No password given'), { name: 'PasswordException' }), "This PDF is locked with a password, so it can't be shown here."],
    ['damaged', Object.assign(new Error('Invalid PDF structure.'), { name: 'InvalidPDFException' }), 'This PDF could not be shown here.'],
    ['missing', Object.assign(new Error('Unexpected server response (410)'), { name: 'ResponseException' }), 'This PDF could not be shown here.'],
  ])('explains a %s file in one sentence, with a download', async (_label, cause, sentence) => {
    show(() => Promise.reject(cause));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(`${sentence}Download`);
    expect(screen.getByRole('link', { name: 'Download: summary.pdf' }).getAttribute('href')).toBe('/api/artifacts/8/download');
    expect(document.body.textContent).not.toContain(cause.message);
  });

  it('explains a page that cannot be drawn', async () => {
    const { pdf } = pdfOf(2, (page) => (page === 2 ? Promise.reject(new Error('bad operator')) : Promise.resolve()));
    show(() => Promise.resolve(pdf));
    await screen.findByText('Page 1 of 2');
    await click('Next');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('This PDF could not be shown here.'));
  });
});
