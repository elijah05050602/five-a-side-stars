import './style.css';
import { MatchScene } from './game/MatchScene';
import { recordResult } from './data/progress';
import { getSettings, getTeams, loadSave, onStarter, requestPersistentStorage, setSavedMatch, updateSettings } from './data/storage';
import { generateOpponent } from './data/defaults';
import { applyMotionSetting, watchMotionSetting } from './ui/motion';
import { music, trackFor } from './game/music';
import { unlockAudio } from './game/audio';
import { preloadCommentary } from './game/voice';
import { loadPlayerAsset } from './game/playerAsset';
import { keepMatch, savedMatch, savedTitle, scoreLine, type Resume } from './game/savedMatch';
import { fairOptions, levelAfterLeaving } from './game/fairLevel';
import { gameRenderer, showDrawError } from './game/renderer';
import { canLeaveScreen, finishMatch, goBack, leaveScreen, playAhead, renderScreen, trophyFor, type Router, type Screen, type StartOptions } from './ui/screens';
import { armBack, initBackButton } from './ui/backButton';
import { closePop, openPop } from './ui/dialog';
import { initReadAloud } from './ui/readAloud';
import type { Occasion } from './game/grounds';

// Straight away rather than on 'load': the service worker then stores every file of the game while
// this first visit is still open, so one visit is enough to play offline.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => { /* offline play is a bonus, not a requirement */ });
}

/** The match canvas, looked up each time: it is swapped for a fresh one if its WebGL context is lost. */
const canvas = (): HTMLCanvasElement => document.getElementById('game-canvas') as HTMLCanvasElement;
const ui = document.getElementById('ui') as HTMLElement;
let match: MatchScene | null = null;
/** Where the player is: a screen, or in a match. */
let current: Screen['name'] | 'match' = 'menu';

loadSave();
applyMotionSetting();
watchMotionSetting();
initReadAloud();
// An installed game asks the browser to keep its save even when space runs low (in a tab, the Parents Zone offers it).
if (window.matchMedia?.('(display-mode: standalone), (display-mode: fullscreen)').matches) void requestPersistentStorage();
// Fetch the kid model now so the first match and the team builder start with it ready.
loadPlayerAsset().catch(() => { /* PlayerModel falls back to the procedural kid */ });
// Music (and fetching the commentator's clips) can only start after a tap or key press.
unlockAudio(() => { music.start(); void preloadCommentary(); });
// Fetch the home theme behind the loading screen so it starts on the very first tap.
music.preload('home');

/**
 * Clear the way for a match: the old screen and its listeners go, the pitch comes up and the music
 * drops. Returns the shared renderer, or null (with a message on screen) when the pitch cannot be drawn.
 */
function enterMatch(): ReturnType<typeof gameRenderer> {
  leaveScreen();
  if (match) { match.dispose(); match = null; }
  ui.innerHTML = '';
  ui.className = 'match-ui';
  const renderer = gameRenderer();
  if (!renderer) { showDrawError(ui); return null; }
  canvas().classList.add('is-live');
  document.body.classList.add('in-match');
  music.setQuiet(true);
  current = 'match';
  armBack();
  return renderer;
}

/** What kind of match it is: where it is played and how full the stands are follow from it. */
function occasionFor(o: StartOptions, mode: string): Occasion {
  if (o.tournament) return o.tournament.stage === 'final' ? 'final' : 'cup';
  if (o.big === 'playoff' || o.big === 'cup-final') return 'final';
  if (o.big === 'cup') return 'cup';
  if (o.big === 'rival') return 'cup';
  if (o.league || o.career) return 'league';
  return mode === 'training' ? 'training' : 'friendly';
}

/** A match was left part-way: a Just Right match they were losing makes the next one gentler. */
function gaveUp(o: StartOptions, score: readonly [number, number]): number | undefined {
  const fairLevel = levelAfterLeaving(o, score);
  if (fairLevel !== undefined) updateSettings({ fairLevel });
  return fairLevel;
}

/** A new match is about to replace one that was cut short: ask which to play. */
async function carryOnFirst(old: Resume, o: StartOptions): Promise<void> {
  const answer = await openPop<'carry-on' | 'new' | null>({
    icon: '⏯️', tone: 'warn', title: 'Carry on your match?',
    body: `${savedTitle(old)}: ${scoreLine(old)}.\n\nIf you start a new match, you can't carry on with this one.`,
    buttons: [{ label: 'Carry on', value: 'carry-on', kind: 'primary' }, { label: 'Start new match', value: 'new', kind: 'ghost' }],
    focus: 0, cancel: null,
  });
  if (answer === 'carry-on') router.resumeMatch();
  else if (answer === 'new') {
    setSavedMatch(null);
    const level = gaveUp(old.options, old.sim.score);
    router.startMatch(o.fair && level !== undefined ? { ...o, ...fairOptions(level) } : o);
  }
}

const router: Router = {
  go(screen: Screen) {
    // A screen with unsaved changes (the team builder) asks first, and may keep the player there.
    const ok = canLeaveScreen();
    if (ok === false) return;
    // Once they choose to leave, drop the screen (and its check) and go on as usual.
    if (ok !== true) { void ok.then((yes) => { if (yes) { leaveScreen(); router.go(screen); } }); return; }
    if (match) { match.dispose(); match = null; }
    canvas().classList.remove('is-live');
    document.body.classList.remove('in-match');
    music.setQuiet(false);
    music.setTrack(trackFor(screen.name));
    music.start(); // in case it never got going (no-op when already playing, or switched off)
    current = screen.name;
    if (screen.name !== 'menu') armBack();
    renderScreen(ui, screen, router);
  },
  startMatch(o: StartOptions, resume?: Resume) {
    // Another match was cut short: ask which to play. (Training is never saved, so it can be played while one waits.)
    const waiting = resume || o.mode === 'training' ? null : savedMatch();
    if (waiting) { void carryOnFirst(waiting, o); return; }
    const renderer = enterMatch();
    if (!renderer) return;
    const mode = o.mode ?? 'match';
    const kept = mode === 'match' || mode === 'shootout';
    // The rest of the league round (or the other cup semi) is played in the background meanwhile.
    const ahead = playAhead(o);
    match = new MatchScene(renderer, ui, { home: o.home, away: o.away, difficulty: o.difficulty, halfSeconds: o.halfSeconds, humanSide: 0, humanSide2: mode === 'training' ? null : o.coop ? 0 : o.twoPlayer ? 1 : null, mode, drill: o.drill, cpuLevel: o.cpuLevel, assist: onStarter(o), supers: mode === 'match' && getSettings().supers !== 'off' },
      (result) => {
        match = null;
        // Usually ready long before the whistle; otherwise this shows for the moment it takes.
        ui.className = 'screen-root';
        ui.innerHTML = '<div class="screen"><p class="muted">Full time! Adding up the results…</p></div>';
        void ahead.catch(() => ({})).then((a) => {
          // Together, so a tab closed at any moment either still has the match to finish or has its result, never both.
          if (kept) setSavedMatch(null);
          router.go(finishMatch(result, o, recordResult(result), a));
        });
      },
      () => { if (match) gaveUp(o, match.sim.score); match = null; if (kept) setSavedMatch(null); router.go(o.tournament ? { name: 'tournament', state: o.tournament } : o.league ? { name: 'league' } : o.career ? { name: 'career' } : { name: 'menu' }); },
      {
        weather: o.weather, starId: o.starId, occasion: occasionFor(o, mode),
        resume: resume && { sim: resume.sim, conditions: resume.conditions },
        onSave: kept ? keepMatch(o) : undefined,
        // A match that wins the league or the cup ends with the trophy lift.
        trophy: (r) => ahead.then((a) => trophyFor(o, r, a), () => null),
      });
    // `?debug` exposes the running match so screenshot scripts can poke at it.
    if (location.search.includes('debug')) (window as unknown as { __match?: MatchScene }).__match = match;
  },
  resumeMatch() {
    const waiting = savedMatch();
    if (waiting) router.startMatch(waiting.options, waiting);
    else router.go({ name: 'menu' });
  },
  startTutorial() {
    // A short guided kick-about with your first team. Finishing or skipping both count as done.
    const home = getTeams()[0];
    const away = generateOpponent(home.ageGroup, home.kit);
    const leave = (next: Screen) => { match = null; updateSettings({ tutorialDone: true }); router.go(next); };
    const renderer = enterMatch();
    if (!renderer) return;
    match = new MatchScene(renderer, ui, { home, away, difficulty: 'easy', halfSeconds: 600, humanSide: 0, mode: 'tutorial' },
      () => leave({ name: 'setup', homeId: home.id }),
      () => leave({ name: 'menu' }),
      { occasion: 'training' });
  },
};

// The phone's Back button pauses (or resumes) a match and otherwise goes back a screen, like the screen's own back pill.
const onLobby = () => current === 'menu';
initBackButton(() => {
  // A pop-up box is up: Back picks its safe answer and stays on the screen.
  if (closePop()) return true;
  if (match) { match.sim.togglePause(); return true; }
  if (onLobby()) return false;
  goBack();
  return !onLobby();
});

// Going into the background (a call, another app, a switched tab) pauses the match, so nobody comes
// back to a goal they missed. The pause card is waiting when they return.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden || !match) return;
  if (match.sim.phase !== 'paused') match.sim.togglePause();
  match.saveNow();
});
window.addEventListener('pagehide', () => match?.saveNow());

// First visit: straight into the tutorial (with a skip button). Everyone else lands on the menu.
if (getSettings().tutorialDone) router.go({ name: 'menu' });
else router.startTutorial();

// Once the player model is in (or after a few seconds anyway), and not so fast that nobody can read it,
// the loading screen turns into a big Play button. Browsers only allow sound after a tap, so that
// tap is what starts the music the moment the game opens.
const boot = document.getElementById('boot');
if (boot) {
  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const lift = () => {
    boot.classList.add('is-gone');
    setTimeout(() => boot.remove(), 600);
  };
  Promise.all([wait(1400), Promise.race([loadPlayerAsset().catch(() => undefined), wait(4000)])]).then(() => {
    if (location.search.includes('debug')) return lift();
    const play = document.createElement('button');
    play.className = 'boot-play';
    play.type = 'button';
    play.textContent = '▶ TAP TO PLAY';
    boot.querySelector('.boot-bar')?.replaceWith(play);
    boot.classList.add('is-ready');
    play.focus();
    // Lift on click (it follows touchend), so the same tap does not also press a menu button underneath.
    const go = () => { boot.removeEventListener('click', go); window.removeEventListener('keydown', go); lift(); };
    boot.addEventListener('click', go);
    window.addEventListener('keydown', go);
  });
}
