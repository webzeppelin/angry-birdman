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
