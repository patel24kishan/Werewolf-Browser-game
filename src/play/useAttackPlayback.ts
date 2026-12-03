'use client';
import { useEffect, useState } from 'react';
import { readSeen, triggerAttackFeedback, writeSeen } from './attackEffects';

/** How long the claw slashes and the flash last. */
export const ATTACK_MS = 1200;
/** Playtest #7: how long a voted-out phone stays black ("You were voted out") before the card shows. */
export const VOTE_BLACKOUT_MS = 2000;
/** Playtest #7: the black screen then fades away to reveal the card. */
export const VOTE_FADE_MS = 600;

export interface AttackPlayback {
  /** True for ~1.2 s when this attack has not been seen before. */
  playing: boolean;
  /** True when the phone could not vibrate: the flash is stronger instead. */
  strong: boolean;
}

/**
 * Plays the attack once per `killedAt`. The seen timestamp lives in sessionStorage
 * so a reload shows the dead state directly. Haptics fire only here.
 *
 * While `hold` is true (bugfix A1: the reveal countdown covers the screen) the
 * attack waits, unseen; it plays as soon as `hold` turns false. `durationMs`
 * is how long `playing` stays true (the voted-out blackout is longer, #7).
 */
export function useAttackPlayback(
  code: string,
  playerId: string,
  killedAt: number | undefined,
  hold = false,
  durationMs = ATTACK_MS,
): AttackPlayback {
  const [state, setState] = useState<AttackPlayback>({
    playing: false,
    strong: false,
  });

  useEffect(() => {
    if (hold || killedAt === undefined || readSeen(code, playerId) === killedAt) return;
    writeSeen(code, playerId, killedAt);
    const vibrated = triggerAttackFeedback();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-off reaction to the attack event arriving
    setState({ playing: true, strong: !vibrated });
  }, [code, playerId, killedAt, hold]);

  const { playing } = state;
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => setState((s) => ({ ...s, playing: false })), durationMs);
    return () => clearTimeout(timer);
  }, [playing, durationMs]);

  return state;
}
