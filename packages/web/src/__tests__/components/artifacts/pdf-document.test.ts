import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_PAGE_PIXELS, openPdf } from '../../../components/artifacts/pdf-document';

const pdfjs = vi.hoisted(() => {
  class RenderingCancelledException extends Error {}
  return { getDocument: vi.fn(), GlobalWorkerOptions: { workerSrc: '' }, RenderingCancelledException };
});
vi.mock('pdfjs-dist', () => pdfjs);
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '/assets/pdf.worker.js' }));

const destroy = vi.fn(() => Promise.resolve());
/** A page of a given size whose drawing ends only when told, and how it was asked to draw. */
function scriptPage(width: number, height: number) {
  let settle = { resolve: (): void => undefined, reject: (_cause: Error): void => undefined };
  const render = vi.fn((_options: { viewport: { scale: number } }) => ({ promise: new Promise<void>((resolve, reject) => { settle = { resolve, reject }; }), cancel: () => settle.reject(new pdfjs.RenderingCancelledException('cancelled')) }));
  const page = { getViewport: ({ scale }: { scale: number }) => ({ scale, width: width * scale, height: height * scale }), render, getTextContent: () => Promise.resolve({ items: [{ str: 'Total', hasEOL: true }, { type: 'beginMarkedContent' }, { str: '12 €', hasEOL: false }] }) };
  const getPage = vi.fn(() => Promise.resolve(page));
  pdfjs.getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 2, getPage }), destroy });
  return { render, getPage, finish: () => settle.resolve(), fail: (cause: Error) => settle.reject(cause) };
}
const canvas = () => document.createElement('canvas');
beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal('devicePixelRatio', 1); });

describe('openPdf', () => {
  it('opens with nothing that runs code or fetches from elsewhere, and a worker from this app', async () => {
    scriptPage(600, 800);
    const pdf = await openPdf('/api/artifacts/8/content');
    expect(pdf.pageCount).toBe(2);
    expect(pdfjs.getDocument).toHaveBeenCalledWith({ url: '/api/artifacts/8/content', enableXfa: false, useWasm: false, useSystemFonts: true, disableAutoFetch: true, maxImageSize: 16_777_216 });
    expect(pdfjs.GlobalWorkerOptions.workerSrc).toBe('/assets/pdf.worker.js');
    await pdf.close();
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('draws at the asked width, as sharp as the screen', async () => {
    vi.stubGlobal('devicePixelRatio', 2);
    const { render, finish } = scriptPage(600, 800);
    const target = canvas();
    const drawing = (await openPdf('/x')).drawPage(1, target, 300);
    await vi.waitFor(() => expect(render).toHaveBeenCalled());
    finish();
    await drawing.finished;
    expect([target.width, target.height, target.style.width]).toEqual([600, 800, '300px']);
  });

  it('lowers the scale of a page that would take too many pixels', async () => {
    const { render, finish } = scriptPage(14_400, 14_400);
    const target = canvas();
    const drawing = (await openPdf('/x')).drawPage(1, target, 14_400);
    await vi.waitFor(() => expect(render).toHaveBeenCalled());
    finish();
    await drawing.finished;
    expect(target.width * target.height).toBeLessThanOrEqual(MAX_PAGE_PIXELS);
    expect(target.width).toBeGreaterThan(4_000);
  });

  it('settles quietly when cancelled, before the page is ready and while it draws', async () => {
    const { render } = scriptPage(600, 800);
    const pdf = await openPdf('/x');
    const early = pdf.drawPage(1, canvas(), 300);
    early.cancel();
    await early.finished;
    expect(render).not.toHaveBeenCalled();
    const midway = pdf.drawPage(1, canvas(), 300);
    await vi.waitFor(() => expect(render).toHaveBeenCalled());
    midway.cancel();
    await expect(midway.finished).resolves.toBeUndefined();
  });

  it('reports a page that cannot be drawn', async () => {
    const { render, fail } = scriptPage(600, 800);
    const drawing = (await openPdf('/x')).drawPage(1, canvas(), 300);
    await vi.waitFor(() => expect(render).toHaveBeenCalled());
    fail(new Error('bad operator'));
    await expect(drawing.finished).rejects.toThrow('bad operator');
  });

  it('gives a page\'s words, line by line', async () => {
    scriptPage(600, 800);
    expect(await (await openPdf('/x')).pageText(1)).toBe('Total\n12 €');
  });

  it('lets go of a file that does not open', async () => {
    const locked = Object.assign(new Error('No password given'), { name: 'PasswordException' });
    pdfjs.getDocument.mockReturnValue({ promise: Promise.reject(locked), destroy });
    await expect(openPdf('/x')).rejects.toBe(locked);
    expect(destroy).toHaveBeenCalledTimes(1);
  });
});
