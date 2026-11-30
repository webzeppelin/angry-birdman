import { useQuery } from '@tanstack/react-query';
import React, { useMemo, useState, useEffect } from 'react';

import type {
  ParticipationHistoryResponse,
  PlayerParticipationHistory,
  RosterMember,
  RosterResponse,
} from '../../types/battle';
import type { BattleEntry } from '@angrybirdman/common';

interface ActionCodeAssignmentProps {
  clanId: number;
  data: Partial<BattleEntry>;
  onUpdate: (data: Partial<BattleEntry>) => void;
  onNext: () => void;
  onBack: () => void;
  onCancel: () => void;
}

interface PlayerAction {
  playerId: number;
  playerName?: string; // For display only
  fp: number;
  actionCode: string;
  actionReason?: string;
  reserve?: boolean;
}

const ACTION_CODES = [
  { code: 'HOLD', label: 'Hold', description: 'Keep on roster' },
  { code: 'WARN', label: 'Warn', description: 'Warning for performance' },
  { code: 'KICK', label: 'Kick', description: 'Remove from clan' },
  { code: 'LEFT', label: 'Left', description: 'Left the clan during the battle' },
  { code: 'RESERVE', label: 'Reserve', description: 'Move to reserves' },
  { code: 'PASS', label: 'Pass', description: 'No action needed' },
];

export default function ActionCodeAssignment({
  clanId,
  data,
  onUpdate,
  onNext,
  onBack,
  onCancel,
}: ActionCodeAssignmentProps) {
  const [playerActions, setPlayerActions] = useState<PlayerAction[]>([]);
  const [nonplayerActions, setNonplayerActions] = useState<PlayerAction[]>([]);
  const [bulkCodeActivNp, setBulkCodeActivNp] = useState('HOLD');
  const [bulkCodeReserveNp, setBulkCodeReserveNp] = useState('HOLD');
  const [bulkCodePlayers, setBulkCodePlayers] = useState('HOLD');

  // Fetch active roster to get player names
  const { data: rosterData } = useQuery<RosterResponse>({
    queryKey: ['roster', clanId, 'active'],
    queryFn: async (): Promise<RosterResponse> => {
      const response = await fetch(`/api/clans/${clanId}/roster?active=true`, {
        credentials: 'include',
      });
      if (!response.ok) throw new Error('Failed to fetch roster');
      return response.json() as Promise<RosterResponse>;
    },
  });

  // Initialize from existing data
  useEffect(() => {
    if (data.playerStats && rosterData && playerActions.length === 0) {
      const actions: PlayerAction[] = data.playerStats.map((p) => {
        const rosterMember = rosterData.players.find(
          (m: RosterMember) => m.playerId === p.playerId
        );
        // Use default HOLD if actionCode is empty or not set
        const actionCode = p.actionCode && p.actionCode.trim() !== '' ? p.actionCode : 'HOLD';
        return {
          playerId: p.playerId,
          playerName: rosterMember?.playerName || `Player ${p.playerId}`,
          fp: p.fp,
          actionCode,
          actionReason: p.actionReason,
        };
      });
      // Use startTransition to defer state update and avoid cascading render warning
      React.startTransition(() => {
        setPlayerActions(actions);
      });
    }
  }, [data.playerStats, rosterData, playerActions.length]);

  useEffect(() => {
    if (data.nonplayerStats && rosterData && nonplayerActions.length === 0) {
      const actions: PlayerAction[] = data.nonplayerStats.map((np) => {
        const rosterMember = rosterData.players.find(
          (m: RosterMember) => m.playerId === np.playerId
        );
        // Default to RESERVE if the nonplayer was marked as reserved during data entry
        const defaultActionCode = np.reserve ? 'RESERVE' : 'HOLD';
        // Use default if actionCode is empty or not set
        const actionCode =
          np.actionCode && np.actionCode.trim() !== '' ? np.actionCode : defaultActionCode;
        return {
          playerId: np.playerId,
          playerName: rosterMember?.playerName || `Player ${np.playerId}`,
          fp: np.fp,
          actionCode,
          actionReason: np.actionReason,
          reserve: np.reserve,
        };
      });
      // Use startTransition to defer state update and avoid cascading render warning
      React.startTransition(() => {
        setNonplayerActions(actions);
      });
    }
  }, [data.nonplayerStats, rosterData, nonplayerActions.length]);

  const updateAction = (
    playerId: number,
    field: 'actionCode' | 'actionReason',
    value: string,
    isPlayer: boolean
  ) => {
    const list = isPlayer ? playerActions : nonplayerActions;
    const setList = isPlayer ? setPlayerActions : setNonplayerActions;

    const updated = list.map((a) => (a.playerId === playerId ? { ...a, [field]: value } : a));
    setList(updated);
  };

  const applyBulkAction = (
    section: 'players' | 'activeNonplayers' | 'reserveNonplayers',
    code: string
  ) => {
    if (section === 'players') {
      setPlayerActions(playerActions.map((a) => ({ ...a, actionCode: code })));
    } else if (section === 'activeNonplayers') {
      setNonplayerActions(
        nonplayerActions.map((a) => (!a.reserve ? { ...a, actionCode: code } : a))
      );
    } else {
      setNonplayerActions(
        nonplayerActions.map((a) => (a.reserve ? { ...a, actionCode: code } : a))
      );
    }
  };

  const handleNext = () => {
    // Validate that all players have action codes
    const missingActions = playerActions.filter((a) => !a.actionCode);
    if (missingActions.length > 0) {
      alert('All players must have an action code assigned');
      return;
    }

    // Update battle data with action codes
    const updatedPlayerStats = data.playerStats?.map((p) => {
      const action = playerActions.find((a) => a.playerId === p.playerId);
      return {
        ...p,
        actionCode: action?.actionCode || 'HOLD',
        actionReason: action?.actionReason,
      };
    });

    const updatedNonplayerStats = data.nonplayerStats?.map((np) => {
      const action = nonplayerActions.find((a) => a.playerId === np.playerId);
      return {
        ...np,
        actionCode: action?.actionCode || 'HOLD',
        actionReason: action?.actionReason,
      };
    });

    onUpdate({
      playerStats: updatedPlayerStats,
      nonplayerStats: updatedNonplayerStats,
    });
    onNext();
  };

  const activeNonplayerActions = nonplayerActions.filter((a) => !a.reserve);
  const reserveNonplayerActions = nonplayerActions.filter((a) => a.reserve);
  const activeNonplayerIds = activeNonplayerActions
    .map((action) => action.playerId)
    .sort((a, b) => a - b);
  const activeNonplayerIdsKey = activeNonplayerIds.join(',');

  const {
    data: participationHistoryData,
    isLoading: isParticipationHistoryLoading,
    error: participationHistoryError,
  } = useQuery<ParticipationHistoryResponse>({
    queryKey: ['roster-participation-history', clanId, activeNonplayerIdsKey, data.battleId],
    queryFn: async (): Promise<ParticipationHistoryResponse> => {
      const params = new URLSearchParams({
        playerIds: activeNonplayerIdsKey,
        limit: '3',
      });
      if (data.battleId) {
        params.set('excludeBattleId', data.battleId);
      }
      const response = await fetch(`/api/clans/${clanId}/roster/participation-history?${params}`, {
        credentials: 'include',
      });
      if (!response.ok) {
        throw new Error('Failed to fetch participation history');
      }
      return response.json() as Promise<ParticipationHistoryResponse>;
    },
    enabled: activeNonplayerIds.length > 0,
  });

  const participationByPlayer = useMemo(() => {
    const historyMap = new Map<number, PlayerParticipationHistory>();
    participationHistoryData?.players.forEach((playerHistory) => {
      historyMap.set(playerHistory.playerId, playerHistory);
    });
    return historyMap;
  }, [participationHistoryData]);

  const renderParticipationHistory = (playerId: number) => {
    if (isParticipationHistoryLoading) {
      return <span className="text-xs text-gray-500">Loading...</span>;
    }

    const history = participationByPlayer.get(playerId);
    if (!history) {
      return <span className="text-xs text-gray-500">No prior battles</span>;
    }

    if (history.totalPreviousBattles === 0) {
      return <span className="text-xs font-semibold text-amber-700">New</span>;
    }

    return (
      <div className="flex flex-wrap gap-1">
        {history.recentParticipation.map((battle) => (
          <span
            key={`${playerId}-${battle.battleId}`}
            className={`rounded px-2 py-1 text-xs font-medium ${
              battle.participated ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
            }`}
            title={`${battle.battleId}: ${battle.participated ? 'Played' : 'Missed'}`}
          >
            {battle.participated ? 'Played' : 'Missed'}
          </span>
        ))}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Active Non-Players */}
      {activeNonplayerActions.length > 0 && (
        <div>
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-lg font-semibold">
              Active Non-Players ({activeNonplayerActions.length})
            </h3>
            <div className="flex items-center space-x-2">
              <select
                value={bulkCodeActivNp}
                onChange={(e) => setBulkCodeActivNp(e.target.value)}
                className="rounded border border-gray-300 px-3 py-1"
              >
                {ACTION_CODES.map((ac) => (
                  <option key={ac.code} value={ac.code}>
                    {ac.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => applyBulkAction('activeNonplayers', bulkCodeActivNp)}
                className="hover:bg-secondary-dark bg-secondary rounded px-4 py-1 text-white"
              >
                Apply to All Active Non-Players
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full border border-gray-300">
              <thead className="bg-gray-100">
                <tr>
                  <th className="border px-4 py-2">Player</th>
                  <th className="border px-4 py-2">Action Code</th>
                  <th className="border px-4 py-2">Current FP / Recent Participation</th>
                  <th className="border px-4 py-2">Reason (Optional)</th>
                </tr>
              </thead>
              <tbody>
                {activeNonplayerActions.map((action) => (
                  <tr key={action.playerId}>
                    <td className="border px-4 py-2">
                      <span className="font-medium">
                        {action.playerName || `Player ${action.playerId}`}
                      </span>
                    </td>
                    <td className="border px-4 py-2">
                      <select
                        value={action.actionCode}
                        onChange={(e) =>
                          updateAction(action.playerId, 'actionCode', e.target.value, false)
                        }
                        className="w-full rounded border border-gray-300 px-2 py-1"
                      >
                        {ACTION_CODES.map((ac) => (
                          <option key={ac.code} value={ac.code} title={ac.description}>
                            {ac.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="border px-4 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-blue-100 px-2 py-1 text-xs font-semibold text-blue-800">
                          FP: {action.fp.toLocaleString()}
                        </span>
                        {renderParticipationHistory(action.playerId)}
                      </div>
                    </td>
                    <td className="border px-4 py-2">
                      <input
                        type="text"
                        value={action.actionReason || ''}
                        onChange={(e) =>
                          updateAction(action.playerId, 'actionReason', e.target.value, false)
                        }
                        className="w-full rounded border border-gray-300 px-2 py-1"
                        placeholder="Optional reason"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {participationHistoryError && (
            <div className="mt-3 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              Could not load recent participation history for active non-players. You can still
              assign actions manually.
            </div>
          )}
        </div>
      )}

      {/* Reserve Non-Players */}
      {reserveNonplayerActions.length > 0 && (
        <div>
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-lg font-semibold">
              Reserve Non-Players ({reserveNonplayerActions.length})
            </h3>
            <div className="flex items-center space-x-2">
              <select
                value={bulkCodeReserveNp}
                onChange={(e) => setBulkCodeReserveNp(e.target.value)}
                className="rounded border border-gray-300 px-3 py-1"
              >
                {ACTION_CODES.map((ac) => (
                  <option key={ac.code} value={ac.code}>
                    {ac.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => applyBulkAction('reserveNonplayers', bulkCodeReserveNp)}
                className="hover:bg-secondary-dark bg-secondary rounded px-4 py-1 text-white"
              >
                Apply to All Reserve Non-Players
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full border border-gray-300">
              <thead className="bg-gray-100">
                <tr>
                  <th className="border px-4 py-2">Player</th>
                  <th className="border px-4 py-2">Action Code</th>
                  <th className="border px-4 py-2">Reason (Optional)</th>
                </tr>
              </thead>
              <tbody>
                {reserveNonplayerActions.map((action) => (
                  <tr key={action.playerId}>
                    <td className="border px-4 py-2">
                      <span className="font-medium">
                        {action.playerName || `Player ${action.playerId}`}
                      </span>
                    </td>
                    <td className="border px-4 py-2">
                      <select
                        value={action.actionCode}
                        onChange={(e) =>
                          updateAction(action.playerId, 'actionCode', e.target.value, false)
                        }
                        className="w-full rounded border border-gray-300 px-2 py-1"
                      >
                        {ACTION_CODES.map((ac) => (
                          <option key={ac.code} value={ac.code} title={ac.description}>
                            {ac.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="border px-4 py-2">
                      <input
                        type="text"
                        value={action.actionReason || ''}
                        onChange={(e) =>
                          updateAction(action.playerId, 'actionReason', e.target.value, false)
                        }
                        className="w-full rounded border border-gray-300 px-2 py-1"
                        placeholder="Optional reason"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Players */}
      <div>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold">Players ({playerActions.length})</h3>
          <div className="flex items-center space-x-2">
            <select
              value={bulkCodePlayers}
              onChange={(e) => setBulkCodePlayers(e.target.value)}
              className="rounded border border-gray-300 px-3 py-1"
            >
              {ACTION_CODES.map((ac) => (
                <option key={ac.code} value={ac.code}>
                  {ac.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => applyBulkAction('players', bulkCodePlayers)}
              className="hover:bg-secondary-dark bg-secondary rounded px-4 py-1 text-white"
            >
              Apply to All Players
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full border border-gray-300">
            <thead className="bg-gray-100">
              <tr>
                <th className="border px-4 py-2">Player</th>
                <th className="border px-4 py-2">Action Code</th>
                <th className="border px-4 py-2">Reason (Optional)</th>
              </tr>
            </thead>
            <tbody>
              {playerActions.map((action) => (
                <tr key={action.playerId}>
                  <td className="border px-4 py-2">
                    <span className="font-medium">
                      {action.playerName || `Player ${action.playerId}`}
                    </span>
                  </td>
                  <td className="border px-4 py-2">
                    <select
                      value={action.actionCode}
                      onChange={(e) =>
                        updateAction(action.playerId, 'actionCode', e.target.value, true)
                      }
                      className="w-full rounded border border-gray-300 px-2 py-1"
                    >
                      {ACTION_CODES.map((ac) => (
                        <option key={ac.code} value={ac.code} title={ac.description}>
                          {ac.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="border px-4 py-2">
                    <input
                      type="text"
                      value={action.actionReason || ''}
                      onChange={(e) =>
                        updateAction(action.playerId, 'actionReason', e.target.value, true)
                      }
                      className="w-full rounded border border-gray-300 px-2 py-1"
                      placeholder="Optional reason"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Action Code Legend */}
      <div className="rounded-md border border-blue-200 bg-blue-50 p-4">
        <h4 className="mb-2 font-semibold">Action Code Reference</h4>
        <ul className="space-y-1">
          {ACTION_CODES.map((ac) => (
            <li key={ac.code}>
              <strong>
                {ac.label} ({ac.code}):
              </strong>{' '}
              {ac.description}
            </li>
          ))}
        </ul>
      </div>

      {/* Form Actions */}
      <div className="flex justify-between pt-4">
        <div className="space-x-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md border border-gray-300 px-6 py-2 text-gray-700 transition-colors hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onBack}
            className="rounded-md border border-gray-300 px-6 py-2 text-gray-700 transition-colors hover:bg-gray-50"
          >
            ← Back
          </button>
        </div>
        <button
          type="button"
          onClick={handleNext}
          className="hover:bg-primary-dark bg-primary rounded-md px-6 py-2 text-white transition-colors"
        >
          Next →
        </button>
      </div>
    </div>
  );
}
