import {
  calculatePeriodClanPerformance,
  calculatePeriodIndividualPerformance,
} from '@angrybirdman/common';

import type { PrismaClient } from '@angrybirdman/database';

export async function getPeriodClanReport(prisma: PrismaClient, clanId: number, periodId: string) {
  const battles = await prisma.clanBattle.findMany({
    where: { clanId, battleId: { startsWith: periodId } },
  });
  if (battles.length === 0) return null;

  return {
    ...calculatePeriodClanPerformance(battles),
    createdAt: new Date(
      Math.min(...battles.map((battle) => battle.createdAt.getTime()))
    ).toISOString(),
    updatedAt: new Date(
      Math.max(...battles.map((battle) => battle.updatedAt.getTime()))
    ).toISOString(),
  };
}

export async function getPeriodPlayerReport(
  prisma: PrismaClient,
  clanId: number,
  periodId: string
) {
  const stats = await prisma.clanBattlePlayerStats.findMany({
    where: { clanId, battleId: { startsWith: periodId } },
    select: {
      playerId: true,
      score: true,
      fp: true,
      ratio: true,
      rank: true,
      ratioRank: true,
      createdAt: true,
      updatedAt: true,
      player: { select: { playerName: true } },
    },
  });
  if (stats.length === 0) return null;

  const players = new Map<number, { name: string; createdAt: Date; updatedAt: Date }>();
  for (const stat of stats) {
    const player = players.get(stat.playerId);
    if (!player) {
      players.set(stat.playerId, {
        name: stat.player.playerName,
        createdAt: stat.createdAt,
        updatedAt: stat.updatedAt,
      });
    } else {
      if (stat.createdAt < player.createdAt) player.createdAt = stat.createdAt;
      if (stat.updatedAt > player.updatedAt) player.updatedAt = stat.updatedAt;
    }
  }

  return calculatePeriodIndividualPerformance(stats)
    .map((performance) => {
      const player = players.get(performance.playerId);
      if (!player) throw new Error(`Missing player ${performance.playerId} in period statistics`);
      return {
        playerId: performance.playerId,
        playerName: player.name,
        battleCount: performance.battlesPlayed,
        averageScore: performance.averageScore,
        averageFp: performance.averageFp,
        averageRatio: performance.averageRatio,
        averageRank: performance.averageRank,
        averageRatioRank: performance.averageRatioRank,
        createdAt: player.createdAt.toISOString(),
        updatedAt: player.updatedAt.toISOString(),
      };
    })
    .sort((a, b) => b.averageRatio - a.averageRatio);
}
