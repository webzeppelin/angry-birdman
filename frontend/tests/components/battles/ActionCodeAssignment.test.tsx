import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import ActionCodeAssignment from '../../../src/components/battles/ActionCodeAssignment';
import BattleReview from '../../../src/components/battles/BattleReview';
import { renderWithQuery } from '../../utils/test-utils';

describe('ActionCodeAssignment', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lets an admin assign Left to a nonplayer and carries it to review', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const responseBody = url.includes('/participation-history?')
          ? { players: [] }
          : {
              players: [
                { playerId: 42, playerName: 'Departed Player', active: true, reserved: false },
              ],
              pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
            };
        return new Response(JSON.stringify(responseBody), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      })
    );
    const onUpdate = vi.fn();
    const user = userEvent.setup();
    renderWithQuery(
      <ActionCodeAssignment
        clanId={1}
        data={{ nonplayerStats: [{ playerId: 42, fp: 1250, reserve: false, actionCode: 'HOLD' }] }}
        onUpdate={onUpdate}
        onNext={vi.fn()}
        onBack={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    const row = (await screen.findByText('Departed Player')).closest('tr');
    expect(row).not.toBeNull();
    await user.selectOptions(within(row!).getByRole('combobox'), 'LEFT');
    await user.click(screen.getByRole('button', { name: /next/i }));
    expect(onUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        nonplayerStats: [expect.objectContaining({ playerId: 42, actionCode: 'LEFT', fp: 1250 })],
      })
    );
  });

  it('shows the number of Left actions on the battle review', () => {
    renderWithQuery(
      <BattleReview
        data={{ nonplayerStats: [{ playerId: 42, fp: 1250, reserve: false, actionCode: 'LEFT' }] }}
        onJumpToStep={vi.fn()}
        onSubmit={vi.fn()}
        onBack={vi.fn()}
        onCancel={vi.fn()}
        isSubmitting={false}
      />
    );

    expect(screen.getByText('LEFT').parentElement).toHaveTextContent('1');
  });

  it('shows current FP alongside recent participation for active non-players', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const responseBody = url.includes('/participation-history?')
          ? {
              players: [
                {
                  playerId: 42,
                  hasPlayedBattle: false,
                  totalPreviousBattles: 0,
                  recentParticipation: [],
                },
              ],
            }
          : {
              players: [
                {
                  playerId: 42,
                  playerName: 'High FP Player',
                  fp: 1250,
                  active: true,
                  reserved: false,
                  joinedDate: '2025-01-01',
                },
              ],
              pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
            };

        return new Response(JSON.stringify(responseBody), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      })
    );

    renderWithQuery(
      <ActionCodeAssignment
        clanId={1}
        data={{
          battleId: '20261107',
          nonplayerStats: [{ playerId: 42, fp: 1250, reserve: false, actionCode: 'HOLD' }],
        }}
        onUpdate={vi.fn()}
        onNext={vi.fn()}
        onBack={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    expect(await screen.findByText('FP: 1,250')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('New')).toBeInTheDocument();
    });
    expect(
      screen.getByRole('columnheader', { name: /current fp \/ recent participation/i })
    ).toBeInTheDocument();
  });
});
