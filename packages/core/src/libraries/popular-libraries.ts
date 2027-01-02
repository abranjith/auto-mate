// ---------------------------------------------------------------------------
// Well-known libraries that are added without a question (FEAT-123).
//
// The four checks still run for each of them, and the approval still names
// them: a good library can have a bad release. This list only spares the
// person a question they would always answer the same way.
//
// A person reviews every change, and it ships with a release of the
// application. Names are exact: one that only looks like a name here is asked
// about like any other. Leave out libraries whose purpose is to control a
// browser, a computer, or another program.
// ---------------------------------------------------------------------------

/** Exact, normalized PyPI names. */
export const POPULAR_LIBRARIES: readonly string[] = [
  // Numbers and tables
  'duckdb', 'geopandas', 'networkx', 'polars', 'pyarrow', 'pyproj', 'scikit-learn', 'scipy', 'shapely', 'sqlalchemy', 'statsmodels', 'sympy',
  // Charts
  'altair', 'bokeh', 'folium', 'seaborn', 'wordcloud',
  // Documents and other files
  'chardet', 'docxtpl', 'feedparser', 'fpdf2', 'html5lib', 'icalendar', 'markdown', 'pdfplumber', 'pymupdf', 'pypdf', 'python-docx', 'python-pptx', 'pyxlsb', 'pyyaml', 'reportlab', 'xlrd', 'xmltodict',
  // Pictures
  'imageio', 'opencv-python-headless', 'pillow', 'qrcode', 'scikit-image',
  // Websites
  'aiohttp', 'httpx',
  // Words, dates, and units
  'arrow', 'babel', 'faker', 'holidays', 'nltk', 'num2words', 'pendulum', 'phonenumbers', 'pint', 'pycountry', 'rapidfuzz', 'tabulate', 'textblob', 'tqdm', 'unidecode',
];

const POPULAR = new Set(POPULAR_LIBRARIES);

/**
 * Whether a library is added without asking the person.
 * @param name A normalized library name.
 * @returns True only for an exact name on the list.
 * @example isPopularLibrary('scipy') // true
 */
export function isPopularLibrary(name: string): boolean {
  return POPULAR.has(name);
}
