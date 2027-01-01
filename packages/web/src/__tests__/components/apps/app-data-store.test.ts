// FEAT-125 TASK-006: where an app's data comes from and goes to.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NO_DATA, savedStore, savingAllowed, trialStore } from '../../../components/apps/app-data-store';
import { Failure, fakeApi, type Handler } from '../../support/fake-api';
import { AT, setBrowser } from './app-fixtures';

afterEach(() => { vi.unstubAllGlobals(); setBrowser(); });
const stored = (value: unknown, revision = 7): Handler => () => ({ value, revision, updatedAt: AT });
const saving = (): Handler => { let revision = 7; return () => ({ revision: (revision += 1), updatedAt: AT }); };

describe('savedStore', () => {
  it('reads once, follows each save with the next, and gives back the newest value', async () => {
    const api = fakeApi({ 'GET /apps/5/data': stored({ items: [1] }), 'PUT /apps/5/data': saving() });
    const store = savedStore(5);
    expect(await store.load()).toEqual({ items: [1] });
    expect(await store.save('a')).toEqual({ ok: true });
    expect(await store.save('b')).toEqual({ ok: true });
    expect(await store.load()).toBe('b');
    expect(api.count('GET', '/apps/5/data')).toBe(1);
    expect(api.calls.filter(({ method }) => method === 'PUT').map(({ body }) => body)).toEqual([{ value: 'a', expectedRevision: 7 }, { value: 'b', expectedRevision: 8 }]);
  });

  it('reads before a save that comes first', async () => {
    const api = fakeApi({ 'GET /apps/5/data': stored(null, 3), 'PUT /apps/5/data': saving() });
    await savedStore(5).save('a');
    expect(api.last('/apps/5/data')?.body).toEqual({ value: 'a', expectedRevision: 3 });
  });

  it('never saves over data it could not read', async () => {
    const api = fakeApi({ 'GET /apps/5/data': () => new Failure(500, 'INTERNAL_ERROR', 'No.'), 'PUT /apps/5/data': saving() });
    const store = savedStore(5);
    await expect(store.load()).rejects.toThrow('No.');
    expect(await store.save(null)).toEqual({ ok: false, reason: 'failed' });
    expect(api.count('PUT', '/apps/5/data')).toBe(0);
  });

  it('stops saving after a conflict', async () => {
    const api = fakeApi({ 'GET /apps/5/data': stored(null), 'PUT /apps/5/data': () => new Failure(409, 'MINI_APP_DATA_CONFLICT', 'Changed.') });
    const store = savedStore(5);
    for (let count = 0; count < 2; count += 1) expect(await store.save(1)).toEqual({ ok: false, reason: 'conflict' });
    expect(api.count('PUT', '/apps/5/data')).toBe(1);
  });

  it.each([[413, 'MINI_APP_DATA_TOO_LARGE', 'too_large'], [500, 'INTERNAL_ERROR', 'failed']])('takes a later save after %i', async (status, code, reason) => {
    const api = fakeApi({ 'GET /apps/5/data': stored(null), 'PUT /apps/5/data': () => new Failure(status, code, 'No.') });
    const store = savedStore(5);
    expect(await store.save(1)).toEqual({ ok: false, reason });
    api.table['PUT /apps/5/data'] = saving();
    expect(await store.save(2)).toEqual({ ok: true });
  });
});

describe('the other stores', () => {
  it('keeps a trial in memory, from nothing or from a copy', async () => {
    expect(await trialStore().load()).toBeNull();
    const copy = vi.fn(async () => 'real');
    const store = trialStore(copy);
    expect([await store.load(), await store.load()]).toEqual(['real', 'real']);
    expect(copy).toHaveBeenCalledOnce();
    expect(await store.save('tried')).toEqual({ ok: true });
    expect(await store.load()).toBe('tried');
  });
  it('asks for nothing where saving is off', async () => {
    const api = fakeApi({});
    expect(await NO_DATA.load()).toBeNull();
    expect(await NO_DATA.save(1)).toEqual({ ok: false, reason: 'unavailable' });
    expect(api.calls).toEqual([]);
  });
  it.each([['Google Chrome', '159', true], ['Microsoft Edge', '160', true], ['Google Chrome', '158', false], ['Brave', '159', false], [undefined, '', false]])('decides for %s %s: %s', (brand, number, allowed) => {
    setBrowser(brand, number);
    expect(savingAllowed()).toBe(allowed);
  });
});
