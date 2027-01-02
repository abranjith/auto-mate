// ---------------------------------------------------------------------------
// The generated-code contract (FEAT-106 TASK-010).
//
// This is the ONLY place the code-generation instructions exist. It is
// application-authored text and enters a prompt solely as
// `assemblePromptContext`'s `application_text` source. It contains no
// absolute path: inputs and outputs are named by environment variable, and
// input files by the stored name the fixture and the real run both use.
//
// The synthetic-data sentence is load-bearing: it is the one a model most
// needs and a refactor most easily drops, so a test asserts it verbatim.
//
// The OUTPUT rules (FEAT-109) exist because of how results are shown: a
// generated report renders in a sandboxed frame with no network access, so it
// must be self-contained — Plotly inlined, images embedded as data: URIs —
// and every file must use an extension its declared type allows, never .svg.
// ---------------------------------------------------------------------------

import { ARTIFACT_TYPES } from '../contracts/generation-api';
import { ARTIFACT_TYPE_POLICY } from '../artifacts/artifact-type';
import { SCRIPT_MAX_OUTPUT_FILE_BYTES } from '../execution/runtime-limits';
import { SAFEGUARD_RULES, safeguardInstruction } from '../verification/safeguard';
import type { FileFormat } from '../contracts/upload-api';

/** One input file as the generated script will find it. */
export interface ContractInputFile {
  /** The stored filename, identical for the synthetic fixture and the real run. */
  readonly filename: string;
  readonly format: FileFormat;
  /** Worksheet names in order, for a workbook; empty for CSV. */
  readonly sheets: readonly string[];
}

export interface CodeContractContext {
  /** `win32`, `darwin`, or `linux`. */
  readonly platform: string;
  /** The Python version the environment uses, for example `3.12.4`, or null when not yet probed. */
  readonly pythonVersion: string | null;
  readonly dependencies: readonly string[];
  readonly inputFiles: readonly ContractInputFile[];
  readonly attemptLimit: number;
  readonly artifactTypes?: readonly string[];
}

/** The manifest file every run writes into `$AUTOMATE_OUTPUT_DIR`. */
export const MANIFEST_FILENAME = 'manifest.json';

/** The sentence that tells the model its test data is synthetic. Asserted verbatim by tests. */
export const SYNTHETIC_DATA_WARNING = 'The data available during testing is synthetic and shaped like the real file, so the code must not assume values it saw, only the schema it was given.';
export const AS_OF_RULE = "The run's business date is in AUTOMATE_AS_OF_DATE (YYYY-MM-DD) and the exact moment in AUTOMATE_AS_OF (ISO 8601 with offset), in the time zone AUTOMATE_TIMEZONE. Use them wherever the task needs 'today' or 'now' — never datetime.now(), date.today(), or pandas' 'now'/'today' — so the task gives the same answer when it is run again.";
export const RERUNNABLE_TESTS_RULE = 'Tests must compute the results they expect from the input they read, never from literal values in the sample rows, so this task can be checked again against another file.';

export const HEADINGS_RULE = "Column names in the file description are tidied. When a column shows 'heading in file', that is the exact text in the file. Strip spaces and tabs around column headings right after reading a file, before using any column by name, even when none is shown. When it shows heading in file=\"\", that column has no heading at all: pandas calls it 'Unnamed: N', counting columns from 0, so select it by position instead of by name. When headings repeat, pandas renames the later ones 'name.1', 'name.2'.";
export const DECIMAL_COMMA_RULE = "When a column has the note decimal_comma_numbers, its numbers are written with a comma, as in 3,50, and reading the file leaves them as text. Convert that column explicitly, treating '.' as the thousands separator and ',' as the decimal point, and declare it as a string input column. When the note says readings=decimal|thousands, a value such as 1,234 could mean 1234 or 1.234: ask the person which one is right before converting.";

/** Asks the script for its own account (FEAT-117). Its counts must come from the real run, not from the test data. */
export const SCRIPT_ACCOUNT_RULE = `Also write "notes" in ${MANIFEST_FILENAME}, beside "artifacts": a list of plain-English sentences saying what the script did to the data. Write one sentence for each kind of row it leaves out and each kind of value it changes, with a count the script works out while it runs, for example "Left out 3 rows with no amount." Never write a count you saw in the test data. Write an empty list when it leaves out and changes nothing.`;

/** Settings a person can change on a later run without an AI (FEAT-121). The absent case matters: `run_tests` runs before anything is declared. */
export const SETTINGS_RULE = 'A setting is a value the request states that the person may want to change the next time they run this, such as the 6 in "older than 6 months". Declare each one in declaredSettings when you call finalize_script, with the value they asked for as its default. Never make a setting of a column name, a file name, or a business rule, and declare none when the request states no such value. The script reads them from the environment variable AUTOMATE_SETTINGS, a JSON object such as {"months": 6}, and uses its own default for a setting when the variable or that key is absent. Test each setting with a value other than its default by setting AUTOMATE_SETTINGS inside the test.';

/** How to draw a map (FEAT-122). Plotly's own maps load their background from the internet, so they come out empty here. */
export const MAP_RULE = "To show places on a map, use the app's map helper: `from automate_map import write_point_map`, then `write_point_map(frame, lat=..., lon=..., path=..., color=..., label=..., title=...)`, where `path` is an .html file in AUTOMATE_OUTPUT_DIR and the others name columns. Declare the file as plotly-html. Color by the column the person named; if they named none, choose the one that best fits the request and say which in your summary. Never use Plotly's own maps (scatter_map, scatter_mapbox, scatter_geo, density_map, choropleth, or their graph_objects forms): they load their background from the internet and show empty here. A map needs latitude and longitude in the file. Never look up, guess, or write in coordinates for an address, city, or other place name. When the file has none, leave the map out, do the rest of the request, and say so in your summary.";

/** When code may use more than its files (FEAT-123). The person approves the list, so a shorter one is easier to say yes to. */
export const ACCESS_CONTRACT_RULE = 'Prefer the attached files and the installed packages. Use a website, another folder, or another program only when the request needs it: the person sees each one, with what the code does with it, before they approve the run. Put every such use in a small function of its own that tests can replace, give every web request a timeout, and check its status. The network, other programs, and other folders are switched off while tests run, so replace those functions with pretend replies. When a site needs a password or key, leave that part out and say so in your summary: never ask for one, and never write one in the code.';

/** What the application will not run (FEAT-118), built from the same instructions a blocked `run_tests` returns. */
export const SAFEGUARD_CONTRACT_RULE = [ACCESS_CONTRACT_RULE, '   Auto-Mate reads the script, its helper files, and the tests as you write them, and will not run code that breaks one of these rules. write_script and write_test return the problems they find and use no test run. A blocked run_tests uses one:', ...SAFEGUARD_RULES.map((rule) => `   - ${safeguardInstruction(rule)}`)].join('\n');

/** When another library may be added (FEAT-123). Fewer requests mean fewer questions, and less code nobody here has read. */
export const LIBRARY_RULE = 'Prefer these. Only when the task cannot reasonably be done with them, call request_library with the exact PyPI name before you write code that imports it, and never install anything from code. The person may say no; then find another way.';

const PLATFORM_NAMES: Readonly<Record<string, string>> = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };

/** Each type with the extensions it may use, for example `image (.png, .jpg, .jpeg, .webp, .gif)`. */
function describeExtensions(): string {
  return ARTIFACT_TYPES.map((type) => `${type} (${ARTIFACT_TYPE_POLICY[type].extensions.join(', ')})`).join('; ');
}

/**
 * The output rules the rendering of results depends on (FEAT-109). Application
 * text; documented verbatim in the results docs, and a test ties the two.
 */
export const OUTPUT_CONTRACT_RULES: readonly string[] = Object.freeze([
  `Declare every output file in the manifest with one of the types above, and give it an extension that type allows: ${describeExtensions()}. Never write .svg files.`,
  "Write self-contained files. Results are shown in a sealed frame with no network access, so a Plotly figure must be written with write_html and include_plotlyjs=True, never 'cdn', or the chart renders empty; and an HTML report must embed its images as data: URIs rather than refer to other files, because a downloaded report travels alone.",
  // The preview frame cannot run Plotly's regl-based WebGL charts. Found in the real frame with plotly 7.1.0: these
  // four fail, 3D charts do not, and panning drawn points starts to stutter above about 10,000.
  "Make charts with Plotly's SVG drawing, or the preview shows an error in place of the chart: pass render_mode='svg' to plotly.express functions that take it (px.scatter, px.line, px.scatter_polar, and px.line_polar switch to WebGL above 1,000 rows), and use go.Scatter and go.Scatterpolar, never go.Scattergl or go.Scatterpolargl. Instead of a scatter matrix (px.scatter_matrix, go.Splom) draw a grid of go.Scatter subplots, and instead of parallel coordinates (px.parallel_coordinates, go.Parcoords) draw go.Scatter lines, one per row. When a chart would draw more than 10,000 points, draw an even sample of at most 10,000 and say so in the chart's title; its csv still holds every row.",
  `Keep every output file under ${Math.floor(SCRIPT_MAX_OUTPUT_FILE_BYTES / 1_048_576)} MB.`,
  'When you draw a chart, also write the numbers behind it as a csv, so they are available as data.',
  'Only this Python script is run: shell scripts are not executed, and a generated report cannot reach the network when it is shown.',
]);

function describeInputs(files: readonly ContractInputFile[]): string {
  if (files.length === 0) return '- There are no input files.';
  return files.map((file) => `- \`${file.filename}\` (${file.format.toUpperCase()}${file.sheets.length ? `; sheets in order: ${file.sheets.map((sheet) => `"${sheet}"`).join(', ')}` : ''})`).join('\n');
}

/**
 * Render the instructions every generated script and its tests must follow.
 *
 * @param context Platform, Python, dependency set, input files, and the attempt limit.
 * @returns Deterministic application text; identical input yields identical output.
 * @example renderCodeContract({ platform: 'linux', pythonVersion: '3.12.4', dependencies: ['pandas'], inputFiles: [], attemptLimit: 3 })
 */
export function renderCodeContract(context: CodeContractContext): string {
  const types = (context.artifactTypes ?? ARTIFACT_TYPES).join(', ');
  return [
    'CODE CONTRACT — follow every rule below.',
    `1. Write Python only${context.pythonVersion ? ` (Python ${context.pythonVersion})` : ''} for ${PLATFORM_NAMES[context.platform] ?? context.platform}. Use only the standard library and these installed packages: ${context.dependencies.join(', ')}. ${LIBRARY_RULE} Do not write shell scripts. Rule 11 says when the code may use anything besides the input files.`,
    '2. Read inputs from the directory in the environment variable AUTOMATE_INPUT_DIR, joined with these exact filenames. Read the attached files from nowhere else:',
    describeInputs(context.inputFiles),
    `3. Write every output file into the directory in the environment variable AUTOMATE_OUTPUT_DIR, and write ${MANIFEST_FILENAME} there too, declaring every output: {"artifacts": [{"filename": "...", "type": "...", "title": "...", "description": "..."}]}. "filename" is a plain file name with no directory. "type" is one of: ${types}.`,
    ...OUTPUT_CONTRACT_RULES.map((rule) => `   - ${rule}`),
    '4. Put the work in a script (usually main.py), in a main() function behind `if __name__ == "__main__":`. Write pytest tests with write_test that import main from the script and call it against the files in AUTOMATE_INPUT_DIR, then call run_tests. Never start the script as a separate program. To test a missing file, use a name inside tmp_path.',
    `5. You have ${context.attemptLimit} test run${context.attemptLimit === 1 ? '' : 's'}. Each run_tests call uses one; failures come back filtered, with unrecognized lines withheld. When run_tests refuses, or the tests pass, call finalize_script once with the entrypoint, a plain-English summary, the input columns the script needs, every declared output, in assumptions each choice you made that the request and the files did not settle, in plain English ([] when there were none), and in access why the script needs each website, other folder, and other program it uses ([] when it uses none). Then stop.`,
    `6. ${SYNTHETIC_DATA_WARNING}`,
    `7. ${AS_OF_RULE}`,
    `8. ${RERUNNABLE_TESTS_RULE}`,
    `9. ${HEADINGS_RULE}`,
    `10. ${DECIMAL_COMMA_RULE}`,
    `11. ${SAFEGUARD_CONTRACT_RULE}`,
    `12. ${SCRIPT_ACCOUNT_RULE}`,
    `13. ${SETTINGS_RULE}`,
    `14. ${MAP_RULE}`,
  ].join('\n');
}
