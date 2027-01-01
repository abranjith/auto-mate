import { describeColumnType, selectorLabel, type TemplateDetailResponse } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { UntrustedText } from '../shared/untrusted-text';

type Revision = TemplateDetailResponse['currentRevision'];
type Input = Revision['inputs'][number];

const requiredColumns = (table: Input['tables'][number]) => table.columns.filter((column) => column.required);
const inWords = new Intl.ListFormat('en', { type: 'conjunction' });

/** One line a file: its kind, the file it was made with, and the columns it needs. */
export function Expects({ inputs }: { inputs: readonly Input[] }) {
  return <ul className={ds.lineList}>{inputs.map((input) => <li key={input.position}>One {input.format === 'xlsx' ? 'Excel workbook' : 'CSV file'}{input.tables.map((table, index) => { const columns = requiredColumns(table); return <span key={index}>{index ? '; ' : table.selector.kind === 'only' ? ' ' : ': '}{table.selector.kind === 'only' ? '' : `sheet “${selectorLabel(table.selector)}” `}{columns.length ? <>with the {columns.length === 1 ? 'column' : 'columns'} <UntrustedText value={inWords.format(columns.map((column) => column.name))} /></> : 'with any columns'}</span>; })}<span className={ds.source}>Made with {input.label}</span></li>)}</ul>;
}

/** What each run produces. */
export function Makes({ outputs }: { outputs: Revision['declaredOutputs'] }) {
  return <ul className={ds.lineList}>{outputs.map((output) => <li key={output.filename}><UntrustedText value={output.title} /><span className={ds.source}>{output.filename}</span></li>)}</ul>;
}

function ColumnTable({ input, table, index }: { input: Input; table: Input['tables'][number]; index: number }) {
  return <div className={ds.stackTight}><p className={ds.fieldLabel}>{input.label}, {selectorLabel(table.selector)}</p>
    <div className={ds.tableScroll} role="region" aria-label={`Columns needed in ${input.label}${input.tables.length > 1 ? `, table ${index + 1}` : ''}`} tabIndex={0}><table className={ds.contractTable}><thead><tr><th>Required column</th><th>Type</th></tr></thead><tbody>{requiredColumns(table).map((column) => <tr key={column.position}><td>{column.name}</td><td>{describeColumnType(column.declaredType ?? column.sourceType)}</td></tr>)}</tbody></table></div></div>;
}

/** What only some people need: column types, remembered answers, and where the code was checked. */
export function MoreAboutSavedTask({ revision }: { revision: Revision }) {
  const choices = [...revision.rules, ...revision.notes];
  return <details><summary className={ds.foldSummary}>More about this saved task</summary><div className={ds.moreBody}>
    <section className={ds.stackTight}><h2 className={ds.subheading}>Columns it needs</h2>{revision.inputs.flatMap((input) => input.tables.map((table, index) => <ColumnTable key={`${input.position}-${index}`} input={input} table={table} index={index} />))}</section>
    <section className={ds.stackTight}><h2 className={ds.subheading}>Choices it remembers</h2>{choices.length ? <ul className={ds.ruleList}>{choices.map((choice, index) => <li key={index}>{choice.question}: {choice.answer}</li>)}</ul> : <p>No remembered choices.</p>}</section>
    <section className={ds.stackTight}><h2 className={ds.subheading}>Checked on</h2><p>{revision.runtimeLine}</p>{revision.readsWallClock.length ? <p className={ds.keepsNote}>This code reads the computer clock at {revision.readsWallClock.map((item) => `${item.path}:${item.line}`).join(', ')}. Choosing an as-of date may not control that read.</p> : null}</section>
  </div></details>;
}
