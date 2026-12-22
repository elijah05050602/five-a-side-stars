import type { MatchResult } from './MatchScene';
import type { StartOptions } from '../ui/screens';

/**
 * "Just Right": a computer team that keeps up with whoever is playing. One number between Easy (0) and Hard (1)
 * is saved, goes up after a win and down after a loss, and is the match's `cpuLevel`. Easy, Normal and Hard are far apart
 * (a child who wins most games on Normal can lose every one on Hard), so this fills the gaps between them.
 */

/** Where a new player starts: gentler than Normal, so a first match can be won. */
export const FAIR_START = 0.3;
/** A win or loss by this many goals was not much of a contest. */
export const ONE_SIDED = 3;

const clamp = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 100) / 100;

/**
 * The level for the next match. Losses bring it down faster than wins put it up, so it settles where the
 * child wins a little more often than not, and a run of defeats is short.
 */
export function nextFairLevel(level: number, [you, them]: readonly [number, number]): number {
  const by = you - them;
  if (by > 0) return clamp(level + Math.min(0.12, 0.04 + 0.02 * by));
  if (by < 0) return clamp(level - Math.min(0.2, 0.08 + 0.03 * -by));
  return clamp(level - 0.02);
}

/** What a Just Right match needs. Passing help goes by the difficulty name, so the gentlest levels get Easy's. */
export const fairOptions = (level: number): Pick<StartOptions, 'difficulty' | 'cpuLevel' | 'fair'> =>
  ({ difficulty: level < 0.25 ? 'easy' : 'normal', cpuLevel: level, fair: true });

/** An offer on the results screen, after a one-sided match: switch to Just Right from this level, or to Starter. */
export type LevelOffer = { to: 'fair'; level: number; tooEasy: boolean } | { to: 'starter' };

/** The offer to make after a quick match, if any. `starter` is beginner help being on. */
export function levelOffer(o: StartOptions, r: Pick<MatchResult, 'score' | 'mode'>, starter: boolean): LevelOffer | null {
  // The options, not the result: a result's `twoPlayer` is also true for two players on one team.
  if (r.mode !== 'match' || o.twoPlayer) return null;
  const by = r.score[0] - r.score[1];
  if (Math.abs(by) < ONE_SIDED) return null;
  if (starter) return by > 0 ? { to: 'fair', level: 0.1, tooEasy: true } : null;
  // Already Just Right: it moves by itself, and only the very bottom has anywhere gentler to go.
  if (o.fair) return by < 0 && (o.cpuLevel ?? FAIR_START) <= 0.05 ? { to: 'starter' } : null;
  if (by < 0 && o.difficulty === 'easy') return { to: 'starter' };
  if (by > 0 && o.difficulty === 'hard') return null;
  const base = { easy: 0, normal: 0.5, hard: 1 }[o.difficulty];
  return { to: 'fair', level: clamp(base + (by > 0 ? 0.25 : -0.25)), tooEasy: by > 0 };
}

/** Behind by this many when they give up: it counts towards the Just Right level like a loss. */
const GIVEN_UP = 2;

/**
 * The Just Right level after a match that was left part-way, or undefined when that says nothing about it.
 * Without this, a child who stops playing whenever it goes badly would never get an easier team.
 */
export function levelAfterLeaving(o: StartOptions, score: readonly [number, number]): number | undefined {
  if (!o.fair || (o.mode ?? 'match') !== 'match' || o.twoPlayer || score[1] - score[0] < GIVEN_UP) return undefined;
  return nextFairLevel(o.cpuLevel ?? FAIR_START, score);
}

export interface NextMatch {
  /** The options for playing the same match again, at the level that now fits. */
  again: StartOptions;
  offer: LevelOffer | null;
  /** The Just Right level to save, when this match moved it. */
  fairLevel?: number;
  /** The level went up. */
  tougher: boolean;
}

/** What comes after a match that belongs to no cup, league or career: the rematch, the running count of wins and the level. */
export function nextMatch(o: StartOptions, r: Pick<MatchResult, 'score' | 'mode'>, starter: boolean): NextMatch {
  const [h, a] = r.score;
  const [wins, losses] = o.series ?? [0, 0];
  const again: StartOptions = r.mode === 'training' ? { ...o } : { ...o, series: [wins + (h > a ? 1 : 0), losses + (a > h ? 1 : 0)] };
  const offer = levelOffer(o, r, starter);
  if (!o.fair || r.mode !== 'match' || o.twoPlayer) return { again, offer, tougher: false };
  const was = o.cpuLevel ?? FAIR_START;
  const fairLevel = nextFairLevel(was, r.score);
  return { again: { ...again, ...fairOptions(fairLevel) }, offer, fairLevel, tougher: fairLevel > was };
}
