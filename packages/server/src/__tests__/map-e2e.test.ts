// FEAT-122 end to end, with a scripted agent and scripted Python: what the
// review says about coordinates, and code that uses the map helper on its way
// through writing, sealing, checking, and a saved task's next run.
import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { canonicalStringify } from '@automate/core';
import { createGenerationHarness, type GenerationHarness } from './support/generation-harness';
import { acceptedHarness, reuseServices, stageSimilar } from './support/reuse-harness';
import { stageProfiledUpload } from './support/generation-fixtures';
import type { VerificationHarness } from './support/verification-harness';

const harnesses: (GenerationHarness | VerificationHarness)[] = [];
afterEach(async () => { await Promise.all(harnesses.splice(0).map((h) => h.dispose())); });

const LOCATED = 'road,latitude,longitude\nElm Road,51.49,-2.52\nMill Lane,51.51,-2.47\n';
const ADDRESSES = 'road,town\nElm Road,Invented\nMill Lane,Imagined\n';
const MAP_SCRIPT = `import os
from pathlib import Path

import pandas as pd
from automate_map import write_point_map

def main():
    frame = pd.read_csv(Path(os.environ["AUTOMATE_INPUT_DIR"]) / "INPUT")
    write_point_map(frame, lat="latitude", lon="longitude", path=Path(os.environ["AUTOMATE_OUTPUT_DIR"]) / "map.html")

if __name__ == "__main__":
    main()
`;

describe('coordinates in the disclosure review', () => {
  it('reports them from any of the files, and keeps them out of the consent digest', async () => {
    const h = await createGenerationHarness({ files: [] });
    harnesses.push(h);
    const stage = (name: string, text: string) => stageProfiledUpload(h.store.connection, h.store.paths, { name, bytes: Buffer.from(text), format: 'csv' });
    const located = await stage('located.csv', LOCATED);
    const addresses = await stage('addresses.csv', ADDRESSES);
    expect(h.disclosure.buildPreview([located.id]).hasCoordinates).toBe(true);
    expect(h.disclosure.buildPreview([addresses.id]).hasCoordinates).toBe(false);
    const both = h.disclosure.buildPreview([addresses.id, located.id]);
    expect(both.hasCoordinates).toBe(true);
    const { text, uploadIds, provider, model } = both;
    expect(both.digest).toBe(createHash('sha256').update(canonicalStringify({ text, uploadIds, provider, model })).digest('hex'));
  });
});

describe('code that uses the map helper', () => {
  it('is written, sealed, and checked, then runs again from a saved task without an AI session', async () => {
    const h = await acceptedHarness({ script: MAP_SCRIPT });
    harnesses.push(h);
    const final = h.repos.versions.findFinal(h.execution.id)!;
    expect(h.repos.versions.listFiles([final.id]).find(({ path }) => path === 'main.py')?.content).toContain('from automate_map import write_point_map');
    const s = reuseServices(h);
    const { template } = s.save.save(h.execution.id, { name: 'Map of reports' });
    const upload = await stageSimilar(h);
    const checked = s.compatibility.checkStaged(template.id, { uploadIds: [upload.id] });
    const sessions = h.provider.sessions.length;
    const { execution } = s.runs.start(template.id, { uploadIds: [upload.id], compatibilityDigest: checked.digest, asOf: checked.asOf });
    await h.settledPhases(execution.id);
    expect(h.repos.executions.getById(execution.id)?.status).toBe('awaiting_approval');
    expect(h.provider.sessions).toHaveLength(sessions);
  });
});
