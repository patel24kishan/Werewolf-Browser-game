/**
 * The players' lobby list leaves out the host, who only moderates. After a
 * handover the new host still has their old player record.
 */
import { describe, expect, it } from 'vitest';
import { newRoomState, type RoomState } from '@/game';
import { lobbyPlayers } from '@/play/PlayerLobby';

function lobbyWith(hostId: string, players: Record<string, { name: string; ready: boolean }>): RoomState {
  const base = newRoomState('old-host', 1);
  if (!base.ok) throw new Error('state');
  const records = Object.fromEntries(Object.entries(players).map(([id, p]) => [id, { ...p, connected: true, alive: true }]));
  return { ...base.state, meta: { ...base.state.meta, hostId }, players: records } as RoomState;
}

describe('lobbyPlayers', () => {
  it('lists every player but the host, by name', () => {
    const s = lobbyWith('ben', {
      dev: { name: 'Dev', ready: true },
      ben: { name: 'Ben', ready: false }, // the new host after a handover
      asha: { name: 'Asha', ready: false },
      'old-host': { name: 'Hosta', ready: true }, // the old host, now a player
    });
    expect(lobbyPlayers(s)).toEqual([
      { id: 'asha', name: 'Asha', ready: false },
      { id: 'dev', name: 'Dev', ready: true },
      { id: 'old-host', name: 'Hosta', ready: true },
    ]);
  });

  it('lists everyone when the host has no player record (the first game)', () => {
    const s = lobbyWith('old-host', { asha: { name: 'Asha', ready: false } });
    expect(lobbyPlayers(s).map((p) => p.id)).toEqual(['asha']);
  });
});
