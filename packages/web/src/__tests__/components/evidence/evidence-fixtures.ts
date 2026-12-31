// Shared FEAT-117 web test data. A plain module, not a test file.
import type { EvidenceInput, EvidenceOutput, EvidenceTable, ResultEvidence } from '@automate/core';

export const input = (over: Partial<EvidenceInput> = {}): EvidenceInput => ({ label: 'sales.csv', sheetName: null, isHidden: false, rowCount: 10, rowCountExact: true, columnCount: 2, ...over });
export const table = (over: Partial<EvidenceTable> = {}): EvidenceTable => ({ sheetName: null, rowCount: 8, rowCountExact: true, columnCount: 3, headings: 'detected', columns: { added: { count: 1, names: ['days_waiting'] }, removed: { count: 0, names: [] } }, ...over });
export const output = (over: Partial<EvidenceOutput> = {}): EvidenceOutput => ({ artifactId: 1, filename: 'totals.csv', state: 'measured', tables: [table()], ...over });
export const evidence = (over: Partial<ResultEvidence> = {}, outputs: EvidenceOutput[] = [output()], inputs: EvidenceInput[] = [input()]): ResultEvidence => ({ status: 'measured', reason: null, facts: { version: 1, inputs, outputs }, ...over });
