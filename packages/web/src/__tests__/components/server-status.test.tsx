import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { SERVER_UNREACHABLE } from '../../api/api-client';
import { ServerStatus } from '../../components/server-status';
import { useHealth } from '../../api/health-query';

vi.mock('../../api/health-query', () => ({ useHealth: vi.fn() }));
const answer = (health: object) => vi.mocked(useHealth).mockReturnValue({ data: undefined, isError: false, isPending: false, ...health } as unknown as ReturnType<typeof useHealth>);
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it.each([
  ['healthy', { data: { status: 'ok', database: { connected: true, schemaVersion: '1' } } }],
  ['not known yet', { isPending: true }],
])('shows nothing while the server is %s', (_name, health) => {
  answer(health);
  expect(render(<ServerStatus />).container.textContent).toBe('');
});

it.each([
  ['its data cannot be read', { data: { status: 'degraded' } }, 'Auto-Mate cannot read its saved data. Close it and start it again.'],
  ['it does not answer', { isError: true }, SERVER_UNREACHABLE],
  ['it stopped after it had answered', { data: { status: 'ok' }, isError: true }, SERVER_UNREACHABLE],
])('says so when %s', (_name, health, message) => {
  answer(health);
  render(<ServerStatus />);
  expect(screen.getByRole('alert').textContent).toBe(message);
});
