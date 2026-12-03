'use client';
import { useEffect, useId, useRef } from 'react';
import { lookupRole } from '@/card/RoleCard';
import { Button } from '@/ui/components';
import type { DashPlayer } from './types';

export interface VoteOutSheetProps {
  /** The player the village voted out. */
  player: DashPlayer;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * "Vote out Ben?" (playtest #7): the host confirms the table's vote. Escape and
 * Go back change nothing; confirming kills the player at once.
 */
export function VoteOutSheet({ player, busy, onCancel, onConfirm }: VoteOutSheetProps) {
  const titleId = useId();
  const sheetRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const info = lookupRole(player.role);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();
    return () => previous?.focus();
  }, []);

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onCancel();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = sheetRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled)');
    if (!items || items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div className="sheet-backdrop" onClick={onCancel} onKeyDown={onKeyDown}>
      <div ref={sheetRef} className="sheet sheet--danger" role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={(e) => e.stopPropagation()}>
        <div className="sheet__grabber" aria-hidden="true" />
        <h2 id={titleId} className="title title--md">
          Vote out {player.name}?
        </h2>
        <p className="lede lede--sm">
          {player.name}&apos;s phone goes black and says they were voted out, then shows their card. This can&apos;t be undone.
        </p>
        <ul className="rows" aria-label="Voted out">
          <li className="kill-row">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={info.art ? `/cards/${info.art}` : '/cards/card-back.png'} alt="" />
            <span className="kill-row__text">
              <b>{player.name}</b>
              <span>{info.name} · voted out by the village</span>
            </span>
          </li>
        </ul>
        <div className="sheet__actions">
          <button ref={cancelRef} type="button" className="btn btn--surface" onClick={onCancel}>
            Go back
          </button>
          <Button variant="danger" busy={busy} busyLabel="Voting out…" onClick={onConfirm}>
            Vote out
          </Button>
        </div>
      </div>
    </div>
  );
}
