import type { PlayerId, Potion } from '@/game';

/** One dealt player as the host's dashboard sees them. The role is shown only in the card overlay. */
export interface DashPlayer {
  id: PlayerId;
  name: string;
  role: string;
  alive: boolean;
  killed: boolean;
  /** Holds the Sheriff card (also when dead). */
  sheriff?: boolean;
  /** Took a spare card as the Thief on the first night (B3): `role` is the card taken. */
  wasThief?: boolean;
}

export type DashStatus = 'dealt' | 'night' | 'day';

/** The Witch's potions as the host's dashboard shows them (host only, never sent to players). */
export interface DashPotions {
  healUsed: boolean;
  poisonUsed: boolean;
}

/** Called with the potion tapped and its new state (`used` true = spent). */
export type PotionToggle = (potion: Potion, used: boolean) => void;

/** Text for the primary "lock in" button. */
export function lockLabel(count: number): string {
  if (count === 0) return 'Lock in — no kills tonight';
  return `Lock in ${count} ${count === 1 ? 'kill' : 'kills'}`;
}
