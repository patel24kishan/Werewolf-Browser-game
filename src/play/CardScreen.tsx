'use client';
import { CodePill } from '@/ui/CodePill';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ThiefPick } from '@/game';
import { RoleCard, lookupRole, usePrefersReducedMotion } from '@/card/RoleCard';
import { PageShell } from '@/ui/components';
import { AttackOverlay } from './AttackOverlay';
import { useAudioUnlock } from './attackEffects';
import { ThiefTurn, type ThiefTurnProps } from './ThiefTurn';

/**
 * Playtest #4: how long a face-up card stays up before it flips back face down
 * by itself, so a phone left on the table never shows its role.
 */
export const CARD_AUTO_HIDE_MS = 3000;

export interface CardScreenProps {
  name: string;
  code: string;
  /** The player's own role id (from `state.cards[myId].role`). */
  role: string;
  /** This player's id (scopes the "attack already seen" memory). */
  playerId: string;
  /** False once the host has revealed this player's death. */
  alive?: boolean;
  /** `events[myId].killedAt`, when the attack has arrived. */
  killedAt?: number;
  /** True when that event is a day vote (`events[myId].cause === 'vote'`, #7). */
  votedOut?: boolean;
  /** Small text buttons under the card (the host's Sheriff button, or back to the Sheriff card). */
  actions?: { label: string; onClick: () => void }[];
  /** A calm line above the card (e.g. the game is over). */
  notice?: string;
  /** Set while this player is the Thief and its first-night turn is open (bugfix B3). */
  thiefTurn?: ThiefTurnProps;
  /** True while the reveal countdown covers the screen: a victim's attack waits for it (A1). */
  holdAttack?: boolean;
  /** True while the deal countdown covers the screen: "Your card has arrived" is announced after it (A2). */
  holdArrival?: boolean;
  /**
   * True once this phone watched the deal countdown finish live (A2's
   * `DealArrival.arrivedLive`), false after a refresh or late load. Exposed as
   * `data-arrived-live` on the card area; A3's arrival animation keys off it.
   */
  arrivedLive?: boolean;
  /** The deal this card belongs to (`DealArrival.dealAt`): A3's arrival plays once per deal. */
  dealAt?: number | null;
}

/**
 * The player's card: arrives face down, tap to reveal, tap again to hide; it
 * also hides itself `CARD_AUTO_HIDE_MS` after each reveal. Never persisted.
 */
export function CardScreen({
  name,
  code,
  role,
  playerId,
  alive = true,
  killedAt,
  votedOut = false,
  actions,
  notice,
  thiefTurn,
  holdAttack,
  holdArrival = false,
  arrivedLive = false,
  dealAt = null,
}: CardScreenProps) {
  const [faceUp, setFaceUp] = useState(false);
  // Playtest #6: while the Thief's turn is open the card stays up, so the Thief can compare it with the spares.
  const holdFaceUp = thiefTurn !== undefined;
  // Playtest #4: each reveal starts a fresh timer; hiding (by tap or timer) clears it.
  useEffect(() => {
    if (!faceUp || holdFaceUp) return;
    const timer = setTimeout(() => setFaceUp(false), CARD_AUTO_HIDE_MS);
    return () => clearTimeout(timer);
  }, [faceUp, holdFaceUp]);
  const reducedMotion = usePrefersReducedMotion();
  // A3: the dealer-style arrival plays only for a phone that watched the deal countdown finish.
  const arrives = arrivedLive && dealAt !== null;
  // B3: after the Thief's choice the new card is named once, in words. It shows face up
  // (playtest #6) and then hides itself like any card; any other new card arrives face down.
  const [shownRole, setShownRole] = useState(role);
  const [thiefOutcome, setThiefOutcome] = useState<string | null>(null);
  const [swapping, setSwapping] = useState(false);
  if (role !== shownRole) {
    setShownRole(role);
    setFaceUp(swapping && shownRole === 'thief');
    setSwapping(false);
    if (shownRole === 'thief') setThiefOutcome(`You are now the ${lookupRole(role).name}.`);
  }
  const onThiefPick = async (pick: ThiefPick) => {
    setSwapping(true);
    const done = (await thiefTurn?.onPick(pick)) ?? false;
    if (!done) setSwapping(false);
    return done;
  };
  // Unlocks the sound for the attack on iPhone: it needs an earlier tap.
  useAudioUnlock();
  // False during server render and hydration, true after: the live region fills in after mount.
  const mounted = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false,
  );
  if (!alive || killedAt !== undefined) {
    return (
      <AttackOverlay
        name={name}
        code={code}
        playerId={playerId}
        role={role}
        killedAt={killedAt}
        votedOut={votedOut}
        notice={notice}
        holdAttack={holdAttack}
      />
    );
  }
  // A2: under the deal countdown the card waits, unannounced, until the numbers are done.
  const announce = mounted && !holdArrival ? 'Your card has arrived' : '';

  return (
    <PageShell footer={<p className="caption center">Keep your screen away from your neighbours.</p>}>
      <div className="topbar">
        <span className="cardscreen__name">{name}</span>
        <CodePill code={code} joinOpen={false} />
      </div>
      {notice ? (
        <p className="notice notice--calm" role="status">
          {notice}
        </p>
      ) : null}
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
      <div className="cardscreen" data-arrived-live={arrivedLive ? 'true' : 'false'}>
        {/* Keyed on the deal: a new deal remounts the wrapper, so the one-shot animation plays again. */}
        <div
          key={dealAt ?? 'none'}
          className={arrives ? 'card-arrive' : undefined}
          data-arrive={arrives ? (reducedMotion ? 'reduced' : 'full') : undefined}
        >
          <RoleCard role={role} faceUp={faceUp} onToggle={() => setFaceUp((v) => !v)} nameTag="h1" />
        </div>
        {faceUp ? null : <h1 className="title title--md center">Your card has arrived</h1>}
        <p className="cardscreen__hint">
          {!faceUp ? 'Tap the card to flip it' : holdFaceUp ? 'Tap the card to hide it' : `Hides by itself in ${CARD_AUTO_HIDE_MS / 1000} seconds. Tap to hide it now.`}
        </p>
        {thiefOutcome ? (
          <p className="thief__outcome" role="status">
            {thiefOutcome}
          </p>
        ) : null}
        {thiefTurn ? <ThiefTurn spares={thiefTurn.spares} onPick={onThiefPick} /> : null}
        {actions?.map((a) => (
          <button key={a.label} type="button" className="textbtn" onClick={a.onClick}>
            {a.label}
          </button>
        ))}
      </div>
    </PageShell>
  );
}
