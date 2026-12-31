import { expect, it } from 'vitest';
import { getInstallationId } from '../../config/installation-id';

it('creates one random id and keeps it', () => {
  const values = new Map<string, string>();
  const meta = { get: (key: string) => values.get(key), set: (key: string, value: string) => { values.set(key, value); } } as unknown as Parameters<typeof getInstallationId>[0];
  const id = getInstallationId(meta);
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  expect(getInstallationId(meta)).toBe(id);
  values.clear();
  expect(getInstallationId(meta)).not.toBe(id);
});
