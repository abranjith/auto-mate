// A CSV or workbook output in the shared table viewer (FEAT-109, FEAT-124).
// When the registrar counted formula-like cells, one line says how many and that
// Excel will treat them as formulas — the application states it and never
// rewrites the file.

import { useCallback } from 'react';
import type { ArtifactView } from '@automate/core';
import { getTablePage, type TableQuery } from '../../api/artifact-queries';
import { TableViewer, type ViewerSize } from './table-viewer';

/** The formula notice: information, not protection. The count covers the first stored sheet only. */
export function formulaNotice(artifact: Pick<ArtifactView, 'contentScan'>): string | null {
  const scan = artifact.contentScan;
  if (!scan || scan.formulaCellCount === 0) return null;
  const cells = `${scan.formulaCellCount.toLocaleString('en-US')} cell${scan.formulaCellCount === 1 ? '' : 's'}`;
  const where = scan.rowsAreCapped ? ` in the first ${scan.scannedRows.toLocaleString('en-US')} rows` : '';
  return `${cells}${where} start with =, +, -, or @. Excel will treat ${scan.formulaCellCount === 1 ? 'it' : 'them'} as formulas when you open the file. ${scan.formulaCellCount === 1 ? 'It is' : 'They are'} shown here as plain text, and the file itself has not been changed.`;
}

/** A table output, with the formula notice above it. */
export function ArtifactTable({ artifact, pageSize, size = 'card', load = getTablePage }: { artifact: ArtifactView; pageSize?: number; size?: ViewerSize; load?: typeof getTablePage }) {
  const loadPage = useCallback((query: TableQuery, signal: AbortSignal) => load(artifact.id, query, signal), [artifact.id, load]);
  return <TableViewer label={artifact.title || artifact.filename} load={loadPage} notice={formulaNotice(artifact)} size={size} {...(pageSize === undefined ? {} : { pageSize })} />;
}
