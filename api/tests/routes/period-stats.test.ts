import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../../src/app.js';
import { BattleService } from '../../src/services/battle.service.js';
import { createAuthenticatedHeaders } from '../helpers/auth-helper.js';
import { prisma } from '../setup.js';

import type { FastifyInstance } from 'fastify';

describe('period statistics', () => {
  let app: FastifyInstance;
  let clanId: number;
  let playerId: number;
  let headers: Record<string, string>;

  beforeAll(async () => {
    app = await buildApp();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    const clan = await prisma.clan.create({
      data: { name: 'Period test clan', rovioId: 12345, country: 'Test' },
    });
    clanId = clan.clanId;
    const player = await prisma.rosterMember.create({
      data: { clanId, playerName: 'Period player', joinedDate: new Date('2024-01-01') },
    });
    playerId = player.playerId;
    const occasionalPlayer = await prisma.rosterMember.create({
      data: { clanId, playerName: 'Occasional player', joinedDate: new Date('2024-01-01') },
    });
    await prisma.user.create({
      data: {
        userId: 'keycloak:period-admin',
        username: 'period-admin',
        email: 'period@example.test',
        clanId,
      },
    });
    await prisma.actionCode.upsert({
      where: { actionCode: 'HOLD' },
      create: { actionCode: 'HOLD', displayName: 'Hold' },
      update: {},
    });
    headers = createAuthenticatedHeaders(app, { sub: 'period-admin' });

    const service = new BattleService(prisma);
    for (const battleId of ['20241201', '20241205', '20241209', '20250102']) {
      const start = new Date(
        `${battleId.slice(0, 4)}-${battleId.slice(4, 6)}-${battleId.slice(6)}T05:00:00Z`
      );
      await prisma.masterBattle.create({
        data: {
          battleId,
          startTimestamp: start,
          endTimestamp: new Date(start.getTime() + 86400000),
        },
      });
      await service.createBattle(clanId, {
        battleId,
        opponentRovioId: 123,
        opponentName: 'Opponent',
        opponentCountry: 'Test',
        score: 10000,
        baselineFp: 1000,
        opponentScore: 8000,
        opponentFp: 900,
        playerStats: [{ playerId, rank: 1, score: 10000, fp: 1000, actionCode: 'HOLD' }],
        nonplayerStats: [],
      });
    }
    await prisma.clanBattlePlayerStats.create({
      data: {
        clanId,
        battleId: '20241201',
        playerId: occasionalPlayer.playerId,
        rank: 2,
        score: 1000,
        fp: 1000,
        ratio: 1000,
        ratioRank: 2,
        actionCode: 'HOLD',
      },
    });
  });

  it('lists months and years newest first without completion status', async () => {
    const months = await app.inject({ method: 'GET', url: `/api/clans/${clanId}/stats/months` });
    const years = await app.inject({ method: 'GET', url: `/api/clans/${clanId}/stats/years` });
    expect(months.statusCode).toBe(200);
    expect(months.json()).toEqual([
      { monthId: '202501', battleCount: 1 },
      { monthId: '202412', battleCount: 3 },
    ]);
    expect(years.statusCode).toBe(200);
    expect(years.json()).toEqual([
      { yearId: '2025', battleCount: 1 },
      { yearId: '2024', battleCount: 3 },
    ]);
  });

  it('serves existing and generated summaries and eligible players without completion', async () => {
    for (const path of ['months/202412', 'years/2024']) {
      const response = await app.inject({
        method: 'GET',
        url: `/api/clans/${clanId}/stats/${path}`,
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ battleCount: 3, wonCount: 3 });
      expect(response.json()).not.toHaveProperty(
        path.startsWith('months') ? 'monthComplete' : 'yearComplete'
      );

      const players = await app.inject({
        method: 'GET',
        url: `/api/clans/${clanId}/stats/${path}/players`,
      });
      expect(players.statusCode).toBe(200);
      expect(players.json()).toEqual([
        expect.objectContaining({ playerId, playerName: 'Period player', battleCount: 3 }),
      ]);
    }

    await prisma.monthlyClanPerformance.deleteMany({ where: { clanId, monthId: '202412' } });
    await prisma.yearlyClanPerformance.deleteMany({ where: { clanId, yearId: '2024' } });
    for (const path of ['months/202412', 'years/2024']) {
      const response = await app.inject({
        method: 'GET',
        url: `/api/clans/${clanId}/stats/${path}`,
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ battleCount: 3 });
      expect(response.json()).not.toHaveProperty(
        path.startsWith('months') ? 'monthComplete' : 'yearComplete'
      );
    }
  });

  it.each(['months/202412', 'years/2024'])(
    'refreshes %s player rankings after adding, editing and deleting battles',
    async (path) => {
      const url = `/api/clans/${clanId}/stats/${path}/players`;
      const stale = {
        clanId,
        playerId,
        battlesPlayed: 33,
        averageScore: 1,
        averageFp: 1000,
        averageRatio: 1,
        averageRank: 1,
        averageRatioRank: 1,
      };
      if (path.startsWith('months')) {
        await prisma.monthlyIndividualPerformance.create({ data: { ...stale, monthId: '202412' } });
      } else {
        await prisma.yearlyIndividualPerformance.create({ data: { ...stale, yearId: '2024' } });
      }
      const initial = await app.inject({ method: 'GET', url });
      expect(initial.statusCode).toBe(200);
      expect(initial.json()).toEqual([
        expect.objectContaining({ playerId, battleCount: 3, averageScore: 10000 }),
      ]);

      const service = new BattleService(prisma);
      const start = new Date('2024-12-13T05:00:00Z');
      await prisma.masterBattle.create({
        data: {
          battleId: '20241213',
          startTimestamp: start,
          endTimestamp: new Date(start.getTime() + 86400000),
        },
      });
      await service.createBattle(clanId, {
        battleId: '20241213',
        opponentRovioId: 123,
        opponentName: 'Opponent',
        opponentCountry: 'Test',
        score: 20000,
        baselineFp: 1000,
        opponentScore: 8000,
        opponentFp: 900,
        playerStats: [{ playerId, rank: 1, score: 20000, fp: 1000, actionCode: 'HOLD' }],
        nonplayerStats: [],
      });

      const added = await app.inject({ method: 'GET', url });
      expect(added.statusCode).toBe(200);
      expect(added.json()).toEqual([
        expect.objectContaining({ playerId, battleCount: 4, averageScore: 12500 }),
      ]);

      const occasional = await prisma.rosterMember.findFirstOrThrow({
        where: { clanId, playerName: 'Occasional player' },
      });
      await prisma.clanBattlePlayerStats.createMany({
        data: ['20241205', '20241209'].map((battleId) => ({
          clanId,
          battleId,
          playerId: occasional.playerId,
          rank: 2,
          score: 1000,
          fp: 1000,
          ratio: 1000,
          ratioRank: 2,
          actionCode: 'HOLD',
        })),
      });
      const newlyEligible = await app.inject({ method: 'GET', url });
      expect(newlyEligible.json()).toEqual([
        expect.objectContaining({ playerId, battleCount: 4 }),
        expect.objectContaining({ playerId: occasional.playerId, battleCount: 3 }),
      ]);

      await service.updateBattle(clanId, '20241213', {
        playerStats: [{ playerId, rank: 1, score: 40000, fp: 1000, actionCode: 'HOLD' }],
      });
      const edited = await app.inject({ method: 'GET', url });
      expect(edited.json()).toEqual([
        expect.objectContaining({ playerId, battleCount: 4, averageScore: 17500 }),
        expect.objectContaining({ playerId: occasional.playerId, battleCount: 3 }),
      ]);

      await service.deleteBattle(clanId, '20241213');
      await service.deleteBattle(clanId, '20241209');
      const deleted = await app.inject({ method: 'GET', url });
      expect(deleted.statusCode).toBe(200);
      expect(deleted.json()).toEqual([]);
    }
  );

  it('assigns battles to periods by battle ID at calendar boundaries', async () => {
    const start = new Date('2025-01-01T00:00:00Z');
    await prisma.masterBattle.create({
      data: {
        battleId: '20241231',
        startTimestamp: start,
        endTimestamp: new Date(start.getTime() + 86400000),
      },
    });
    await new BattleService(prisma).createBattle(clanId, {
      battleId: '20241231',
      opponentRovioId: 123,
      opponentName: 'Opponent',
      opponentCountry: 'Test',
      score: 20000,
      baselineFp: 1000,
      opponentScore: 8000,
      opponentFp: 900,
      playerStats: [{ playerId, rank: 1, score: 20000, fp: 1000, actionCode: 'HOLD' }],
      nonplayerStats: [],
    });
    const storedMonth = await prisma.monthlyClanPerformance.findUnique({
      where: { clanId_monthId: { clanId, monthId: '202412' } },
    });
    const storedYear = await prisma.yearlyClanPerformance.findUnique({
      where: { clanId_yearId: { clanId, yearId: '2024' } },
    });
    expect(storedMonth?.battleCount).toBe(4);
    expect(storedYear?.battleCount).toBe(4);
    for (const path of ['months/202412', 'years/2024']) {
      const clan = await app.inject({ method: 'GET', url: `/api/clans/${clanId}/stats/${path}` });
      const players = await app.inject({
        method: 'GET',
        url: `/api/clans/${clanId}/stats/${path}/players`,
      });
      expect(clan.json()).toMatchObject({ battleCount: 4 });
      expect(players.json()).toEqual([
        expect.objectContaining({ playerId, battleCount: 4, averageScore: 12500 }),
      ]);
      const recalculate = await app.inject({
        method: 'POST',
        url: `/api/clans/${clanId}/stats/${path}/recalculate`,
        headers,
      });
      expect(recalculate.statusCode).toBe(200);
      const stored = path.startsWith('months')
        ? await prisma.monthlyClanPerformance.findUnique({
            where: { clanId_monthId: { clanId, monthId: '202412' } },
          })
        : await prisma.yearlyClanPerformance.findUnique({
            where: { clanId_yearId: { clanId, yearId: '2024' } },
          });
      expect(stored?.battleCount).toBe(4);
    }
  });

  it.each(['months/202412', 'years/2024'])(
    'does not serve stale %s clan summaries',
    async (path) => {
      if (path.startsWith('months')) {
        await prisma.monthlyClanPerformance.update({
          where: { clanId_monthId: { clanId, monthId: '202412' } },
          data: { battleCount: 1, averageRatio: 1 },
        });
      } else {
        await prisma.yearlyClanPerformance.update({
          where: { clanId_yearId: { clanId, yearId: '2024' } },
          data: { battleCount: 1, averageRatio: 1 },
        });
      }
      const response = await app.inject({
        method: 'GET',
        url: `/api/clans/${clanId}/stats/${path}`,
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ battleCount: 3, averageRatio: 10000 });
    }
  );

  it('removes completion routes but retains authenticated recalculation', async () => {
    for (const path of ['months/202412', 'years/2024']) {
      const unauthorized = await app.inject({
        method: 'POST',
        url: `/api/clans/${clanId}/stats/${path}/recalculate`,
      });
      expect(unauthorized.statusCode).toBe(401);
      const removed = await app.inject({
        method: 'POST',
        url: `/api/clans/${clanId}/stats/${path}/complete`,
        headers,
        payload: { complete: true },
      });
      expect(removed.statusCode).toBe(404);
      const recalculate = await app.inject({
        method: 'POST',
        url: `/api/clans/${clanId}/stats/${path}/recalculate`,
        headers,
      });
      expect(recalculate.statusCode).toBe(200);
      expect(recalculate.json()).toMatchObject({ clanSummary: true });
    }
  });
});
