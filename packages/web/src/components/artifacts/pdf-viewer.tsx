// A PDF output, one page at a time, drawn as a picture in this page (FEAT-124).
// PDF.js's own messages are never shown: a person reads one of two sentences.

import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { describeArtifactSafety, type ArtifactView } from '@automate/core';
import { artifactContentUrl } from '../../api/artifact-queries';
import { ds } from '../../design-system/tokens';
import { DownloadLink } from './download-controls';
import { openPdf, type PdfDocument } from './pdf-document';
import type { ViewerSize } from './table-viewer';

const LOCKED = "This PDF is locked with a password, so it can't be shown here.";
const FAILED = 'This PDF could not be shown here.';
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
const ZOOM_STEP = 1.25;
/** The width a page is drawn at before its area has been measured. */
const UNMEASURED_WIDTH = 800;
/** The widest a fitted page gets. Wider, a screen would show only the top of an upright page. */
const MAX_FITTED_WIDTH = 960;

/** The sentence for a PDF that did not open. */
const sentenceFor = (error: unknown) => (error instanceof Error && error.name === 'PasswordException' ? LOCKED : FAILED);

/** Open a PDF, and close every one that was opened, also one that opens after the person has left. */
function usePdf(url: string, open: typeof openPdf) {
  const [state, setState] = useState<{ pdf?: PdfDocument; problem?: string }>({});
  useEffect(() => {
    let live = true;
    let opened: PdfDocument | undefined;
    const close = (pdf: PdfDocument | undefined) => { pdf?.close().catch(() => undefined); };
    setState({});
    open(url).then(
      (pdf) => { if (live) { opened = pdf; setState({ pdf }); } else close(pdf); },
      (error: unknown) => { if (live) setState({ problem: sentenceFor(error) }); },
    );
    return () => { live = false; close(opened); };
  }, [url, open]);
  return state;
}

/** The width a page fits in an element, measured again when the window changes. */
function useWidth(element: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(UNMEASURED_WIDTH);
  useEffect(() => {
    const measure = () => setWidth(Math.min(element.current?.clientWidth || UNMEASURED_WIDTH, MAX_FITTED_WIDTH));
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [element]);
  return width;
}

/** One page as a picture, with its words for a screen reader. */
function PdfPage({ pdf, page, zoom, name, size, onProblem }: { pdf: PdfDocument; page: number; zoom: number; name: string; size: ViewerSize; onProblem: () => void }) {
  const area = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [text, setText] = useState('');
  const width = Math.round(useWidth(area) * zoom);
  useEffect(() => {
    let live = true;
    const drawing = pdf.drawPage(page, canvas.current!, width);
    drawing.finished.catch(() => { if (live) onProblem(); });
    return () => { live = false; drawing.cancel(); };
  }, [pdf, page, width, onProblem]);
  useEffect(() => {
    let live = true;
    setText('');
    pdf.pageText(page).then((words) => { if (live) setText(words); }, () => undefined);
    return () => { live = false; };
  }, [pdf, page]);
  return <div ref={area} className={size === 'page' ? ds.pdfCanvasFull : ds.pdfCanvas} role="region" aria-label={`Page ${page} of ${name}`} tabIndex={0}>
    <canvas ref={canvas} aria-hidden="true" />
    <p className={ds.srOnly}>{text}</p>
  </div>;
}

/** Jump to a page by its number. Anything that is not a page of this file goes back to the current one. */
function PageField({ page, pageCount, onPage }: { page: number; pageCount: number; onPage: (page: number) => void }) {
  const [text, setText] = useState(String(page));
  const go = () => {
    const wanted = Number(text);
    if (/^\d+$/.test(text.trim()) && wanted >= 1 && wanted <= pageCount) onPage(wanted);
    else setText(String(page));
  };
  return <form className={ds.row} onSubmit={(event: FormEvent) => { event.preventDefault(); go(); }}>
    <label className={ds.row}><span className={ds.small}>Go to page</span><input inputMode="numeric" className={ds.pageField} value={text} onChange={(event) => setText(event.target.value)} onBlur={go} /></label>
  </form>;
}

/** The controls above the page. */
function PdfControls({ page, pageCount, zoom, onPage, onZoom }: { page: number; pageCount: number; zoom: number; onPage: (page: number) => void; onZoom: (zoom: number) => void }) {
  return <div className={ds.row}>
    <button type="button" className={ds.btnPlainSmall} disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
    <span role="status" className={ds.small}>Page {page} of {pageCount}</span>
    <button type="button" className={ds.btnPlainSmall} disabled={page >= pageCount} onClick={() => onPage(page + 1)}>Next</button>
    {pageCount > 1 ? <PageField key={page} page={page} pageCount={pageCount} onPage={onPage} /> : null}
    <button type="button" className={ds.btnPlainSmall} disabled={zoom <= MIN_ZOOM} onClick={() => onZoom(Math.max(MIN_ZOOM, zoom / ZOOM_STEP))}>Zoom out</button>
    <button type="button" className={ds.btnPlainSmall} disabled={zoom === 1} onClick={() => onZoom(1)}>Fit width</button>
    <button type="button" className={ds.btnPlainSmall} disabled={zoom >= MAX_ZOOM} onClick={() => onZoom(Math.min(MAX_ZOOM, zoom * ZOOM_STEP))}>Zoom in</button>
  </div>;
}

/** A PDF output: its pages as pictures, or one sentence and a download. */
export function PdfViewer({ artifact, size = 'card', open = openPdf }: { artifact: ArtifactView; size?: ViewerSize; open?: typeof openPdf }) {
  const { pdf, problem } = usePdf(artifactContentUrl(artifact.id), open);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [broken, setBroken] = useState(false);
  const [onProblem] = useState(() => () => setBroken(true));
  if (problem || broken) return <p className={ds.row} role="alert"><span>{problem ?? FAILED}</span><DownloadLink artifact={artifact} /></p>;
  return <div className={ds.stackTight}>
    <ul className={ds.plainNote} aria-label="About this preview">{describeArtifactSafety(artifact.renderMode).map((line) => <li key={line}>{line}</li>)}</ul>
    {pdf ? <>
      <PdfControls page={page} pageCount={pdf.pageCount} zoom={zoom} onPage={setPage} onZoom={setZoom} />
      <PdfPage pdf={pdf} page={page} zoom={zoom} name={artifact.filename} size={size} onProblem={onProblem} />
    </> : <p className={ds.statusMuted}>Opening the PDF…</p>}
  </div>;
}
