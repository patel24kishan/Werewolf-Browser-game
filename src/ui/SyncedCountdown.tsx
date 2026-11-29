'use client';
/**
 * The full-screen synced countdown (bugfix A1; A2's deal countdown reuses it):
 * the screen goes black, a big gold number counts down in step with every
 * other phone (`useSyncedCountdown`), then the result shows until the player
 * taps Continue (or presses Escape) or the result time runs out.
 *
 * Like the host-away overlay it never replaces the screen: `children` stays
 * mounted underneath, `inert` while covered, and is told whether it is covered
 * so it can hold anything that must wait for the countdown (the victim's
 * attack animation, A1; the card's arrival, A2).
 *
 * Accessibility: a modal dialog named by `label`, focused once when it opens
 * (the screen underneath is inert, so focus has nowhere else to be). The
 * numbers are `aria-hidden`; the result sits in a polite live region that is
 * empty until then, so it is announced once. Reduced motion: the numbers swap
 * without the scale and fade pulse.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { usePrefersReducedMotion } from '@/card/RoleCard';
import { Button } from './components';
import { REVEAL_COUNTDOWN, useSyncedCountdown, type CountdownPhase, type CountdownTiming } from './useSyncedCountdown';

export interface SyncedCountdownProps {
  /** Server time the countdown starts at (e.g. `state.reveal.at`); null for none. */
  startAt: number | null;
  /** `RoomView.serverTimeOffset`. Default 0. */
  offsetMs?: number;
  /** This phone's clock (tests). Default `Date.now`. */
  now?: () => number;
  /** Default `REVEAL_COUNTDOWN`. */
  timing?: CountdownTiming;
  /** The dialog's accessible name. */
  label: string;
  /** Shown after the numbers, for `timing.resultMs`, and announced once. */
  result?: ReactNode;
  /** The Continue button's text. */
  continueLabel?: string;
  /** The screen underneath. `covered` is true while the countdown shows. */
  children: (covered: boolean) => ReactNode;
}

/** True while `phase` puts the overlay on screen. */
function showing(phase: CountdownPhase): boolean {
  return phase.kind === 'lead' || phase.kind === 'count' || phase.kind === 'result';
}

/** See the module comment. */
export function SyncedCountdown({
  startAt,
  offsetMs,
  now,
  timing = REVEAL_COUNTDOWN,
  label,
  result,
  continueLabel = 'Continue',
  children,
}: SyncedCountdownProps) {
  const phase = useSyncedCountdown(startAt, { offsetMs, now, timing });
  // Continue closes this countdown on this phone only; a new start time opens again.
  const [dismissedFor, setDismissedFor] = useState<number | null>(null);
  const covered = showing(phase) && !(startAt !== null && dismissedFor === startAt);
  const dismiss = () => setDismissedFor(startAt);

  return (
    <>
      <div className="countdown-under" inert={covered}>
        {children(covered)}
      </div>
      {covered ? (
        <CountdownOverlay phase={phase} label={label} stepMs={timing.stepMs} result={result} continueLabel={continueLabel} onContinue={dismiss} />
      ) : null}
    </>
  );
}

interface CountdownOverlayProps {
  phase: CountdownPhase;
  label: string;
  stepMs: number;
  result?: ReactNode;
  continueLabel: string;
  onContinue: () => void;
}

function CountdownOverlay({ phase, label, stepMs, result, continueLabel, onContinue }: CountdownOverlayProps) {
  const reduced = usePrefersReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  const atResult = phase.kind === 'result';

  return (
    <div
      ref={ref}
      className="countdown"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabIndex={-1}
      data-testid="synced-countdown"
      data-motion={reduced ? 'reduced' : 'full'}
      data-phase={phase.kind}
      onKeyDown={(event) => {
        if (atResult && event.key === 'Escape') onContinue();
      }}
    >
      {phase.kind === 'count' ? (
        // A new key per number restarts the pulse.
        <span key={phase.value} className="countdown__num" aria-hidden="true" style={{ animationDuration: `${stepMs}ms` }}>
          {phase.value}
        </span>
      ) : null}
      <div className="countdown__result" aria-live="polite">
        {atResult ? result : null}
      </div>
      {atResult ? (
        <div className="countdown__actions">
          <Button onClick={onContinue}>{continueLabel}</Button>
        </div>
      ) : null}
    </div>
  );
}
