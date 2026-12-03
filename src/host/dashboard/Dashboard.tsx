'use client';
import { useState } from 'react';
import { Button, PageShell } from '@/ui/components';
import { CardOverlay } from './CardOverlay';
import { ConfirmKillsSheet } from './ConfirmKillsSheet';
import { PotionTracker } from './PotionTracker';
import { ThiefControl } from './ThiefControl';
import { VoteOutSheet } from './VoteOutSheet';
import { lockLabel, type DashPlayer, type DashPotions, type DashStatus, type DashThief, type PotionToggle } from './types';

export interface DashboardProps {
  status: DashStatus;
  players: DashPlayer[];
  busy: boolean;
  error: string | null;
  /** Opens the Assign Sheriff screen. Absent when the Sheriff is switched off. */
  onSheriff?: () => void;
  /** Opens the "End game?" confirmation. */
  onEndGame?: () => void;
  onToggleKilled: (playerId: string) => void;
  onNightFalls: () => void;
  onLockIn: () => void;
  /** The Witch's potions. Absent when the Witch is not in the deck (the block is then hidden). */
  potions?: DashPotions;
  /** Marks a potion used or available again. Required for the potion block to show. */
  onTogglePotion?: PotionToggle;
  /** The Thief's turn, on the first night of a game with the Thief (playtest #6). Absent otherwise (the block is hidden). */
  thief?: DashThief;
  /** True while "Open the Thief's turn" is being written. */
  thiefBusy?: boolean;
  /** Opens the Thief's turn, so the Thief's phone shows the spare cards. */
  onOpenThief?: () => void;
  /** Records the day's vote (playtest #7): the village voted this player out. */
  onVoteOut?: (playerId: string) => void;
  /** True while a vote-out is being written. */
  voteBusy?: boolean;
}

const TITLES: Record<DashStatus, string> = {
  dealt: 'Cards dealt',
  night: 'Night',
  day: 'Day',
};

/** Host dashboard: the player list, Killed toggles (unlocked night only), card overlay and the primary button. */
export function Dashboard({
  status,
  players,
  busy,
  error,
  onSheriff,
  onEndGame,
  onToggleKilled,
  onNightFalls,
  onLockIn,
  potions,
  onTogglePotion,
  thief,
  thiefBusy = false,
  onOpenThief,
  onVoteOut,
  voteBusy = false,
}: DashboardProps) {
  const [open, setOpen] = useState<{ id: string; opener: HTMLElement } | null>(null);
  const [confirming, setConfirming] = useState(false);
  // #7: the player the host marked as voted out (not sent until confirmed). One at a time.
  const [votePick, setVotePick] = useState<string | null>(null);
  const [confirmingVote, setConfirmingVote] = useState(false);
  const night = status === 'night';
  const voting = status === 'day' && onVoteOut !== undefined;
  const voted = voting ? players.find((p) => p.id === votePick && p.alive) : undefined;
  const victims = players.filter((p) => p.alive && p.killed);
  const sheriffDead = players.some((p) => p.sheriff && !p.alive);
  const openPlayer = open ? players.find((p) => p.id === open.id) : undefined;

  return (
    <PageShell
      footer={
        <>
          {night ? (
            <Button variant="danger" onClick={() => setConfirming(true)}>
              {lockLabel(victims.length)}
            </Button>
          ) : voted ? (
            <Button variant="danger" onClick={() => setConfirmingVote(true)}>
              Confirm: {voted.name} is voted out
            </Button>
          ) : (
            <Button busy={busy} busyLabel="Starting…" onClick={onNightFalls}>
              Night falls
            </Button>
          )}
          {onEndGame ? (
            <Button variant="secondary" disabled={busy} onClick={onEndGame}>
              End game
            </Button>
          ) : null}
        </>
      }
    >
      <div className="dash__head dash__head--row">
        <div className="dash__head">
          <p className="dash__eyebrow">Host dashboard</p>
          <h1 className="dash__title">{TITLES[status]}</h1>
        </div>
        {onSheriff ? (
          <button type="button" className="btn btn--small" onClick={onSheriff}>
            Sheriff
          </button>
        ) : null}
      </div>
      {onSheriff && sheriffDead ? (
        <div className="notice notice--sheriff" role="status">
          <p>The Sheriff died. Ask them to name a successor.</p>
          <button type="button" className="btn btn--small" onClick={onSheriff}>
            Choose the new Sheriff
          </button>
        </div>
      ) : null}
      <p className="hint">
        Tap a name to see their card.
        {night ? (
          <>
            {' '}
            Switch on <b className="hint__danger">Killed</b> for tonight&apos;s victims.
          </>
        ) : voting ? (
          <>
            {' '}
            Tap <b className="hint__danger">Voted out</b> for the player the village voted out. A tie? Tap Night falls.
          </>
        ) : null}
      </p>
      {night && thief && onOpenThief ? <ThiefControl thief={thief} busy={thiefBusy} onOpen={onOpenThief} /> : null}
      {potions && onTogglePotion ? <PotionTracker potions={potions} onToggle={onTogglePotion} /> : null}
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
      <ul className="rows rows--tight" aria-label="Players">
        {players.map((p) => {
          const canToggle = night && p.alive;
          const picked = voted?.id === p.id;
          const killed = p.alive && (p.killed || picked);
          return (
            <li key={p.id} className={!p.alive ? 'drow drow--dead' : killed ? 'drow drow--killed' : 'drow'}>
              <button type="button" className="drow__name" aria-haspopup="dialog" onClick={(e) => setOpen({ id: p.id, opener: e.currentTarget })}>
                <span className="drow__label">{p.name}</span>
                {p.sheriff ? (
                  <span className="drow__badge">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M12 2l3 6.6 7.2.8-5.4 4.9 1.5 7.1L12 17.8 5.7 21.4l1.5-7.1L1.8 9.4l7.2-.8z" />
                    </svg>
                    Sheriff
                  </span>
                ) : null}
                {p.alive ? null : <span className="drow__dead">Dead</span>}
              </button>
              {voting && p.alive ? (
                <button
                  type="button"
                  className={picked ? 'ktoggle ktoggle--on' : 'ktoggle'}
                  aria-pressed={picked}
                  aria-label={`Voted out: ${p.name}`}
                  onClick={() => setVotePick(picked ? null : p.id)}
                >
                  Voted out
                </button>
              ) : (
                <label className={killed ? 'ktoggle ktoggle--on' : canToggle ? 'ktoggle' : 'ktoggle ktoggle--off'}>
                  <input type="checkbox" aria-label={`Killed: ${p.name}`} checked={killed} disabled={!canToggle} onChange={() => onToggleKilled(p.id)} />
                  Killed
                </label>
              )}
            </li>
          );
        })}
      </ul>
      {open && openPlayer ? <CardOverlay name={openPlayer.name} role={openPlayer.role} note={openPlayer.wasThief ? 'Swapped from the Thief' : undefined} returnTo={open.opener} onClose={() => setOpen(null)} /> : null}
      {confirmingVote && voted && onVoteOut ? (
        <VoteOutSheet
          player={voted}
          busy={voteBusy}
          onCancel={() => setConfirmingVote(false)}
          onConfirm={() => {
            setConfirmingVote(false);
            setVotePick(null);
            onVoteOut(voted.id);
          }}
        />
      ) : null}
      {confirming && night ? (
        <ConfirmKillsSheet victims={victims} busy={busy} onUndo={onToggleKilled} onCancel={() => setConfirming(false)} onConfirm={onLockIn} />
      ) : null}
    </PageShell>
  );
}
