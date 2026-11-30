<p align="center">
  <img src="assets/screenshots/carousel.gif" width="760" alt="Werewolf Companion screens, one at a time: start, join, host session, deck setup, your secret card, werewolf attack, how-to-play guide">
</p>

<p align="center">
  <img src="assets/screenshots/01-start.png" width="84" alt="Start">
  <img src="assets/screenshots/02-join.png" width="84" alt="Join a game">
  <img src="assets/screenshots/03-host-session.png" width="84" alt="Host session">
  <img src="assets/screenshots/04-host-roles.png" width="84" alt="Set up the deck">
  <img src="assets/screenshots/06-card-revealed.png" width="84" alt="Your secret card">
  <img src="assets/screenshots/08-werewolf-attack.png" width="84" alt="Werewolf attack">
  <img src="assets/screenshots/09-guide.png" width="84" alt="How to play">
</p>

# Werewolf Companion

Play Werewolf around a real table without the cards. Every player's phone gets a secret role, and the host runs the night from a dashboard.

**[Play it in your browser](https://kk-werewolf-kill-or-be-killed.web.app)**

It works on Android and iPhone, straight from the browser. Players join with a code or by scanning a QR code, as guests, so there's nothing to install and no account to make. The accusing and voting still happen out loud.

## How a game goes

1. The host starts a session and gets a 4-letter code and a QR code. Any phone can show the QR later for latecomers.
2. Players scan or type the code, pick a name and tap Ready.
3. The host chooses the player count, the special roles and how many Werewolves to deal.
4. Every phone counts down 3, 2, 1, then a card drops in face down. Tap it to see your role and tap again to hide it.
5. At night the host marks who the wolves took and keeps track of the Witch's potions. On the first night the Thief can swap for one of the two spare cards.
6. At dawn the host taps Reveal. Every phone counts down together and shows who died, and each victim's phone shakes.
7. When the game ends, deal again with the same group or hand hosting to someone else.

A game takes 5 to 18 players, and a ? button opens the full rules. If the host's phone drops out, the players see it, and the host can rejoin from the start screen.

## Roles

<p>
  <img src="assets/2d%20assets/werewolf.svg" width="72" alt="Werewolf">
  <img src="assets/2d%20assets/villager.svg" width="72" alt="Villager">
  <img src="assets/2d%20assets/seer.svg" width="72" alt="Seer">
  <img src="assets/2d%20assets/witch.svg" width="72" alt="Witch">
  <img src="assets/2d%20assets/hunter.svg" width="72" alt="Hunter">
  <img src="assets/2d%20assets/cupid.svg" width="72" alt="Cupid">
  <img src="assets/2d%20assets/little-girl.svg" width="72" alt="Little Girl">
  <img src="assets/2d%20assets/thief.svg" width="72" alt="Thief">
  <img src="assets/2d%20assets/sheriff.svg" width="72" alt="Sheriff">
</p>

Werewolf, Villager, Seer, Witch, Hunter, Cupid, Little Girl and Thief. The Sheriff is voted in by the table instead of being dealt.

## How it's built

| Part | Choice |
|---|---|
| App | Next.js (React + TypeScript), exported as a static site |
| Back end | Firebase Realtime Database for rooms, cards and reveals |
| Players | Firebase Anonymous Auth: guests only, no login screen |
| Hosting | Firebase Hosting |
| Art | SVG cards, CSS animations for the flip and the attack |

There's no game server. Phones stay in sync through the database, and its security rules keep each card visible only to its owner and the host. The game rules live in a plain TypeScript module with no UI code, so a Unity version can reuse them later. 663 unit tests and 61 browser tests cover the rules and whole games played across several simulated phones.

## Run it locally

```sh
npm install
cp .env.local.example .env.local   # then add your Firebase web app config
npm run dev
```

`npm test` runs the unit tests and `npm run test:integration` runs the browser tests. Both use an in-memory backend, so they don't need a Firebase project.

## Credits

Designed and developed by Kishan Kahodariya.
