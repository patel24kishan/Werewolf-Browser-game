'use client';
import { useId, useState } from 'react';
import { isThiefTurnOpen, type PlayerId, type RoomState, type ThiefPick } from '@/game';
import type { Room } from '@/net';
import { lookupRole } from '@/card/RoleCard';
import { Button } from '@/ui/components';

/** What the Thief's card screen needs for its first-night turn (bugfix B3). */
export interface ThiefTurnProps {
  /** The two spare cards (role ids), as this phone may read them during the turn. Fewer while they load. */
  spares: readonly string[];
  /** Sends the choice; resolves true once it was written. */
  onPick: (pick: ThiefPick) => Promise<boolean>;
}

/**
 * The turn for `myId`'s card screen, or undefined unless it is the Thief and
 * the host has opened its first-night turn (playtest #6). Until then the
 * Thief's phone shows only its card. Runs on the Thief's own phone.
 */
export function thiefTurnFor(state: RoomState, myId: PlayerId, room: Pick<Room, 'dispatch'>): ThiefTurnProps | undefined {
  if (!isThiefTurnOpen(state, myId)) return undefined;
  return {
    spares: state.spares,
    onPick: async (pick) => (await room.dispatch({ type: 'thiefSwap', pick })).ok,
  };
}

/**
 * The Thief's turn, under its own card: the 2 spare cards stay hidden until the
 * Thief taps "Show the spare cards" (neighbours can glance at a phone), then
 * each has "Take this card". The Thief must take one (playtest 6a: no "keep").
 * No animation, so reduced motion needs nothing extra.
 */
export function ThiefTurn({ spares, onPick }: ThiefTurnProps) {
  const uid = useId();
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState<ThiefPick | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ready = spares.length === 2;

  async function pick(choice: ThiefPick) {
    if (busy !== null) return;
    setBusy(choice);
    setError(null);
    try {
      if (!(await onPick(choice))) setError("That didn't go through. Try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="thief" aria-labelledby={`${uid}-title`}>
      <h2 id={`${uid}-title`} className="thief__title">
        Your turn: the 2 spare cards
      </h2>
      {!ready ? (
        <p className="thief__text" role="status">
          Getting the spare cards…
        </p>
      ) : !shown ? (
        <>
          <p className="thief__text">
            Make sure nobody can see your screen. Take one of the 2 spare cards; your Thief card leaves the game unseen.
          </p>
          <Button variant="secondary" onClick={() => setShown(true)}>
            Show the spare cards
          </Button>
        </>
      ) : (
        <>
          <ul className="thief__cards">
            {spares.map((role, i) => {
              const info = lookupRole(role);
              return (
                <li key={i} className="thief__card">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img className="thief__art" src={info.art ? `/cards/${info.art}` : '/cards/card-back.png'} alt={info.name} draggable={false} />
                  <p id={`${uid}-name-${i}`} className="thief__name">
                    {info.name}
                  </p>
                  <p className="thief__power">{info.power}</p>
                  <Button
                    variant="primary"
                    aria-describedby={`${uid}-name-${i}`}
                    busy={busy === i}
                    busyLabel="Taking…"
                    disabled={busy !== null && busy !== i}
                    onClick={() => void pick(i === 0 ? 0 : 1)}
                  >
                    Take this card
                  </Button>
                </li>
              );
            })}
          </ul>
          <button type="button" className="textbtn" onClick={() => setShown(false)}>
            Hide the spare cards
          </button>
        </>
      )}
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
