'use client';
import { Button } from '@/ui/components';
import type { DashThief } from './types';

/**
 * Host-only Thief block on the first night's dashboard (playtest #6). The
 * host calls the Thief out loud, then taps "Open the Thief's turn": only then
 * does the Thief's phone show the 2 spare cards. Once the Thief has taken one
 * the turn closes by itself and the block says which card they took.
 */
export function ThiefControl({ thief, busy, onOpen }: { thief: DashThief; busy: boolean; onOpen: () => void }) {
  return (
    <section className="thiefctl" aria-labelledby="thiefctl-title">
      <h2 id="thiefctl-title" className="thiefctl__title">
        Thief
      </h2>
      {thief.stage === 'closed' ? (
        <>
          <p className="thiefctl__text">Call the Thief, then open their turn. Their phone shows the 2 spare cards.</p>
          <Button variant="secondary" busy={busy} busyLabel="Opening…" onClick={onOpen}>
            Open the Thief&apos;s turn
          </Button>
        </>
      ) : (
        <p className="thiefctl__text" role="status">
          {thief.stage === 'open'
            ? "The Thief's phone shows the spare cards. Waiting for them to take one."
            : thief.stage === 'taken'
              ? `The Thief took the ${thief.took}.`
              : 'The Thief card is among the spare cards: nobody plays the Thief this game.'}
        </p>
      )}
    </section>
  );
}
