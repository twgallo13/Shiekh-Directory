# Builder instructions — Shiekh Directory

## Setup
- The app is in rebuild/. Use Node 22 (rebuild/package.json requires Node 22; older README notes saying Node 18 are out of date).
- Java 21 or newer is needed for the Firebase emulators.
- Install: `cd rebuild && npm ci`.
- Start the Firebase emulators (Firestore on 127.0.0.1:8080, Auth on 127.0.0.1:9099): `cd rebuild && npm run dev:emulators`.
- Start both test API servers against the emulators, each in its own terminal, from rebuild/. Use local dummy values for STORE_AUTH_TOKEN_SECRET and STORE_SESSION_SECRET; never use or print real secrets.
  - `PORT=3001 FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 GCLOUD_PROJECT=shiekh-directory-v2 STORE_AUTH_TOKEN_SECRET=<local-dummy-32-plus-chars> STORE_SESSION_SECRET=<local-dummy-32-plus-chars> npx tsx server/index.ts`
  - `PORT=13951 FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 GCLOUD_PROJECT=shiekh-directory-v2 STORE_AUTH_TOKEN_SECRET=<local-dummy-32-plus-chars> STORE_SESSION_SECRET=<local-dummy-32-plus-chars> npx tsx server/index.ts`
  - Some tests call port 3001 and others call port 13951. Without 13951 those tests fail with ECONNREFUSED.

## Tests
Run from rebuild/, with the emulators and both test servers running:
- Lint: `npm run lint`
- Full test run (Node tests, then shared-settings tests, then UI tests): `npm test`
- Shared-settings tests alone: `npm run test:shared-settings`
- UI tests alone: `npx vitest run test/*.test.tsx`
- Hosting tests, only on branches that have the script: `npm run test:hosting`, run against the Firebase Hosting emulator. Say in your report that you ran them against the Hosting emulator.

## Rules
- Build only what the brief asks. Never change sign-in, permission or safety files unless the brief names them. If a test seems to need one changed, stop and report.
- Never skip, weaken or edit a test so it passes.
- If a test cannot run, report it as NOT RUN with the reason. Do not call it an infrastructure issue and move on.
- Report exact counts: passed, failed, skipped. Say what you ran against: the Hosting emulator or the API server.
- Mark an item fixed only when you cite the file and line. Check git diff before reporting.
- If a requirement cannot be met, say so with evidence and stop. Do not redefine it.
- Push once per round with all fixes.
