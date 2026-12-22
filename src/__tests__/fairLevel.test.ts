import { describe, expect, it } from 'vitest';
import { FAIR_START, fairOptions, levelAfterLeaving, levelOffer, nextFairLevel, nextMatch } from '../game/fairLevel';
import type { MatchResult } from '../game/MatchScene';
import type { StartOptions } from '../ui/screens';
import { team } from './helpers';

const home = team('h', 'Home'), away = team('a', 'Away');
type Result = Pick<MatchResult, 'score' | 'mode' | 'twoPlayer'>;

const options = (over: Partial<StartOptions> = {}): StartOptions => ({ home, away, difficulty: 'normal', halfSeconds: 60, mode: 'match', ...over });
const result = (score: [number, number], over: Partial<Result> = {}): Result => ({ mode: 'match', score, twoPlayer: false, ...over });
const finish = (r: Result, o: StartOptions, starter = false) => nextMatch(o, r, starter);

describe('Just Right', () => {
  it('goes up after a win and down faster after a loss, by more when it was one-sided', () => {
    expect(nextFairLevel(0.5, [1, 0])).toBeGreaterThan(0.5);
    expect(nextFairLevel(0.5, [4, 0])).toBeGreaterThan(nextFairLevel(0.5, [1, 0]));
    expect(0.5 - nextFairLevel(0.5, [0, 1])).toBeGreaterThan(nextFairLevel(0.5, [1, 0]) - 0.5);
    expect(nextFairLevel(0.5, [0, 4])).toBeLessThan(nextFairLevel(0.5, [0, 1]));
    expect(nextFairLevel(0, [0, 9])).toBe(0);
    expect(nextFairLevel(1, [9, 0])).toBe(1);
  });

  it('plays the rematch at the new level', () => {
    const s = finish(result([3, 1]), options(fairOptions(FAIR_START)));
    const level = nextFairLevel(FAIR_START, [3, 1]);
    expect(s.fairLevel).toBe(level);
    expect(s.tougher).toBe(true);
    expect(s.again).toMatchObject({ fair: true, cpuLevel: level });
    expect(finish(result([0, 1]), s.again).tougher).toBe(false);
  });

  it('follows two players on one team, whose result also counts as two-player', () => {
    const coop = options({ ...fairOptions(0.4), coop: true });
    const s = finish(result([3, 0], { twoPlayer: true }), coop);
    expect(s.fairLevel).toBeGreaterThan(0.4);
    expect(s.again).toMatchObject({ coop: true, cpuLevel: s.fairLevel });
    expect(levelOffer(options({ coop: true }), result([0, 4], { twoPlayer: true }), false)).toMatchObject({ to: 'fair' });
  });

  it('does not move for other matches', () => {
    const fair = fairOptions(0.4);
    expect(finish(result([5, 0]), options()).fairLevel).toBeUndefined();
    expect(finish(result([5, 0], { twoPlayer: true }), options({ ...fair, twoPlayer: true })).fairLevel).toBeUndefined();
    expect(finish(result([5, 4], { mode: 'shootout' }), options({ ...fair, mode: 'shootout' })).fairLevel).toBeUndefined();
  });
});

describe('leaving a match part-way', () => {
  it('counts as a loss when they were well behind, and not otherwise', () => {
    const o = options(fairOptions(0.5));
    expect(levelAfterLeaving(o, [0, 4])).toBe(nextFairLevel(0.5, [0, 4]));
    expect(levelAfterLeaving(o, [0, 1])).toBeUndefined();
    expect(levelAfterLeaving(o, [5, 0])).toBeUndefined();
  });

  it('never moves the level for matches that do not follow it', () => {
    expect(levelAfterLeaving(options(), [0, 4])).toBeUndefined();
    expect(levelAfterLeaving(options({ ...fairOptions(0.5), twoPlayer: true }), [0, 4])).toBeUndefined();
    expect(levelAfterLeaving(options({ ...fairOptions(0.5), mode: 'shootout' }), [0, 4])).toBeUndefined();
  });
});

describe('the rematch', () => {
  it('keeps count of who has won, and leaves draws out', () => {
    let s = finish(result([2, 0]), options());
    s = finish(result([1, 1]), s.again);
    s = finish(result([0, 1]), s.again);
    expect(s.again.series).toEqual([1, 1]);
  });

  it('keeps the training game', () => {
    const { again } = finish(result([0, 0], { mode: 'training' }), options({ mode: 'training', drill: 'dribble' }));
    expect(again).toEqual(options({ mode: 'training', drill: 'dribble' }));
  });
});

describe('the offer after a one-sided match', () => {
  const offer = (o: Partial<StartOptions>, score: [number, number], starter = false) => levelOffer(options(o), result(score), starter);

  it('is not made after a close one, or with two players against each other', () => {
    expect(offer({}, [2, 0])).toBeNull();
    expect(levelOffer(options({ twoPlayer: true }), result([5, 0], { twoPlayer: true }), false)).toBeNull();
  });

  it('is a level between the set ones', () => {
    expect(offer({ difficulty: 'normal' }, [4, 0])).toEqual({ to: 'fair', level: 0.75, tooEasy: true });
    expect(offer({ difficulty: 'hard' }, [0, 4])).toEqual({ to: 'fair', level: 0.75, tooEasy: false });
    expect(offer({ difficulty: 'normal' }, [0, 4])).toEqual({ to: 'fair', level: 0.25, tooEasy: false });
    expect(offer({ difficulty: 'hard' }, [4, 0])).toBeNull();
  });

  it('is Starter when there is nothing gentler, and moves on from Starter when that is too easy', () => {
    expect(offer({ difficulty: 'easy' }, [0, 3])).toEqual({ to: 'starter' });
    expect(offer(fairOptions(0), [0, 3])).toEqual({ to: 'starter' });
    expect(offer(fairOptions(0.4), [0, 3])).toBeNull();
    expect(offer({ difficulty: 'easy' }, [9, 0], true)).toMatchObject({ to: 'fair' });
    expect(offer({ difficulty: 'easy' }, [0, 3], true)).toBeNull();
  });
});
