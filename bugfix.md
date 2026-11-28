# Bug fixes and enhancements

This is the working list for the UX round on branch `fix/user-experience`. You send the
items and Claude files each one under a category. Nothing gets built until you say go.

## Categories

| Category | Means |
|---|---|
| **Bug** | The flow is broken or wrong: a button doesn't work, a screen shows the wrong state, data is lost |
| **UI** | Looks wrong or reads badly: layout, spacing, colour, text, sizes, alignment |
| **Animation** | Motion or feedback: transitions, the card flip, the attack effect, loading states |
| **Enhancement** | Something new or changed that isn't broken today |

**Priority:** P1 blocks or confuses a game, P2 should fix, P3 nice to have.
**Status:** Open → In progress → Fixed (tested) → Deployed.

## Bug

| ID | Screen | Issue | Priority | Status |
|---|---|---|---|---|
| B1 | All player screens (/play) | **Host disconnect screen.** When the host refreshes or closes the browser, players get no signal and keep waiting on a frozen screen. Track the host's connection (an onDisconnect flag, like players already have) and show players a "Host disconnected, waiting for them to rejoin" screen. It clears on its own when the host is back. Players keep their card and game state underneath | P1 | Open |
| B2 | Start (/), host flow | **Host rejoin after closing the browser.** A refresh already keeps `/host?code=XXXX` and the same guest ID, so the host lands back in the room. Closing the browser loses that URL, and nothing remembers the room. Save the last room code on the device and show "Rejoin game XXXX" on Start while that room still exists and this phone is still its host | P1 | Open |
| B3 | Night 1, Thief's phone + host | **The Thief can't swap.** The rules are written (`design/rules/02-roles.md` and `05-rulings-and-edge-cases.md`): on the first night the Thief looks at the 2 leftover cards and may swap for one, and **must** swap if both are Werewolves; the card given up leaves the game unseen. The app deals the 2 spares and stores them (host-only), but no screen ever shows them and there is no swap action, so the Thief is a plain Villager in practice. **Fix (decided: on the Thief's own phone, not the host's dashboard):** on night 1 the Thief's phone shows "Your turn: the 2 spare cards" with "Take this card" on each and "Keep my card", which is hidden when both are Werewolves. The swap rewrites the Thief's card and the dashboard shows the new role. Works when the host is playing too, because it runs on the Thief's phone. Needs a security-rule change so the Thief, and only the Thief, can read the spares once | P1 | Open |

## UI

| ID | Screen | Issue | Priority | Status |
|---|---|---|---|---|

## Animation

| ID | Screen | Issue | Priority | Status |
|---|---|---|---|---|
| A1 | Reveal, all player screens (/play) | **Dramatic reveal countdown.** When the host taps REVEAL, every player's screen goes black, counts down 3, 2, 1 in sync, then shows who was killed. Today only the victims' phones react, and everyone else sees nothing, so this changes an earlier decision. The countdown is timed from a reveal time the host writes, so all phones count down together. The victim's phone then plays the attack animation as it does now. Reduced-motion users get the countdown without the motion. Decided: show the victim's name only, never the role. Still open: what shows when nobody died (suggested: "Everyone survived the night") | P2 | Open |
| A2 | Deal, all player screens (/play) | **Deal countdown.** When the host taps Start and the cards are dealt, every phone shows a 3, 2, 1 countdown in sync, then the card arrives face down, ready to tap and flip. A playing host sees it too, and a moderating host sees it before the dashboard opens. Uses the same synced countdown as A1, timed from a deal time the host writes, so both are built once. A phone that joins or refreshes after the countdown goes straight to its card. Reduced-motion users get the numbers without the motion | P2 | Open |
| A3 | Deal, card screen (/play) | **Dealer-style card arrival.** Right after the A2 countdown, the face-down card slides in from above the top of the screen, as if a poker dealer flicked it across the table. It spins slightly as it travels, lands with a small settle and a soft shadow, then sits ready to tap and flip. About 0.6 s, animated with transform only so it stays smooth on older phones. Plays once per deal, not on refresh. Reduced-motion users get a simple fade-in. Built together with A2 | P2 | Open |

## Enhancement

| ID | Screen | Issue | Priority | Status |
|---|---|---|---|---|
| E1 | Host dashboard, night | **Witch potion tracker.** The rules are written: `design/rules/02-roles.md`, `roles.json` and the in-app guide. The app already allows the outcomes, because the host can lock in a night with 0, 1 or 2+ Killed. But nothing tracks the potions, so the host has to remember whether each one is used. When the Witch is in the deck, show "Heal potion" and "Poison potion" on the dashboard, each marked used for the rest of the game once spent. Host-only, never shown to players. Decided: potions only, easy to read at a glance. No call-order prompt | P2 | Open |
| E2 | Host lobby, Join name, Player lobby, Card screen | **Tap the game code to show its QR code.** Make the room-code pill (e.g. `K7QX`) a button on every screen it appears on, for the host and every player. Tapping it opens the session's QR code (the same `/join?code=` link as the host's Session screen) full screen with the code in large text and a close button, so any phone can let a latecomer join. Screens: the `pill` in `LobbyStep` and `NameStep`, and the "Game K7QX" text in `RolesStep`, `PlayerLobby` and `CardScreen`, which should become the same pill. Decided: the button shows on every screen, including during a game. Joining works only in the lobby, so after the deal the QR view adds a line such as "New players can join when the next game is set up", and a scan in that state gets "game already started" | P2 | Open |
| E3 | Back end (Firebase) | **Room garbage collector.** Today a room is deleted only when the host taps "End session" on Game over. Rooms where everyone just closes the browser stay in the database forever (the 5 debug rooms from launch are still there). Delete a room when the session ends or when nobody in it has been active for 12 hours. **Activity:** add a `lastActive` server timestamp that the host's actions and each player's connect/disconnect update. **Who deletes (decided: GitHub Actions, stay on Spark):** the free Spark plan has no Cloud Functions, so a scheduled GitHub Actions job (hourly, free) running a small Node script with the Firebase Admin SDK. It deletes every room whose newest activity is over 12 hours old. It needs a Firebase service-account key stored as a GitHub secret, which you create. **QR code:** nothing to delete. It is never stored; each phone draws it from the room code, so once the room is gone a scan shows "game not found". **Usage note:** a room is a few KB against 1 GB of free storage, so this is hygiene; it won't noticeably lower the download meter. **Leftover data that goes with a room:** (1) on each phone, the per-room Sheriff-step flag in sessionStorage and the saved "last room" code from B2 are cleared once that room is gone; (2) in Firebase Auth, every visit makes a guest account and they pile up, so the same job also deletes guest accounts not signed in for 30 days that aren't in any live room | P2 | Open |
| E4 | Start (/) | **Visit counter on the main page.** This is a portfolio project, so show a running total on Start. Decided: visits only, as a small pill at the top left of the top bar, opposite the "?" button, with the number in gold and the word "visits". Mockup: `design/mockups/start-visits-counter.png`. **How:** a single number at `/stats/visits` in the Realtime Database, increased with Firebase's atomic `increment(1)`. Anyone may read it. The security rule allows a write only when the new value is exactly the old value + 1, so nobody can set it to a fake number. The E3 cleanup job never touches `/stats`. **What counts as a visit:** one per browser per day, remembered on the device, so refreshes and back-and-forth don't inflate it. **Limit:** a determined person could still bump it by hand one at a time; that's acceptable for a portfolio counter. | P2 | Open |
| E5 | Start (/) | **"Games played" counter.** Dropped: you chose to show the visits count only (E4) | - | Dropped |
| E6 | Host setup, Players & roles + Review deck | **Host chooses the Werewolf count.** Today the player count fixes the Werewolf/Seer/Villager split from the card-mix table. The rules already allow any mix ("Any mix is allowed", `03-setup-and-card-mix.md`). **Decided: just −/+ buttons, with no "custom mix" tag, Reset link or warning note.** A "Card mix" box on Players & roles, between the player count and Special roles: a Werewolves row with −/+ that starts at the suggested count ("Suggested for 9: 2"), a Seer row (always 1), and a line "Villagers fill the rest: N Villagers in this deck". It replaces the old "From the rulebook…" hint line. Review deck simply shows the new counts. Limits: at least 1 Werewolf, fewer Werewolves than everyone else (+ stops at 4 for 9 players), and the total always equals players (+2 with the Thief). Changing the player count resets Werewolves to the suggested number. Mockup: `design/mockups/host-card-count.png` | P2 | Open |
| E7 | Host setup: Players & roles, Review deck | **Setup help dropdown.** Today the "?" guide is only on the host's Session screen, and it opens full screen. Decided: an in-page dropdown row, not a top-bar menu. On Players & roles it sits under the role tiles and the Sheriff switch; on Review deck it sits under the deck summary. Closed, it reads "Setup help: Roles, card mix, the Thief, the Sheriff". Tapping it opens topics in place: What each role does, How many Werewolves? (the rulebook table, with the current player count highlighted), Why the Thief adds 2 cards, Sheriff: dealt or voted?, and Open full guide. Content comes from `roles.json` and `card-mix.json`, so it always matches the game. Mockup: `design/mockups/host-setup-help-dropdown.png` | P2 | Open |

## Already known (from the 2026-11-27 hand-off)

| ID | Category | Screen | Issue | Priority | Status |
|---|---|---|---|---|---|
| K1 | Bug | /join, /play, /host | Firebase Hosting caches these pages for 1 hour, so after a deploy, phones can show the old version. Fix: a `no-cache` header for extensionless page URLs in `firebase.json` | P2 | Open |
