import { describe, expect, it } from 'vitest';
import { MANIFEST_FILENAME, MAP_RULE, OUTPUT_CONTRACT_RULES, SETTINGS_RULE, SYNTHETIC_DATA_WARNING, renderCodeContract, type CodeContractContext } from '../../generation/code-contract';
import { SAFEGUARD_RULES, safeguardInstruction } from '../../verification/safeguard';
import { ARTIFACT_TYPES } from '../../contracts/generation-api';

const DEPENDENCIES = ['pandas', 'openpyxl', 'plotly', 'pytest'];
const context: CodeContractContext = { platform: 'win32', pythonVersion: '3.12.4', dependencies: DEPENDENCIES, inputFiles: [{ filename: '7-sales.csv', format: 'csv', sheets: [] }, { filename: '8-book.xlsx', format: 'xlsx', sheets: ['Orders', 'Regions'] }], attemptLimit: 3 };

describe('renderCodeContract', () => {
  it('is deterministic', () => {
    expect(renderCodeContract(context)).toBe(renderCodeContract({ ...context, inputFiles: [...context.inputFiles] }));
  });

  it('names every dependency, the platform, the Python version, and forbids installs, the network, and shell', () => {
    const text = renderCodeContract(context);
    for (const name of DEPENDENCIES) expect(text).toContain(name);
    expect(text).toContain('Python 3.12.4');
    expect(text).toContain('for Windows');
    expect(text).toMatch(/Do not install packages, do not use the network, and do not write shell scripts\./);
  });

  it('states the synthetic-data warning verbatim — the sentence a refactor most easily drops', () => {
    expect(SYNTHETIC_DATA_WARNING).toBe('The data available during testing is synthetic and shaped like the real file, so the code must not assume values it saw, only the schema it was given.');
    expect(renderCodeContract(context)).toContain(SYNTHETIC_DATA_WARNING);
  });

  it('names inputs by environment variable and stored filename, and the manifest with every artifact type', () => {
    const text = renderCodeContract(context);
    expect(text).toContain('AUTOMATE_INPUT_DIR');
    expect(text).toContain('AUTOMATE_OUTPUT_DIR');
    expect(text).toContain('`7-sales.csv` (CSV)');
    expect(text).toContain('`8-book.xlsx` (XLSX; sheets in order: "Orders", "Regions")');
    expect(text).toContain(MANIFEST_FILENAME);
    for (const type of ARTIFACT_TYPES) expect(text).toContain(type);
    expect(text).toContain("include_plotlyjs=True, never 'cdn'");
  });

  it('explains blank and repeated headings the way pandas reads them', () => {
    const text = renderCodeContract(context);
    expect(text).toContain('heading in file=""');
    expect(text).toMatch(/Unnamed: N/);
    expect(text).toMatch(/name\.1/);
  });

  it('tells the agent to convert decimal commas explicitly and to ask when both readings fit', () => {
    const text = renderCodeContract(context);
    expect(text).toMatch(/decimal_comma_numbers/);
    expect(text).toMatch(/readings=decimal\|thousands/);
  });

  it('asks for the script\'s own account, counted while it runs, and an empty list when there is nothing to say', () => {
    const rule = renderCodeContract(context).split('\n').find((line) => line.startsWith('12. '));
    expect(rule).toContain('"notes"');
    expect(rule).toContain('works out while it runs');
    expect(rule).toContain('Never write a count you saw in the test data.');
    expect(rule).toContain('Write an empty list');
  });

  it('asks for settings only where the request states a value, read with a default and tested with another value', () => {
    const rule = renderCodeContract(context).split('\n').find((line) => line.startsWith('13. '));
    expect(rule).toBe(`13. ${SETTINGS_RULE}`);
    for (const part of ['declaredSettings', 'AUTOMATE_SETTINGS', 'uses its own default', 'Never make a setting of a column name, a file name, or a business rule', 'a value other than its default']) expect(rule).toContain(part);
  });

  it('sends maps to the helper, rules out the ones that need the internet, and forbids invented coordinates', () => {
    const text = renderCodeContract(context);
    expect(text.split('\n').filter((line) => line === `14. ${MAP_RULE}`)).toHaveLength(1);
    expect(text.split(MAP_RULE)).toHaveLength(2);
    for (const part of ['from automate_map import write_point_map', 'Declare the file as plotly-html', 'scatter_map', 'scatter_mapbox', 'scatter_geo', 'density_map', 'choropleth', 'Never look up, guess, or write in coordinates', 'leave the map out']) expect(MAP_RULE).toContain(part);
    expect(OUTPUT_CONTRACT_RULES).toHaveLength(6);
    expect(text.match(/cdn/gi)).toHaveLength(1);
  });

  it('states the attempt budget and what to do when it is spent', () => {
    expect(renderCodeContract(context)).toContain('You have 3 test runs.');
    expect(renderCodeContract({ ...context, attemptLimit: 1 })).toContain('You have 1 test run.');
    expect(renderCodeContract(context)).toContain('When run_tests refuses, or the tests pass, call finalize_script once');
  });

  it('states every safeguard rule in the words a blocked test run uses, and how to test without another program', () => {
    const text = renderCodeContract(context);
    for (const rule of SAFEGUARD_RULES) expect(text, rule).toContain(safeguardInstruction(rule));
    expect(text).toContain('will not run code that breaks one of these rules');
    expect(text).toContain('in a main() function behind `if __name__ == "__main__":`');
    expect(text).toContain('Never start the script as a separate program.');
    expect(text).toContain('To test a missing file, use a name inside tmp_path.');
  });

  it('contains no absolute filesystem path', () => {
    const text = renderCodeContract(context);
    expect(text).not.toMatch(/[A-Za-z]:\\|(?:^|\s)\/(?:home|Users|tmp|var|etc)\//);
  });

  it('degrades sensibly with no inputs and no probed Python', () => {
    const text = renderCodeContract({ ...context, inputFiles: [], pythonVersion: null, platform: 'plan9' });
    expect(text).toContain('There are no input files.');
    expect(text).toContain('Write Python only for plan9.');
  });
});
