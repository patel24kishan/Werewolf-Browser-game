'use client';
import type { Potion } from '@/game';
import type { DashPotions, PotionToggle } from './types';

const POTIONS: ReadonlyArray<{ potion: Potion; name: string; key: keyof DashPotions }> = [
  { potion: 'heal', name: 'Heal potion', key: 'healUsed' },
  { potion: 'poison', name: 'Poison potion', key: 'poisonUsed' },
];

/** Check in a circle: the potion is still available. */
function AvailableIcon() {
  return (
    <svg className="potion__icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12.5l2.7 2.7L16 9.8" />
    </svg>
  );
}

/** Struck-through circle: the potion is spent. */
function UsedIcon() {
  return (
    <svg className="potion__icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M5.6 18.4L18.4 5.6" />
    </svg>
  );
}

/**
 * Host-only Witch potion tracker: one toggle button per potion. Pressed means
 * used; tapping again marks it available (undo a mis-tap). The state is shown as
 * text and an icon, never by colour alone.
 */
export function PotionTracker({ potions, onToggle }: { potions: DashPotions; onToggle: PotionToggle }) {
  return (
    <section className="potions" aria-labelledby="potions-title">
      <h2 id="potions-title" className="potions__title">
        Witch potions
      </h2>
      <div className="potions__row">
        {POTIONS.map(({ potion, name, key }) => {
          const used = potions[key];
          return (
            <button
              key={potion}
              type="button"
              className={used ? 'potion potion--used' : 'potion'}
              aria-pressed={used}
              aria-label={`${name} used`}
              onClick={() => onToggle(potion, !used)}
            >
              {used ? <UsedIcon /> : <AvailableIcon />}
              <span className="potion__text">
                <span className="potion__name">{name}</span>
                <span className="potion__state" aria-hidden="true">
                  {used ? 'Used' : 'Available'}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
