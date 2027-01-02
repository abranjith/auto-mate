// What PyPI records about a library (FEAT-123): when it first came out, and
// where its files were built. Only checked, short values leave this file.

import { Type } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { LibraryCheckUnavailableError } from '@automate/core';
import { ServiceRequest, type ServiceRequestOptions } from './service-request';

const ProjectSchema = Type.Object({ releases: Type.Record(Type.String(), Type.Array(Type.Object({ upload_time_iso_8601: Type.String() }))) });
const ProvenanceSchema = Type.Object({ attestation_bundles: Type.Array(Type.Object({ publisher: Type.Object({ kind: Type.String(), repository: Type.Optional(Type.String()) }) })) });
const REPOSITORY = /^[\w.-]+(?:\/[\w.-]+)+$/;
const HOSTS: Readonly<Record<string, string>> = { GitHub: 'github.com', GitLab: 'gitlab.com' };

export class PypiClient {
  private readonly request: ServiceRequest;
  constructor(options: ServiceRequestOptions = {}) { this.request = new ServiceRequest('PyPI', options); }

  /**
   * When a library's first file was uploaded.
   * @returns The date, null when PyPI lists no file, or undefined when it has no such library.
   * @throws LibraryCheckUnavailableError when PyPI gave no usable answer.
   */
  async firstReleasedAt(name: string, signal: AbortSignal): Promise<string | null | undefined> {
    const reply = await this.request.json(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`, signal);
    if (reply === null) return undefined;
    if (!Value.Check(ProjectSchema, reply)) throw new LibraryCheckUnavailableError('PyPI');
    const times = Object.values(reply.releases).flat().map((file) => Date.parse(file.upload_time_iso_8601)).filter(Number.isFinite);
    return times.length ? new Date(times.reduce((first, time) => Math.min(first, time))).toISOString() : null;
  }

  /**
   * Where PyPI verified that a file was built.
   * @returns Such as `github.com/owner/name`, or null when there is no record.
   * @throws LibraryCheckUnavailableError when PyPI gave no usable answer.
   */
  async builtFrom(name: string, version: string, filename: string, signal: AbortSignal): Promise<string | null> {
    const reply = await this.request.json(`https://pypi.org/integrity/${[name, version, filename].map(encodeURIComponent).join('/')}/provenance`, signal);
    if (reply === null) return null;
    if (!Value.Check(ProvenanceSchema, reply)) throw new LibraryCheckUnavailableError('PyPI');
    const publisher = reply.attestation_bundles[0]?.publisher;
    const host = publisher && HOSTS[publisher.kind];
    return host && publisher.repository && publisher.repository.length <= 180 && REPOSITORY.test(publisher.repository) ? `${host}/${publisher.repository}` : null;
  }
}
