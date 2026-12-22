import { describe, expect, it } from 'vitest';
import { DAILIES, dailyFor, dayKey, type DailyDef } from '../data/daily';
import { STICKERS, getProgress, recordDaily, unlockedIcons } from '../data/progress';
import { getTeams, reloadSave, resetAll } from '../data/storage';
import { freshMatchStats, type GoalEvent, type PlayerMatchStats } from '../game/sim';
import type { MatchResult } from '../game/MatchScene';
import { cpuMatch, team } from './helpers';

const KEY = 'five-a-side-stars:v1';
const home = team('h', 'Home');
const away = team('a', 'Away');
const day = (n: number) => new Date(2027, 0, n, 12);
/** A day in January 2027 (or after) whose challenge is this one. */
const dayOf = (id: string) => day(Array.from({ length: DAILIES.length }, (_, i) => i + 1).find((n) => dailyFor(null, day(n)).def.id === id)!);
const def = (id: string): DailyDef => DAILIES.find((d) => d.id === id)!;

function match(over: Partial<MatchResult> = {}): MatchResult {
  return { mode: 'match', score: [0, 0], goals: [], home, away, stats: { touches: [0, 0], distance: [0, 0] }, players: {}, shootout: null, trainingPoints: 0, twoPlayer: false, ...over };
}
const goal = (side: 0 | 1, minute = 10, who = 3, ownGoal = false): GoalEvent => ({ side, scorer: (side === 0 ? home : away).players[who], minute, ownGoal });
const did = (stat: keyof PlayerMatchStats, n: number) => ({
  [home.players[3].id]: { ...freshMatchStats(), [stat]: n },
  // The other team's numbers never count.
  [away.players[3].id]: { ...freshMatchStats(), [stat]: 50 },
});

describe('the daily challenge', () => {
  it('is the same all day, changes at midnight on the device, and gets through them all before one comes back', () => {
    expect(dailyFor(null, new Date(2027, 0, 5, 0, 1)).def).toBe(dailyFor(null, new Date(2027, 0, 5, 23, 59)).def);
    const seen = Array.from({ length: DAILIES.length }, (_, i) => dailyFor(null, day(i + 1)).def.id);
    expect(new Set(seen).size).toBe(DAILIES.length);
    expect(dailyFor(null, day(DAILIES.length + 1)).def.id).toBe(seen[0]);
    expect(dayKey(new Date(2027, 0, 5, 0, 1))).toBe('2027-01-05');
  });

  it('has a sticker of its own for every challenge', () => {
    expect(new Set(STICKERS.map((s) => s.id)).size).toBe(STICKERS.length);
    expect(new Set(STICKERS.map((s) => s.name)).size).toBe(STICKERS.length);
    for (const d of DAILIES) expect(STICKERS.find((s) => s.id === d.id)).toMatchObject({ emoji: d.emoji, name: d.sticker });
  });

  it('adds up over the day, wins the sticker once, then stops counting until tomorrow', () => {
    resetAll();
    const now = dayOf('daily-goals');
    const two = match({ score: [2, 0], goals: [goal(0), goal(0)] });
    expect(recordDaily(two, now)).toMatchObject({ note: { progress: 2, target: 3, done: false }, stickers: [] });
    const done = recordDaily(two, now);
    expect(done.note).toMatchObject({ progress: 3, done: true });
    expect(done.stickers.map((s) => s.id)).toEqual(['daily-goals']);
    expect(recordDaily(two, now)).toEqual({ note: null, stickers: [] });
    expect(getProgress().counts['daily-goals']).toBe(1);
    // Next time round it counts again on the sticker already won.
    const again = new Date(now.getFullYear(), now.getMonth(), now.getDate() + DAILIES.length, 12);
    recordDaily(two, again);
    expect(recordDaily(two, again)).toMatchObject({ note: { done: true }, stickers: [] });
    expect(getProgress().counts['daily-goals']).toBe(2);
  });

  it('starts afresh the next day, and only counts the kind of game it asks for', () => {
    resetAll();
    const now = dayOf('daily-goals');
    recordDaily(match({ goals: [goal(0), goal(0)] }), now);
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12);
    expect(dailyFor(getProgress().daily, next).state).toMatchObject({ progress: 0, done: false });
    const pens = dayOf('daily-pens');
    expect(recordDaily(match({ score: [3, 0] }), pens).note).toBeNull();
    expect(recordDaily(match({ mode: 'tutorial' }), dayOf('daily-matches')).note).toBeNull();
    expect(recordDaily(match({ mode: 'shootout', shootout: [[true, false, true, true], [true]] }), pens).note).toMatchObject({ done: true });
  });

  it('measures each challenge from your own team', () => {
    const m = (id: string, over: Partial<MatchResult>) => def(id).measure(match(over));
    expect(m('daily-goals', { goals: [goal(0), goal(1), goal(0, 5, 3, true)] })).toBe(1);
    for (const [id, stat] of [['daily-saves', 'saves'], ['daily-tricks', 'tricks'], ['daily-passes', 'passes'], ['daily-tackles', 'tackles'], ['daily-trick', 'tricks'], ['daily-assist', 'assists'], ['daily-shots', 'shots']] as const) expect(m(id, { players: did(stat, 4) }), id).toBe(4);
    expect(m('daily-early', { goals: [goal(0, 19), goal(0, 20)] })).toBe(1);
    expect(m('daily-late', { goals: [goal(0, 19), goal(0, 20), goal(1, 30)] })).toBe(1);
    expect(m('daily-header', { goals: [{ ...goal(0), header: true }, goal(0), { ...goal(1), header: true }] })).toBe(1);
    expect([m('daily-win', { score: [2, 1] }), m('daily-win', { score: [1, 1] })]).toEqual([1, 0]);
    expect([m('daily-tight', { score: [0, 1] }), m('daily-tight', { score: [4, 2] })]).toEqual([1, 0]);
    expect([m('daily-first', { goals: [goal(0), goal(1)] }), m('daily-first', { goals: [goal(1), goal(0)] }), m('daily-first', {})]).toEqual([1, 0, 0]);
    expect([m('daily-two-scorers', { goals: [goal(0, 1, 3), goal(0, 2, 4)] }), m('daily-two-scorers', { goals: [goal(0, 1, 3), goal(0, 2, 3)] })]).toEqual([1, 0]);
    expect(m('daily-matches', {})).toBe(1);
    const pens: Partial<MatchResult> = { mode: 'shootout', score: [2, 1], shootout: [[true, true, false], [true, false, false]] };
    expect([m('daily-pens', pens), m('daily-stop', pens), m('daily-shootout', pens)]).toEqual([2, 2, 1]);
    expect([m('daily-training', { trainingPoints: 7 }), m('daily-training-big', { trainingPoints: 7 })]).toEqual([7, 7]);
  });

  it('gives a badge for seven done, on any days, and another for collecting them all', () => {
    resetAll();
    const p = getProgress();
    p.counts = { 'daily-win': 6 };
    p.stickers = DAILIES.map((d) => d.id).filter((id) => id !== 'daily-matches');
    const now = dayOf('daily-matches');
    recordDaily(match(), now);
    expect(recordDaily(match(), now).stickers.map((s) => s.id)).toEqual(['daily-matches', 'daily-fan', 'daily-champion']);
    expect(unlockedIcons()).toEqual(expect.arrayContaining(['📅', '🦸']));
  });

  it('keeps today in the save, gives an old save a fresh start, and drops one that does not read', () => {
    resetAll();
    getTeams();
    const now = dayOf('daily-goals');
    recordDaily(match({ goals: [goal(0)] }), now);
    reloadSave();
    expect(getProgress().daily).toEqual({ day: dayKey(now), id: 'daily-goals', progress: 1, done: false });
    const load = (daily: unknown) => {
      const save = JSON.parse(localStorage.getItem(KEY)!);
      save.progress = { ...save.progress, stickers: ['first-win'] };
      if (daily === undefined) delete save.progress.daily; else save.progress.daily = daily;
      localStorage.setItem(KEY, JSON.stringify(save));
      reloadSave();
      expect(getProgress().stickers).toEqual(['first-win']);
      return getProgress().daily;
    };
    expect(load(undefined)).toBeNull();
    for (const bad of ['x', [], { day: '2027-01-01', id: 'nope' }, { day: 5, id: 'daily-win' }]) expect(load(bad)).toBeNull();
    // Never "done" without its sticker having been given.
    expect(load({ day: '2027-01-01', id: 'daily-goals', progress: 99, done: false })).toMatchObject({ progress: 2, done: false });
  });
});

describe('goals either side of half time', () => {
  it('a goal while the half-time whistle waits still counts as the first half', () => {
    const sim = cpuMatch({ halfSeconds: 20 });
    sim.clock = 20.4;
    expect(sim.minute).toBe(19);
    sim.half = 2;
    expect(sim.minute).toBe(20);
  });
});
