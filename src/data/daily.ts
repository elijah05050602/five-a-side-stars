import type { MatchResult } from '../game/MatchScene';
import type { PlayerMatchStats } from '../game/sim';

/**
 * The daily challenge: one small goal a day, worked out from the date on the device, so it needs no
 * server and works offline. Doing it earns that challenge's own sticker. A missed day costs nothing:
 * there are no streaks, and every challenge comes round again.
 */
export interface DailyDef {
  /** Also the id of its sticker. */
  id: string;
  /** The sticker it earns. */
  emoji: string;
  sticker: string;
  /** What to do, in the words a 7-year-old reads. */
  text: string;
  /** What to play to do it. Only matches, shoot-outs or training count, whichever this is. */
  mode: 'match' | 'shootout' | 'training';
  /** How many it takes. They add up over everything played that day. */
  target: number;
  /** How many this match (or shoot-out, or training session) adds. Your team is always the home side. */
  measure: (r: MatchResult) => number;
}

/** Today's challenge as it is kept in the save. */
export interface DailyState {
  /** The day it belongs to, like 2026-12-22 (the date on the device). */
  day: string;
  id: string;
  progress: number;
  done: boolean;
}

/** Half time, on the 40-minute clock the goals are timed by. */
const HALF_TIME = 20;
const mine = (r: MatchResult) => r.goals.filter((g) => g.side === 0 && !g.ownGoal);
const total = (r: MatchResult, stat: keyof PlayerMatchStats) => r.home.players.reduce((n, p) => n + (r.players[p.id]?.[stat] ?? 0), 0);
const yes = (ok: boolean) => (ok ? 1 : 0);

/**
 * One a day in this order, then round again. Neighbours ask for different things. Each has to be within
 * reach of a few matches.
 */
export const DAILIES: DailyDef[] = [
  { id: 'daily-goals', emoji: '🚀', sticker: 'Goal Getter', text: 'Score 3 goals', mode: 'match', target: 3, measure: (r) => mine(r).length },
  { id: 'daily-saves', emoji: '🕷️', sticker: 'Eight Legs', text: 'Make 5 saves', mode: 'match', target: 5, measure: (r) => total(r, 'saves') },
  { id: 'daily-pens', emoji: '🎈', sticker: 'Cool as a Balloon', text: 'Score 3 penalties in a shoot-out', mode: 'shootout', target: 3, measure: (r) => r.shootout?.[0].filter(Boolean).length ?? 0 },
  { id: 'daily-tricks', emoji: '🦒', sticker: 'Show Off', text: 'Beat 3 defenders with skill moves', mode: 'match', target: 3, measure: (r) => total(r, 'tricks') },
  { id: 'daily-header', emoji: '🦩', sticker: 'Head and Shoulders', text: 'Run out wide, lob it in and score a header', mode: 'match', target: 1, measure: (r) => mine(r).filter((g) => g.header).length },
  { id: 'daily-passes', emoji: '🐝', sticker: 'Busy Bees', text: 'Make 20 passes', mode: 'match', target: 20, measure: (r) => total(r, 'passes') },
  { id: 'daily-training', emoji: '🏹', sticker: 'On Target', text: 'Score 5 points in training', mode: 'training', target: 5, measure: (r) => r.trainingPoints },
  { id: 'daily-tackles', emoji: '🦀', sticker: 'Super Snapper', text: 'Win the ball 5 times', mode: 'match', target: 5, measure: (r) => total(r, 'tackles') },
  { id: 'daily-early', emoji: '🐇', sticker: 'Quick Off the Mark', text: 'Score a goal before half time', mode: 'match', target: 1, measure: (r) => mine(r).filter((g) => g.minute < HALF_TIME).length },
  { id: 'daily-trick', emoji: '🪄', sticker: 'Tricky Feet', text: 'Beat a defender with a skill move', mode: 'match', target: 1, measure: (r) => total(r, 'tricks') },
  { id: 'daily-win', emoji: '🦁', sticker: 'Lion Heart', text: 'Win a match', mode: 'match', target: 1, measure: (r) => yes(r.score[0] > r.score[1]) },
  { id: 'daily-stop', emoji: '🧱', sticker: 'Brick Wall', text: 'Stop the other team scoring a penalty', mode: 'shootout', target: 1, measure: (r) => r.shootout?.[1].filter((scored) => !scored).length ?? 0 },
  { id: 'daily-assist', emoji: '🎁', sticker: 'Gift Giver', text: 'Pass to a team-mate who scores', mode: 'match', target: 1, measure: (r) => total(r, 'assists') },
  { id: 'daily-shots', emoji: '💥', sticker: 'Shot Machine', text: 'Take 10 shots', mode: 'match', target: 10, measure: (r) => total(r, 'shots') },
  { id: 'daily-late', emoji: '🦉', sticker: 'Night Owl', text: 'Score a goal in the second half', mode: 'match', target: 1, measure: (r) => mine(r).filter((g) => g.minute >= HALF_TIME).length },
  { id: 'daily-training-big', emoji: '☄️', sticker: 'Rocket Boots', text: 'Score 12 points in training', mode: 'training', target: 12, measure: (r) => r.trainingPoints },
  { id: 'daily-tight', emoji: '🐢', sticker: 'Hard Shell', text: 'Finish a match letting in 1 goal or none', mode: 'match', target: 1, measure: (r) => yes(r.score[1] <= 1) },
  { id: 'daily-first', emoji: '🐓', sticker: 'Early Bird', text: 'Score the first goal of a match', mode: 'match', target: 1, measure: (r) => yes(r.goals[0]?.side === 0) },
  { id: 'daily-two-scorers', emoji: '🐧', sticker: 'Share the Fun', text: 'Two of your players score in one match', mode: 'match', target: 1, measure: (r) => yes(new Set(mine(r).map((g) => g.scorer.id)).size >= 2) },
  { id: 'daily-matches', emoji: '🐾', sticker: 'Keep Going', text: 'Play 2 matches', mode: 'match', target: 2, measure: () => 1 },
  { id: 'daily-shootout', emoji: '🦊', sticker: 'Foxy Finisher', text: 'Win a shoot-out', mode: 'shootout', target: 1, measure: (r) => yes(r.score[0] > r.score[1]) },
];

/** The day on the device's own calendar, so the new challenge arrives at the child's midnight. */
export function dayKey(d: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

const DAY_MS = 86_400_000;

/** The challenge for a day, and how far along it is: the saved one if it is from that day, otherwise a new one. Changes nothing. */
export function dailyFor(saved: DailyState | null, now: Date): { def: DailyDef; state: DailyState } {
  const day = dayKey(now);
  const kept = saved?.day === day ? DAILIES.find((d) => d.id === saved.id) : undefined;
  if (saved && kept) return { def: kept, state: { ...saved } };
  // Whole days since 1970, counted on the calendar so a clock change never skips or repeats one.
  const n = Math.round(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY_MS);
  const def = DAILIES[((n % DAILIES.length) + DAILIES.length) % DAILIES.length];
  return { def, state: { day, id: def.id, progress: 0, done: false } };
}

/** Add a finished match, shoot-out or training session to the day's challenge. */
export function moveDaily(saved: DailyState | null, r: MatchResult, now: Date): { def: DailyDef; state: DailyState; counted: boolean; justDone: boolean } {
  const { def, state } = dailyFor(saved, now);
  if (state.done || r.mode !== def.mode) return { def, state, counted: false, justDone: false };
  state.progress = Math.min(def.target, state.progress + def.measure(r));
  state.done = state.progress >= def.target;
  return { def, state, counted: true, justDone: state.done };
}

/** The saved challenge, checked on load. One that does not read is dropped: the day's challenge just starts again. */
export function readDaily(v: unknown): DailyState | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Partial<DailyState>;
  const def = DAILIES.find((d) => d.id === o.id);
  if (!def || typeof o.day !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(o.day)) return null;
  const done = o.done === true;
  const n = typeof o.progress === 'number' && Number.isFinite(o.progress) ? Math.floor(o.progress) : 0;
  return { day: o.day, id: def.id, progress: done ? def.target : Math.min(def.target - 1, Math.max(0, n)), done };
}
