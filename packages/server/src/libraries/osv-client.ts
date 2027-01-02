// Known problems from OSV (FEAT-123): one request for every name and version,
// then the details of each report it lists. Only an id, a rating, and whether
// a fix exists leave this file, never a report's own words.

import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { LibraryCheckUnavailableError, PROBLEM_SEVERITIES, type LibraryProblem, type ProblemSeverity } from '@automate/core';
import { ServiceRequest, type ServiceRequestOptions } from './service-request';

const BatchSchema = Type.Object({ results: Type.Array(Type.Object({ vulns: Type.Optional(Type.Array(Type.Object({ id: Type.String() }))), next_page_token: Type.Optional(Type.String()) })) });
const ReportSchema = Type.Object({
  id: Type.String(),
  withdrawn: Type.Optional(Type.String()),
  aliases: Type.Optional(Type.Array(Type.String())),
  database_specific: Type.Optional(Type.Object({ severity: Type.Optional(Type.Unknown()) })),
  affected: Type.Optional(Type.Array(Type.Object({
    package: Type.Optional(Type.Object({ name: Type.String(), ecosystem: Type.String() })),
    ranges: Type.Optional(Type.Array(Type.Object({ events: Type.Array(Type.Record(Type.String(), Type.Unknown())) }))),
  }))),
});
type Report = Static<typeof ReportSchema>;
const REPORT_ID = /^[A-Za-z0-9-]{1,60}$/;
/** Reports read for one check. A version with more than this is not worth adding. */
const MAX_REPORTS = 100;
const AT_ONCE = 8;
const isMalicious = ({ id, aliases = [] }: Report) => [id, ...aliases].some((value) => value.startsWith('MAL-'));

export interface PackageVersion { readonly name: string; readonly version: string }

export class OsvClient {
  private readonly request: ServiceRequest;
  constructor(options: ServiceRequestOptions = {}) { this.request = new ServiceRequest('OSV', options); }

  /**
   * Look up every package at once.
   * @returns Problems by library name; a library without any has an empty list.
   * @throws LibraryCheckUnavailableError when OSV gave no usable or complete answer.
   */
  async problems(packages: readonly PackageVersion[], signal: AbortSignal): Promise<Map<string, LibraryProblem[]>> {
    if (packages.length === 0) return new Map();
    const reply = await this.request.json('https://api.osv.dev/v1/querybatch', signal, { queries: packages.map(({ name, version }) => ({ package: { ecosystem: 'PyPI', name }, version })) });
    // An answer that is cut off could hide the one report that matters.
    if (!Value.Check(BatchSchema, reply) || reply.results.length !== packages.length || reply.results.some((result) => result.next_page_token)) throw new LibraryCheckUnavailableError('OSV');
    const listed = reply.results.map(({ vulns = [] }) => vulns.map(({ id }) => id));
    const reports = await this.reports([...new Set(listed.flat())], signal);
    return new Map(packages.map(({ name }, index) => [name, summarize(listed[index]!.map((id) => reports.get(id)!), name)]));
  }

  /** Read reports a few at a time. */
  private async reports(ids: readonly string[], signal: AbortSignal): Promise<Map<string, Report>> {
    if (ids.length > MAX_REPORTS || !ids.every((id) => REPORT_ID.test(id))) throw new LibraryCheckUnavailableError('OSV');
    const reports = new Map<string, Report>();
    for (let start = 0; start < ids.length; start += AT_ONCE) {
      await Promise.all(ids.slice(start, start + AT_ONCE).map(async (id) => {
        const report = await this.request.json(`https://api.osv.dev/v1/vulns/${id}`, signal);
        if (!Value.Check(ReportSchema, report)) throw new LibraryCheckUnavailableError('OSV');
        reports.set(id, report);
      }));
    }
    return reports;
  }
}

/** Keep one entry per problem. The same one is often published under several names. */
function summarize(reports: readonly Report[], name: string): LibraryProblem[] {
  const seen = new Set<string>();
  return [...reports].filter(({ withdrawn }) => !withdrawn).sort((left, right) => rank(right) - rank(left)).flatMap((report) => {
    const names = [report.id, ...(report.aliases ?? [])];
    const known = names.some((id) => seen.has(id));
    names.forEach((id) => seen.add(id));
    return known ? [] : [{ id: report.id, severity: severityOf(report), malicious: isMalicious(report), fixed: hasFix(report, name) }];
  });
}

/** Malicious reports first, then the best rated, so that the most telling copy is kept. */
const rank = (report: Report) => (isMalicious(report) ? 10 : 0) + PROBLEM_SEVERITIES.indexOf(severityOf(report));

function severityOf(report: Report): ProblemSeverity {
  const value = String(report.database_specific?.severity ?? '').toLowerCase();
  return PROBLEM_SEVERITIES.find((severity) => severity === (value === 'medium' ? 'moderate' : value)) ?? 'unknown';
}

function hasFix(report: Report, name: string): boolean {
  return (report.affected ?? []).some((affected) => affected.package?.ecosystem === 'PyPI' && affected.package.name.toLowerCase().replace(/[-_.]+/g, '-') === name && (affected.ranges ?? []).some(({ events }) => events.some((event) => typeof event.fixed === 'string')));
}
