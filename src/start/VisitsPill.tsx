'use client';
import { useEffect, useState } from 'react';
import { getVisitCounter } from '@/net';
import { browserStorage, formatVisits, loadVisitCount, localDayKey } from './visits';

/** Counts today's visit (once per browser per day) and resolves with the total. Never signs in. */
function defaultLoad(): Promise<number | null> {
  return loadVisitCount({ counter: getVisitCounter(), storage: browserStorage(), today: localDayKey() });
}

/**
 * The running visit total in the Start top bar: "1,284 visits". Renders nothing
 * until the number is known, and stays hidden on any error. Informational text,
 * not a control.
 */
export function VisitsPill({ load = defaultLoad }: { load?: () => Promise<number | null> }) {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    let pending: Promise<number | null>;
    try {
      pending = load();
    } catch {
      return; // e.g. backend not configured: stay hidden
    }
    pending.then(
      (value) => {
        if (active) setCount(value);
      },
      () => undefined, // hide silently
    );
    return () => {
      active = false;
    };
  }, [load]);

  if (count === null) return null;
  const label = formatVisits(count);
  return (
    <span className="visits-pill" role="note" aria-label={label}>
      <span className="visits-pill__count" aria-hidden="true">
        {count.toLocaleString('en-US')}
      </span>
      <span className="visits-pill__label" aria-hidden="true">
        {count === 1 ? 'visit' : 'visits'}
      </span>
    </span>
  );
}
