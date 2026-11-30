'use client';
/**
 * "Setup help" dropdown (bugfix E7, mockup `design/mockups/host-setup-help-dropdown.png`).
 * A closed row that opens topics in place. Roles and the card mix come from the
 * game data (`roles.json`, `card-mix.json`), so the help always matches the game.
 */
import { useId, useRef, useState } from 'react';
import { DEALT_ROLE_IDS, THIEF_EXTRA_VILLAGERS, getRole, type RoleId } from '@/game';
import cardMixData from '@/game/data/card-mix.json';
import { Guide } from '@/guide/Guide';

interface MixRow {
  readonly werewolves: number;
  readonly seer: number;
}

const MIX_ROWS: readonly { players: number; werewolves: number; seer: number }[] = Object.entries(cardMixData as Record<string, MixRow>)
  .map(([players, row]) => ({ players: Number(players), werewolves: row.werewolves, seer: row.seer }))
  .sort((a, b) => a.players - b.players);

/** How many rows above and below the current count the table shows. */
const TABLE_SPAN = 2;

type TopicId = 'roles' | 'werewolves' | 'thief' | 'sheriff';

export interface SetupHelpProps {
  playerCount: number;
  /** Review deck: only these roles are listed under "What each role does". Omit for every dealt role. */
  deckRoles?: readonly RoleId[];
}

function Chevron({ className }: { className: string }) {
  return (
    <svg className={className} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

export function SetupHelp({ playerCount, deckRoles }: SetupHelpProps) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [topic, setTopic] = useState<TopicId | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const guideBtnRef = useRef<HTMLButtonElement>(null);

  const roleIds = deckRoles ? DEALT_ROLE_IDS.filter((id) => deckRoles.includes(id)) : DEALT_ROLE_IDS;

  const index = MIX_ROWS.findIndex((r) => r.players === playerCount);
  const centre = index >= 0 ? index : 0;
  const start = Math.max(0, Math.min(centre - TABLE_SPAN, MIX_ROWS.length - (2 * TABLE_SPAN + 1)));
  const tableRows = MIX_ROWS.slice(start, start + 2 * TABLE_SPAN + 1);

  const toggleTopic = (id: TopicId) => setTopic((t) => (t === id ? null : id));
  const panelId = `${uid}-panel`;
  const topicBtn = (id: TopicId, label: string) => (
    <button type="button" className="shelp__topic" aria-expanded={topic === id} aria-controls={`${uid}-${id}`} onClick={() => toggleTopic(id)}>
      <span>{label}</span>
      <Chevron className="shelp__chev" />
    </button>
  );

  return (
    <div className="shelp" data-open={open}>
      <button
        type="button"
        className="shelp__head"
        aria-label="Setup help"
        aria-describedby={`${panelId}-sub`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="shelp__icon" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="9.5" />
            <path d="M9.4 9.3a2.7 2.7 0 0 1 5.2.9c0 1.8-2.6 2.2-2.6 3.9M12 17.2h.01" />
          </svg>
        </span>
        <span className="switch-row__text">
          <span className="switch-row__title">Setup help</span>
          <span id={`${panelId}-sub`} className="switch-row__sub">
            Roles, card mix, the Thief, the Sheriff
          </span>
        </span>
        <Chevron className="shelp__chev shelp__chev--head" />
      </button>
      {open ? (
        <div id={panelId} className="shelp__panel">
          {topicBtn('roles', 'What each role does')}
          {topic === 'roles' ? (
            <ul id={`${uid}-roles`} className="shelp__body shelp__roles" aria-label="Roles">
              {roleIds.map((id) => {
                const role = getRole(id);
                return (
                  <li key={id} className="shelp__role">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/cards/${role.art}`} alt="" width={36} height={36} />
                    <span>
                      <b>{role.name}</b>
                      <span className="shelp__power">{role.power}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : null}

          {topicBtn('werewolves', 'How many Werewolves?')}
          {topic === 'werewolves' ? (
            <div id={`${uid}-werewolves`} className="shelp__body">
              <p>The suggested mix (8 or more players follows the rulebook). Each special role replaces a Villager; use − and + in Card mix to change the Werewolves.</p>
              <table className="shelp__table">
                <thead>
                  <tr>
                    <th scope="col">Players</th>
                    <th scope="col">Werewolves</th>
                    <th scope="col">Seer</th>
                  </tr>
                </thead>
                <tbody>
                  {tableRows.map((r) => (
                    <tr key={r.players} aria-current={r.players === playerCount ? 'true' : undefined}>
                      <td>{r.players}</td>
                      <td>{r.werewolves}</td>
                      <td>{r.seer}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {topicBtn('thief', `Why the Thief adds ${THIEF_EXTRA_VILLAGERS} cards`)}
          {topic === 'thief' ? (
            <div id={`${uid}-thief`} className="shelp__body">
              <p>
                With the Thief, {THIEF_EXTRA_VILLAGERS} extra Villager cards go into the deck. After the deal the {THIEF_EXTRA_VILLAGERS} leftover cards wait face
                down. On the first night the Thief may swap their card for one of them, and must if both are Werewolves.
              </p>
            </div>
          ) : null}

          {topicBtn('sheriff', 'Sheriff: dealt or voted?')}
          {topic === 'sheriff' ? (
            <div id={`${uid}-sheriff`} className="shelp__body">
              <p>The Sheriff card is never dealt. After the deal the table votes for a Sheriff and you give them the card in the app. Their vote counts as two.</p>
            </div>
          ) : null}

          <button ref={guideBtnRef} type="button" className="shelp__topic shelp__topic--guide" aria-haspopup="dialog" onClick={() => setGuideOpen(true)}>
            <span>Open full guide</span>
            <Chevron className="shelp__chev shelp__chev--side" />
          </button>
        </div>
      ) : null}
      {guideOpen ? (
        <Guide
          onClose={() => {
            setGuideOpen(false);
            guideBtnRef.current?.focus();
          }}
        />
      ) : null}
    </div>
  );
}
