# Working on Goal Rush!

A football game for children that runs in the browser, built with Three.js, TypeScript and Vite.
There is no server: teams, settings and stickers live in the browser's localStorage. README.md
says what the game does.

## Before you push

Run what CI runs:

```bash
npm run typecheck && npm run lint && npm test && npm run build && npm run e2e
```

`npm run e2e` serves the built `dist/`, so build first. It needs Playwright's Chromium
(`npx playwright install chromium`).

## Where things are

- `src/game/sim.ts`: the rules and the computer players, at a fixed 60 steps a second. No Three.js
  and no DOM, so it also runs in a worker and in the tests.
- `src/game/MatchScene.ts`: draws a sim and runs the match loop. `src/game/background.ts` and
  `simWorker.ts` play the computer-vs-computer matches off the main thread.
- `src/game/goalFrame.ts`: the posts, crossbar and net, shared by the sim (the ball bounces off the frame and
  sinks into the netting) and the drawn net in `Pitch.ts` (`GoalNet`), which follows the ball in live play (not in replays).
- `src/game/flight.ts`: how a free ball flies (gravity, bounce, friction, drag), used by the sim to move it and by shots, lobs,
  crosses and keeper kicks to work out the launch that lands where they mean. Change the ball's physics here, not in `sim.ts`.
- The Tackle button is Shoot while `sim.defending(side)`: `startLunge` and `runLunge` in `sim.ts`, and `showTackle` in `hud.ts` changes the button. The automatic tackle for running into the ball is in `resolvePossession`.
- `src/game/supers.ts`: the super skills' names, colours and timings. Their rules are in `sim.ts` (`superFor`, `runSuper`), and the cutscene is in `MatchScene.ts` (`startCut`). Show a super's name and colour with `superLook(kind, player)`, so a career Star's signature look is used. Super code runs inside `safely()` and the cutscene inside try/catch, so a bug there switches supers off for the match instead of stopping it.
- `src/game/drills.ts`: the training games. Shooting's rules are in `sim.ts`; `Drill` runs dribbling, passing and goalkeeping (who you control, everyone else, the points), and `drillProps.ts` draws the cones and the star.
- `src/game/trophy.ts`: whether a match wins a trophy (a cup final, a league or career season's title, a promotion play-off) and how
  grand its lift is (level 1 for the Acorn League to 5 for the Star Premier League and cup finals). The lift itself
  is `src/game/ceremony.ts` with `fireworks.ts`, run by `MatchScene.ts` at the final whistle (inside try/catch,
  like the supers) before the full-time card.
- `src/game/league.ts`, `tournament.ts` and `career.ts`: the saved modes. `careerWorld.ts` is the career's 30 clubs: tiers, play-offs, the rival, and the other tiers worked out at once from club strength. `careerCup.ts` is the yearly cup. `seasonAwards.ts` picks the league's end-of-season awards from the season's tally. `hallOfFame.ts` is the scrapbook and the Hall of Fame summaries; a career ends through `retireCareer()` in `storage.ts`, which keeps it in the Hall.
- `src/game/savedMatch.ts`: carrying on a match after a closed tab. The sim's `snapshot()` and `restore()` hold the match, `main.ts` saves it under its own localStorage key, and it is dropped if its cup, league or career has moved on.
- `src/game/fairLevel.ts`: the Just Right level (how a result moves it), rematches and the offer of a better level after a one-sided match. `finishMatch()` saves the new level; it applies to quick matches only.
- Starter is `assist` in the sim. Ask `onStarter(options)` in `storage.ts` whether a match has it: the league and career use `seasonHelp`, a cup its own `help`, and everything else `beginnerHelp`.
- Two players on one team: when nobody touches one set of controls, `away()` in `sim.ts` lets the computer play for them.
- `src/ui/screens.ts` routes between screens. Each screen is `src/ui/screens/<name>.ts`, with
  shared helpers in `screens/shared.ts`. The console bar and dock are in `src/ui/shell.ts`, and
  the in-match overlay is in `src/ui/hud.ts`.
- `src/ui/dialog.ts`: the game's own pop-up boxes (`askConfirm`, `showNotice`, `openPop`). Use them instead of
  `confirm()` and `alert()`, which lint rejects.
- `src/ui/readAloud.ts`: the 👂 Listen buttons. A card with a lot of words gets `data-read` and a `listenButton('what it is')`; `data-say="..."` on a part of it says something else (empty skips it). Only voices with `localService` are used: online ones would send children's names to a server.
- `src/data/`: the save (`storage.ts`), defaults, the name filter (`wordFilter.ts`), progress
  and stickers.
- `src/data/daily.ts`: the daily challenges, picked from the device's date. `recordDaily()` in `progress.ts` moves today's on (called from `finishMatch()`), and `src/ui/screens/dailyParts.ts` draws it. Each challenge's id is also its sticker's id, so never rename one.
- `tools/`: the player model builder, the audio tools and the service worker plugin.

## Rules

- **Escape what players type.** Every team or player name goes through `esc()` from
  `src/ui/hud.ts` before it goes into an HTML template.
- **Check names with `isNameOk()`** (`src/data/wordFilter.ts`). Anything made from a name, like
  the scoreboard code from `shortCode()`, must pass it too. Add a test to `wordFilter.test.ts` for
  every word you block or allow.
- **Saves are checked on load.** A new field in a team, league, career, cup or the settings needs
  a default and a check in `src/data/storage.ts` (`readSave`, `migrateTeam` and the `is*`
  checks), plus a test in `storage.test.ts` that loads an old save. A save that fails to read is
  kept as the backup, never thrown away.
- **Results are recorded once, in `finishMatch()`** (`src/ui/screens/results.ts`). Drawing a
  screen never changes the save, so drawing the results screen again is always safe.
- **Asset URLs start with `import.meta.env.BASE_URL`.** The game is served from a sub-folder on
  GitHub Pages, and Vite's `base` is `./`.
- **The service worker is generated** at build time from `src/sw-template.js` by
  `tools/sw-precache.ts`, with a version hashed from the built files. There is no version to
  bump, and there must be no `public/sw.js`.
- **One WebGL renderer for matches and one for the team builder's preview**, kept for the whole
  session (`gameRenderer()` in `src/game/renderer.ts`, and `src/ui/preview3d.ts`). Browsers allow
  about 16 contexts, and running out left a blank screen, so never make another
  `THREE.WebGLRenderer`. A match frees its GPU memory with `disposeObject()`; mark anything made
  once and used by many with `shared()`, and hand out cached textures through a `TextureCache`.
- **In `sim.ts`, use `this.stepDt`, not `1/60`.** Taps reach the sim through `PressLatch`
  (`src/game/input.ts`), so a tap on a frame that runs no sim step is not lost.
- **The player model** (`public/models/player.glb`) is built by `tools/build-player-model.mjs`.
  The steps are in its header. Build it with the default UV remap: `playerModel.test.ts` fails on
  a `raw` build.
- **Tests run in Node with a seeded `Math.random`** (`src/__tests__/setup.ts`), so a simulated
  match plays out the same every time. Call `seedRandom(n)` for a different match. WebGL and audio
  are covered by the Playwright tests in `e2e/`.
- **Write British English** in the game, comments and commit messages: colour, centre,
  favourite. In-game text is for children aged 7 and up; the Parents Zone is for grown-ups.
- **Commit subjects say what changed for the player**, for example "Keep rude words off the
  scoreboard's three-letter codes". The body says why.
