'use client';
import { getRole, type SpecialRoleId } from '@/game';
import { cardMixInfo } from '../deckInfo';

export interface CardMixBoxProps {
  playerCount: number;
  specialRoles: readonly SpecialRoleId[];
  /** The chosen Werewolf count. */
  werewolves: number;
  onWerewolves: (n: number) => void;
}

/**
 * The "Card mix" box on Players & roles (bugfix E6, mockup
 * `design/mockups/host-card-count.png`): a Werewolves row with −/+ that starts at
 * the suggested count, the Seer row (always 1) and how many Villagers fill the rest.
 */
export function CardMixBox({ playerCount, specialRoles, werewolves, onWerewolves }: CardMixBoxProps) {
  const info = cardMixInfo(playerCount, specialRoles, werewolves);
  if (!info) return null;
  return (
    <section className="section" aria-labelledby="mix-h">
      <h2 id="mix-h" className="section-title">
        Card mix
      </h2>
      <div className="mix">
        <div className="mix__row">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/cards/${getRole('werewolf').art}`} alt="" />
          <span className="mix__text">
            <span className="mix__title">Werewolves</span>
            <span className="mix__sub">
              Suggested for {playerCount}: {info.suggested}
            </span>
          </span>
          <span className="mix__stepper" role="group" aria-label="Werewolves">
            <button
              type="button"
              className="mix__btn"
              aria-label="Fewer Werewolves"
              disabled={!info.canRemove}
              onClick={() => onWerewolves(info.werewolves - 1)}
            >
              −
            </button>
            <span className="mix__value" data-testid="werewolf-count" aria-live="polite">
              {info.werewolves}
            </span>
            <button
              type="button"
              className="mix__btn"
              aria-label="More Werewolves"
              disabled={!info.canAdd}
              onClick={() => onWerewolves(info.werewolves + 1)}
            >
              +
            </button>
          </span>
        </div>
        <div className="mix__row">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/cards/${getRole('seer').art}`} alt="" />
          <span className="mix__text">
            <span className="mix__title">Seer</span>
            <span className="mix__sub">Always {info.seer}</span>
          </span>
          <span className="mix__value mix__value--fixed" data-testid="seer-count">
            {info.seer}
          </span>
        </div>
        <p className="mix__villagers" data-testid="villager-line" aria-live="polite">
          Villagers fill the rest: <b>{info.villagers === 1 ? '1 Villager' : `${info.villagers} Villagers`}</b> in this deck.
        </p>
      </div>
    </section>
  );
}
