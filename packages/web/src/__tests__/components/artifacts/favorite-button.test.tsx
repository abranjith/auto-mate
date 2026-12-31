import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useQuery, type InfiniteData } from '@tanstack/react-query';
import type { ArtifactListResponse, ArtifactView, ResultsPage } from '@automate/core';
import { FavoriteButton } from '../../../components/artifacts/favorite-button';
import { Failure, fakeApi, renderWithClient, type Handler } from '../../support/fake-api';
import { HOSTILE, artifact, list } from './artifact-fixtures';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const PATH = '/artifacts/1/favorite';
const saved: Handler = (body) => ({ id: 1, ...(body as object) });
/** The button over a run's cached outputs, as the run page has it. */
function mount(handler: Handler, view: ArtifactView = artifact()) {
  const api = fakeApi({ [`PUT ${PATH}`]: handler });
  function Harness() {
    const { data } = useQuery<ArtifactListResponse>({ queryKey: ['artifacts', 2, 1, 1], queryFn: () => list([view]), staleTime: Infinity });
    return data ? <FavoriteButton artifact={data.artifacts[0]!} /> : null;
  }
  return { api, ...renderWithClient(<Harness />, { strict: true }) };
}
const star = (name = 'Favorite: Totals') => screen.findByRole('button', { name });
const pressed = async () => (await star()).getAttribute('aria-pressed');

describe('FavoriteButton', () => {
  it('sends one request for a double click, and is not pressed until the server answers', async () => {
    const { api } = mount(saved); const button = await star();
    await api.whileUnanswered(async () => { await userEvent.dblClick(button); expect(await pressed()).toBe('false'); });
    await waitFor(async () => expect(await pressed()).toBe('true'));
    expect(api.calls).toEqual([{ method: 'PUT', path: PATH, body: { favorite: true } }]);
    await userEvent.click(button);
    await waitFor(async () => expect(await pressed()).toBe('false'));
    expect(api.last(PATH)?.body).toEqual({ favorite: false });
  });

  it('keeps the old state on a failure, says why, and allows another try', async () => {
    const { api } = mount(() => new Failure(500, 'REPOSITORY_ERROR', 'The favorite could not be saved.')); const button = await star();
    await userEvent.click(button);
    expect((await screen.findByRole('alert')).textContent).toBe('The favorite could not be saved.');
    expect(await pressed()).toBe('false');
    api.table[`PUT ${PATH}`] = saved;
    await userEvent.click(button);
    await waitFor(async () => expect(await pressed()).toBe('true'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('changes that output, and no other, in every list on screen, and refreshes its task', async () => {
    const { client } = mount(saved);
    const item = (id: number) => ({ artifact: artifact({ id }), task: { id: 3, name: 'T' }, run: { id: 2, runNumber: 1, status: 'completed' as const, errorCode: null } });
    client.setQueryData<InfiniteData<ResultsPage>>(['results', {}], { pages: [{ items: [item(9)], nextCursor: '9', hasMore: true }, { items: [item(1)], nextCursor: null, hasMore: false }], pageParams: [undefined, '9'] });
    client.setQueryData(['artifacts', 2], list([artifact(), artifact({ id: 9 })]));
    client.setQueryData(['task', '3'], {});
    await userEvent.click(await star());
    await waitFor(async () => expect(await pressed()).toBe('true'));
    expect(client.getQueryData<InfiniteData<ResultsPage>>(['results', {}])?.pages.map((page) => page.items[0]!.artifact.favorite)).toEqual([false, true]);
    expect(client.getQueryData<ArtifactListResponse>(['artifacts', 2])?.artifacts.map((entry) => entry.favorite)).toEqual([true, false]);
    for (const key of [['results', {}], ['task', '3']]) expect(client.getQueryState(key)?.isInvalidated, String(key[0])).toBe(true);
  });

  it('is named by the filename without a title, and shows no hostile name as markup', async () => {
    mount(saved, artifact({ title: null })); expect(await star('Favorite: totals.csv')).toBeTruthy(); cleanup();
    const { container } = mount(saved, artifact({ title: HOSTILE[1] }));
    expect(await star(`Favorite: ${HOSTILE[1]}`)).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
  });
});
