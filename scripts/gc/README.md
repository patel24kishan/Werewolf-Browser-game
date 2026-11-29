# Room garbage collector

The app runs on Firebase's free Spark plan, which has no Cloud Functions. So a
scheduled GitHub Actions job (`.github/workflows/gc-rooms.yml`, once a day at
08:17 UTC, free) runs `node scripts/gc/run.mjs` with the Firebase Admin SDK.
Because it runs daily, an idle room can stay up to about 36 hours (12 hours idle
plus up to a day until the next run).

## What it deletes

- **Rooms idle for over 12 hours.** A room's newest activity is the latest of
  `meta/createdAt`, `meta/lastActive` (stamped with the server time by every
  host action) and each `players/{id}/lastSeen` (stamped when a phone connects,
  writes its own record, or disconnects). A room with none of these is deleted
  too. Stamps more than 5 minutes in the future are ignored.
- **Anonymous guest accounts not seen for 30 days** (last sign-in, last token
  refresh, or creation), unless they are the host or a player of a room that is
  still alive. Accounts with any sign-in provider are never deleted.

It never touches anything outside `/rooms` in the database: `/stats` (the
visits counter) is left alone. QR codes are never stored, so there is nothing
to delete for them; scanning one for a deleted room shows "game not found".

The job logs only counts, never room codes or keys (Actions logs can be public,
and a room code is enough to enter a lobby).

## Setup (once, by the project owner)

1. In the [Firebase console](https://console.firebase.google.com/), open the
   project, then **Project settings → Service accounts → Generate new private
   key**. This downloads a JSON file. It is an admin credential for the whole
   project.
2. In the GitHub repository: **Settings → Secrets and variables → Actions → New
   repository secret**, add:
   - `FIREBASE_SERVICE_ACCOUNT`: the whole contents of that JSON file.
   - `FIREBASE_DATABASE_URL`: the Realtime Database URL, e.g.
     `https://<project>-default-rtdb.<region>.firebasedatabase.app` (the same
     value as `NEXT_PUBLIC_FIREBASE_DATABASE_URL`).
3. Delete the downloaded JSON file from your computer.
4. **Actions → Clean up idle rooms → Run workflow**, with *Dry run* ticked (the
   default). Check the log: it shows how many rooms and guests it would
   delete.
5. From then on the daily schedule deletes for real. (Scheduled runs are never
   dry runs; a manual run is a dry run unless you untick the box.)

**Never commit the key** (or paste it anywhere but the GitHub secret). If it
leaks, delete it in Google Cloud console → IAM → Service accounts → Keys, then
generate a new one and update the secret.

## Running by hand

```sh
npm ci --prefix scripts/gc --ignore-scripts   # exact versions from scripts/gc/package-lock.json
FIREBASE_SERVICE_ACCOUNT="$(cat key.json)" FIREBASE_DATABASE_URL=https://... node scripts/gc/run.mjs --dry-run
```

The selection rules live in `select.mjs` (pure, unit-tested in
`tests/unit/gc/`); `run.mjs` only reads, logs and deletes.
