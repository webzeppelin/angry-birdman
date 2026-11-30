import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import NonplayerManagement from '../../../src/components/battles/NonplayerManagement';
import { renderWithQuery } from '../../utils/test-utils';

const roster = {
  players: [
    { playerId: 1, playerName: 'Alice', active: true, reserved: true, joinedDate: '2025-01-01' },
    {
      playerId: 2,
      playerName: 'New Reserve',
      active: true,
      reserved: true,
      joinedDate: '2026-11-01',
    },
    { playerId: 3, playerName: 'Regular', active: true, reserved: false, joinedDate: '2025-01-01' },
    {
      playerId: 4,
      playerName: 'Former Player',
      active: true,
      reserved: true,
      joinedDate: '2025-01-01',
    },
  ],
  pagination: { page: 1, limit: 50, total: 4, totalPages: 1 },
};

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function getUrl(input: RequestInfo | URL): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
}

function renderScreen(onUpdate = vi.fn()) {
  renderWithQuery(
    <NonplayerManagement
      clanId={7}
      data={{ battleId: '20261107', playerStats: [] }}
      onUpdate={onUpdate}
      onNext={vi.fn()}
      onBack={vi.fn()}
      onCancel={vi.fn()}
    />
  );
  return onUpdate;
}

describe('NonplayerManagement reserve FP suggestions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('offers the previous battle FP for reserves and fills only the chosen row', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(getUrl(input), 'http://localhost');
        if (url.pathname === '/api/clans/7/roster') return response(roster);
        if (
          url.pathname === '/api/clans/7/battles' &&
          url.searchParams.get('endDate') === '2026-11-06T23:59:59.999Z' &&
          url.searchParams.get('limit') === '1' &&
          url.searchParams.get('sortBy') === 'startDate' &&
          url.searchParams.get('sortOrder') === 'desc'
        ) {
          return response({
            battles: [
              {
                battleId: '20261104',
                playerStats: [
                  { playerId: 4, fp: 725 },
                  { playerId: 3, fp: 950 },
                ],
                nonplayerStats: [{ playerId: 1, fp: 1250 }],
              },
            ],
            total: 1,
            page: 1,
            limit: 1,
          });
        }
        return response({ message: 'Unexpected request' }, 400);
      })
    );
    const user = userEvent.setup();
    const onUpdate = renderScreen();

    const alice = (await screen.findByText('Alice')).closest('tr')!;
    const newReserve = screen.getByText('New Reserve').closest('tr')!;
    const regular = screen.getByText('Regular').closest('tr')!;
    const formerPlayer = screen.getByText('Former Player').closest('tr')!;
    const suggestion = await within(alice).findByRole('button', { name: /previous.*1250/i });
    expect(suggestion).toHaveTextContent('1250');
    expect(within(alice).getByPlaceholderText('FP')).toHaveValue('');
    expect(within(newReserve).queryByRole('button', { name: /previous/i })).not.toBeInTheDocument();
    expect(within(regular).queryByRole('button', { name: /previous/i })).not.toBeInTheDocument();
    expect(
      within(formerPlayer).getByRole('button', { name: /previous.*725/i })
    ).toBeInTheDocument();

    await user.click(within(regular).getByRole('checkbox'));
    expect(within(regular).getByRole('button', { name: /previous.*950/i })).toBeInTheDocument();
    await user.click(within(regular).getByRole('checkbox'));
    expect(within(regular).queryByRole('button', { name: /previous/i })).not.toBeInTheDocument();

    await user.click(suggestion);
    expect(within(alice).getByPlaceholderText('FP')).toHaveValue('1250');
    expect(within(formerPlayer).getByPlaceholderText('FP')).toHaveValue('');
    await user.type(within(newReserve).getByPlaceholderText('FP'), '100');
    await user.type(within(regular).getByPlaceholderText('FP'), '200');
    await user.click(within(formerPlayer).getByRole('button', { name: /previous.*725/i }));
    await user.click(screen.getByRole('button', { name: /next/i }));
    expect(onUpdate).toHaveBeenCalledWith({
      nonplayerStats: [
        { playerId: 1, fp: 1250, reserve: true, actionCode: '' },
        { playerId: 2, fp: 100, reserve: true, actionCode: '' },
        { playerId: 3, fp: 200, reserve: false, actionCode: '' },
        { playerId: 4, fp: 725, reserve: true, actionCode: '' },
      ],
    });
  });

  it('shows no suggestions when there is no previous battle', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        getUrl(input).includes('/roster')
          ? response(roster)
          : response({ battles: [], total: 0, page: 1, limit: 1 })
      )
    );
    renderScreen();
    await screen.findByText('Alice');
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /previous/i })).not.toBeInTheDocument();
    });
  });

  it('reports a previous-battle lookup failure without blocking manual entry', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        getUrl(input).includes('/roster') ? response(roster) : response({}, 500)
      )
    );
    renderScreen();
    expect(await screen.findByRole('alert')).toHaveTextContent(/previous.*fp/i);
    const alice = (await screen.findByText('Alice')).closest('tr')!;
    await userEvent.setup().type(within(alice).getByPlaceholderText('FP'), '123');
    expect(within(alice).getByPlaceholderText('FP')).toHaveValue('123');
  });
});
