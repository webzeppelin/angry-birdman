import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { useAuth, type AuthContextValue } from '../../src/contexts/AuthContext';
import MonthlyStatsPage from '../../src/pages/stats/MonthlyStatsPage';
import YearlyStatsPage from '../../src/pages/stats/YearlyStatsPage';
import { server } from '../mocks/server';

vi.mock('../../src/contexts/AuthContext', () => ({ useAuth: vi.fn() }));

const summary = {
  clanId: 1,
  battleCount: 3,
  wonCount: 3,
  lostCount: 0,
  tiedCount: 0,
  averageFp: 1000,
  averageBaselineFp: 1000,
  averageRatio: 100,
  averageMarginRatio: 20,
  averageFpMargin: 10,
  averageNonplayingCount: 0,
  averageNonplayingFpRatio: 0,
  averageReserveCount: 0,
  averageReserveFpRatio: 0,
  createdAt: '2024-01-01T00:00:00.000Z',
  updatedAt: '2024-01-01T00:00:00.000Z',
};
const player = {
  clanId: 1,
  year: 2024,
  month: 12,
  playerId: 1,
  playerName: 'Period player',
  battleCount: 3,
  averageScore: 10000,
  averageFp: 1000,
  averageRatio: 100,
  averageRank: 1,
  averageRatioRank: 1,
  createdAt: '2024-01-01T00:00:00.000Z',
  updatedAt: '2024-01-01T00:00:00.000Z',
};

function Location() {
  return <div data-testid="location">{useLocation().pathname}</div>;
}

describe.each([
  { kind: 'months', initial: '202412', next: '202501', title: 'Monthly Statistics' },
  { kind: 'years', initial: '2024', next: '2025', title: 'Yearly Statistics' },
])('$title', ({ kind, initial, next, title }) => {
  it('refetches the report when revisiting it within the default cache lifetime', async () => {
    let playerName = 'Original player';
    server.use(
      http.get(`http://localhost:3001/api/clans/1/stats/${kind}`, () =>
        HttpResponse.json([{ [kind === 'months' ? 'monthId' : 'yearId']: initial, battleCount: 3 }])
      ),
      http.get(`http://localhost:3001/api/clans/1/stats/${kind}/:id/players`, () =>
        HttpResponse.json([{ ...player, playerName }])
      ),
      http.get(`http://localhost:3001/api/clans/1/stats/${kind}/:id`, () =>
        HttpResponse.json({ ...summary, [kind === 'months' ? 'monthId' : 'yearId']: initial })
      )
    );
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 300000, refetchOnWindowFocus: false } },
    });
    const page = (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[`/clans/1/stats/${kind}/${initial}`]}>
          <Routes>
            <Route path="/clans/:clanId/stats/months/:monthId" element={<MonthlyStatsPage />} />
            <Route path="/clans/:clanId/stats/years/:yearId" element={<YearlyStatsPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );
    const first = render(page);
    expect(await screen.findByText('Original player')).toBeInTheDocument();
    first.unmount();
    playerName = 'Updated player';
    render(page);
    expect(await screen.findByText('Updated player')).toBeInTheDocument();
  });

  it.each([false, true])(
    'shows statistics and navigates without completion UI (admin: %s)',
    async (admin) => {
      vi.mocked(useAuth).mockReturnValue({
        user: admin
          ? {
              sub: 'admin',
              preferred_username: 'admin',
              email: 'admin@example.test',
              clanId: 1,
              roles: ['clan-admin'],
            }
          : null,
        clanInfo: null,
        isAuthenticated: admin,
        isLoading: false,
        error: null,
        login: vi.fn(),
        logout: vi.fn(),
        refreshUser: vi.fn(),
        hasRole: vi.fn(),
        getClanId: vi.fn(),
      } satisfies AuthContextValue);
      server.use(
        http.get(`http://localhost:3001/api/clans/1/stats/${kind}`, () =>
          HttpResponse.json([
            { [kind === 'months' ? 'monthId' : 'yearId']: initial, battleCount: 3 },
            { [kind === 'months' ? 'monthId' : 'yearId']: next, battleCount: 1 },
          ])
        ),
        http.get(`http://localhost:3001/api/clans/1/stats/${kind}/:id/players`, () =>
          HttpResponse.json([player])
        ),
        http.get(`http://localhost:3001/api/clans/1/stats/${kind}/:id`, () =>
          HttpResponse.json({ ...summary, [kind === 'months' ? 'monthId' : 'yearId']: initial })
        )
      );
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={[`/clans/1/stats/${kind}/${initial}`]}>
            <Location />
            <Routes>
              <Route path="/clans/:clanId/stats/months/:monthId" element={<MonthlyStatsPage />} />
              <Route path="/clans/:clanId/stats/years/:yearId" element={<YearlyStatsPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      );
      expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
      expect(await screen.findByText('Period player')).toBeInTheDocument();
      expect(screen.getByText('Clan Performance Summary')).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /mark complete|reopen/i })
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText(
          /month (complete|in progress)|year (complete|in progress)|completing the year/i
        )
      ).not.toBeInTheDocument();
      const selector = screen.getByRole('combobox');
      expect(within(selector).queryByText(/✓/)).not.toBeInTheDocument();
      await userEvent.selectOptions(selector, next);
      expect(screen.getByTestId('location')).toHaveTextContent(`/clans/1/stats/${kind}/${next}`);
    }
  );
});
