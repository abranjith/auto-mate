// ---------------------------------------------------------------------------
// The bundled samples a person can try during setup (FEAT-116).
//
// Every value in the files is invented. The files live in
// `packages/web/public/samples/`; a test computes the expected answer from them.
// ---------------------------------------------------------------------------

/** One sample: a small invented file, a ready-made request, and the answer to expect. */
export interface Sample {
  readonly id: string;
  /** The name of the file under `/samples/`. */
  readonly filename: string;
  readonly title: string;
  readonly rowCount: number;
  readonly request: string;
  /** What a right result says, so a person can judge it. Null when there is no single number to look for. */
  readonly expected: string | null;
}

export const SAMPLES: readonly Sample[] = [
  {
    id: 'potholes',
    filename: 'potholes.csv',
    title: 'Clean up a list of pothole reports',
    rowCount: 40,
    // The date is fixed so the right answer never changes.
    request: 'Clean up this list of pothole reports: remove exact duplicates, leave out reports with no road name, and make the severity words consistent. Then list the reports that had waited more than six months for a repair on 30 June 2026, longest wait first. Give me the cleaned list and the waiting list as files, and show the waiting reports on a map colored by severity.',
    expected: 'The waiting list should have 9 reports.',
  },
  {
    id: 'shop-sales',
    filename: 'shop-sales.csv',
    title: 'Total up the sales of a small shop',
    rowCount: 60,
    request: 'Show total sales for each month as a chart, and give me a table of the total amount by category.',
    expected: null,
  },
];

/**
 * Find a sample by its id.
 *
 * @param id An id from a request, which may be unknown or absent.
 * @returns The sample, or undefined.
 * @example findSample('potholes')?.filename // 'potholes.csv'
 */
export function findSample(id: string | undefined): Sample | undefined {
  return SAMPLES.find((sample) => sample.id === id);
}
