// ---------------------------------------------------------------------------
// The only module that touches PDF.js (FEAT-124). A page is drawn to a canvas:
// the annotation, form, and scripting layers are never created, so nothing
// inside a PDF is run and its links do nothing. The worker is bundled with the
// app, and no character maps, fonts, or decoders are fetched from elsewhere.
// ---------------------------------------------------------------------------

import { getDocument, GlobalWorkerOptions, RenderingCancelledException, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

/** The most pixels one page may take, so an oversized page cannot exhaust memory. */
export const MAX_PAGE_PIXELS = 16_777_216;

/** A page being drawn. */
export interface PageDrawing {
  /** Settles when the page is drawn or the drawing was cancelled; rejects when it cannot be drawn. */
  readonly finished: Promise<void>;
  cancel(): void;
}

/** An open PDF. */
export interface PdfDocument {
  readonly pageCount: number;
  /** Draw a page, `width` CSS pixels wide. Cancel it before drawing on the same canvas again. */
  drawPage(number: number, canvas: HTMLCanvasElement, width: number): PageDrawing;
  /** A page's text, for a screen reader. */
  pageText(number: number): Promise<string>;
  close(): Promise<void>;
}

/** Draw one page at the sharpness of the screen, lowered where the page would be too large. */
function drawPage(pdf: PDFDocumentProxy, number: number, canvas: HTMLCanvasElement, width: number): PageDrawing {
  let cancelled = false;
  let cancelRender = (): void => undefined;
  const draw = async (): Promise<void> => {
    const page = await pdf.getPage(number);
    if (cancelled) return;
    const natural = page.getViewport({ scale: 1 });
    const wanted = (width / natural.width) * (globalThis.devicePixelRatio || 1);
    const viewport = page.getViewport({ scale: Math.min(wanted, Math.sqrt(MAX_PAGE_PIXELS / (natural.width * natural.height))) });
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    canvas.style.width = `${width}px`;
    const task = page.render({ canvas, viewport });
    cancelRender = () => task.cancel();
    await task.promise;
  };
  const finished = draw().catch((error: unknown) => { if (!cancelled && !(error instanceof RenderingCancelledException)) throw error; });
  return { finished, cancel: () => { cancelled = true; cancelRender(); } };
}

/** A page's words in reading order, one line per line of the page. */
async function pageText(pdf: PDFDocumentProxy, number: number): Promise<string> {
  const { items } = await (await pdf.getPage(number)).getTextContent();
  return items.map((item) => ('str' in item ? `${item.str}${item.hasEOL ? '\n' : ''}` : '')).join('');
}

/**
 * Open a PDF from this application's own server.
 * @param url The address of the file's bytes.
 * @throws PDF.js's own error; a locked file's is named `PasswordException`. Never show its text.
 */
export async function openPdf(url: string): Promise<PdfDocument> {
  const task = getDocument({ url, enableXfa: false, useWasm: false, useSystemFonts: true, disableAutoFetch: true, maxImageSize: MAX_PAGE_PIXELS });
  try {
    const pdf = await task.promise;
    return { pageCount: pdf.numPages, drawPage: (number, canvas, width) => drawPage(pdf, number, canvas, width), pageText: (number) => pageText(pdf, number), close: () => task.destroy() };
  } catch (error) {
    await task.destroy();
    throw error;
  }
}
