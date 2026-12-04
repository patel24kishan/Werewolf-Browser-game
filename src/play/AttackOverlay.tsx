'use client';
import { useId } from 'react';
import { lookupRole, usePrefersReducedMotion } from '@/card/RoleCard';
import { PageShell } from '@/ui/components';
import { VOTE_BLACKOUT_MS, VOTE_FADE_MS, useAttackPlayback } from './useAttackPlayback';

export interface AttackOverlayProps {
  name: string;
  code: string;
  playerId: string;
  /** The player's own role id. */
  role: string;
  /** `events[myId].killedAt`; undefined when the player is dead without an event to play. */
  killedAt?: number;
  /** A calm line above the card (e.g. the game is over). */
  notice?: string;
  /** True while the reveal countdown covers the screen: the attack waits for it (A1). */
  holdAttack?: boolean;
  /** True when the village voted this player out in the day (#7): a blackout, then the card, no claws. */
  votedOut?: boolean;
}

/** Three claw gashes on the 290 x 290 card, top left to bottom right: the cut, then its dark centre. */
const GASHES = [
  { cut: 'M40 60 Q136 136 196 284 Q104 166 40 60 Z', depth: 'M52 74 Q128 156 184 262', rip: 'M40 60 Q120 150 196 284' },
  { cut: 'M88 26 Q184 102 244 252 Q152 134 88 26 Z', depth: 'M100 40 Q176 122 232 230', rip: 'M88 26 Q168 116 244 252' },
  { cut: 'M140 8 Q226 80 280 214 Q194 112 140 8 Z', depth: 'M150 22 Q218 102 268 196', rip: 'M140 8 Q212 94 280 214' },
] as const;

/**
 * The night victim's screen: a red flash and the card shaking once, then the persistent
 * dead state. The card stays face down (the card back, torn by three claw gashes), so the
 * role is never on this screen. Reduced motion skips straight to the static frame.
 *
 * Voted out in the day (#7): the screen goes black with "You were voted out"
 * (with the vibration or red flash), then the black fades away to show the
 * card, with no claws. Reduced motion keeps the black screen but drops the fade.
 */
export function AttackOverlay({ name, code, playerId, role, killedAt, notice, holdAttack = false, votedOut = false }: AttackOverlayProps) {
  const reduced = usePrefersReducedMotion();
  const voteMs = VOTE_BLACKOUT_MS + VOTE_FADE_MS;
  const { playing, strong } = useAttackPlayback(code, playerId, killedAt, holdAttack, votedOut ? voteMs : undefined);
  const info = lookupRole(role);
  const animate = playing && !reduced;
  // The gashes open through an SVG mask; its id must be unique and valid in url(#…).
  const maskId = `claw-rip-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  return (
    <PageShell>
      <div className="dead-bg" aria-hidden="true" />
      {votedOut && playing ? (
        <div className="vote-blackout" data-testid="vote-blackout" aria-hidden="true" style={{ animationDuration: `${voteMs}ms` }}>
          <p className="title title--md center vote-blackout__text">You were voted out</p>
        </div>
      ) : null}
      {animate ? <div className="attack-flash" data-strong={strong ? 'true' : 'false'} aria-hidden="true" /> : null}
      <p className="sr-only" aria-live="assertive">
        {playing ? (votedOut ? 'You were voted out.' : 'You were killed in the night.') : ''}
      </p>
      <div className="topbar">
        <span className="cardscreen__name">{name}</span>
        <span className="dead-pill">Dead</span>
      </div>
      {notice ? (
        <p className="notice notice--calm" role="status">
          {notice}
        </p>
      ) : null}
      <div
        className="dead"
        data-playing={animate && !votedOut ? 'true' : 'false'}
        data-reduced={reduced ? 'true' : 'false'}
        data-cause={votedOut ? 'vote' : 'night'}
      >
        <h1 className="title title--md center dead__title">{votedOut ? 'The village voted you out' : 'The wolves got you'}</h1>
        {votedOut ? (
          <div className="dead-card">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={info.art ? `/cards/${info.art}` : '/cards/card-back.png'} alt={`Your card: ${info.name}`} draggable={false} />
          </div>
        ) : (
          <div className="dead-card" data-face="down">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/cards/card-back.png" alt="Your card, face down, torn by claws" draggable={false} />
            <svg className="dead-card__claws" viewBox="0 0 290 290" aria-hidden="true" data-testid="claws">
              <defs>
                <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="290" height="290">
                  <g className="dead-card__rip" fill="none" stroke="#fff" strokeWidth="44" strokeLinecap="round">
                    {GASHES.map((g) => (
                      <path key={g.rip} d={g.rip} />
                    ))}
                  </g>
                </mask>
              </defs>
              <g mask={`url(#${maskId})`}>
                <g className="dead-card__gash">
                  {GASHES.map((g) => (
                    <path key={g.cut} d={g.cut} />
                  ))}
                </g>
                <g className="dead-card__gash-depth">
                  {GASHES.map((g) => (
                    <path key={g.depth} d={g.depth} />
                  ))}
                </g>
              </g>
            </svg>
          </div>
        )}
        <div className="dead__text">
          <p className="dead__lead">{votedOut ? 'You were voted out.' : 'You were killed in the night.'}</p>
          <p className="dead__body">
            {votedOut
              ? 'Show your card to the table, then stay silent for the rest of the game.'
              : 'Your card stays hidden. Stay silent for the rest of the game.'}
          </p>
        </div>
      </div>
    </PageShell>
  );
}
