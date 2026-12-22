import { describe, expect, it } from 'vitest';
import { IDLE_INPUT, MatchSim, type SimConfig, type SimEvent } from '../game/sim';
import type { InputState } from '../game/input';
import { DRILLS, type Drill, type DrillId } from '../game/drills';
import type { AgeGroup } from '../data/types';
import { team } from './helpers';

type Game = Exclude<DrillId, 'shooting'>;
type Bot = (sim: MatchSim, drill: Drill, t: number) => InputState;

const start = (drill: DrillId, over: Partial<SimConfig> = {}, age: AgeGroup = 'U8') =>
  new MatchSim({ home: team('h', 'Home', age), away: team('a', 'Away', age), difficulty: 'normal', halfSeconds: 90, humanSide: 0, mode: 'training', drill, ...over });

const towards = (drill: Drill, x: number, z: number): InputState => {
  const p = drill.you.pos, l = Math.hypot(x - p.x, z - p.z);
  return l < 0.05 ? IDLE_INPUT : { ...IDLE_INPUT, moveX: (x - p.x) / l, moveZ: (z - p.z) / l };
};

/** A child who has got the hang of each game. */
const BOTS: Record<Game, Bot> = {
  // Lines up with the gate, then runs through it.
  dribble: (_sim, drill) => {
    const g = drill.gates[drill.next], p = drill.you.pos;
    const dir = drill.next < drill.gates.length / 2 ? 1 : -1;
    const lined = Math.abs(p.z - g.z) < 0.3 && (g.x - p.x) * dir > -0.1;
    return lined ? towards(drill, g.x + dir, g.z) : towards(drill, g.x - dir * 1.4, g.z);
  },
  // Aims at the star and taps Pass once a second.
  passing: (sim, drill, t) => {
    if (sim.ball.owner !== drill.you || !drill.target) return IDLE_INPUT;
    const to = drill.target.pos;
    return { ...towards(drill, to.x, to.z), pass: t % 60 === 0 };
  },
  // Follows the ball across the goal, a little late.
  keeper: (sim, drill) => {
    const b = sim.ball;
    if (b.owner || b.vel.x > -1) return IDLE_INPUT;
    const at = b.pos.z + (b.vel.z * (drill.you.pos.x - b.pos.x)) / b.vel.x;
    const off = at - drill.you.pos.z;
    return Math.abs(off) < 0.15 ? IDLE_INPUT : { ...IDLE_INPUT, moveZ: Math.sign(off) };
  },
};

function play(sim: MatchSim, bot: Bot, delay = 0): SimEvent[] {
  const seen: SimEvent[] = [];
  const queue: InputState[] = Array.from({ length: delay }, () => IDLE_INPUT);
  for (let t = 0; t < 60 * 200 && sim.phase !== 'fulltime'; t++) {
    queue.push(bot(sim, sim.drill!, t));
    sim.step(1 / 60, queue.shift()!);
    seen.push(...sim.events);
    sim.events.length = 0;
    for (const n of [sim.ball.pos.x, sim.ball.pos.z, drillX(sim)]) expect(Number.isFinite(n)).toBe(true);
  }
  expect(sim.phase).toBe('fulltime');
  return seen;
}
const drillX = (sim: MatchSim) => sim.drill!.you.pos.x;
const idle: Bot = () => IDLE_INPUT;

describe('training games', () => {
  it.each(['dribble', 'passing', 'keeper'] as Game[])('%s can be played well at every age and level, and doing nothing scores less', (id) => {
    let bot = 0, still = 0;
    for (const difficulty of ['easy', 'normal', 'hard'] as const) for (const age of ['U5', 'U8', 'U10'] as AgeGroup[]) {
      const a = start(id, { difficulty }, age), b = start(id, { difficulty }, age);
      const events = play(a, BOTS[id], id === 'keeper' ? 12 : 0);
      play(b, idle);
      expect(a.trainingPoints, `${id} ${difficulty} ${age}`).toBeGreaterThanOrEqual(DRILLS[id].good);
      // The points on the messages add up to the score, and the match's own goals and restarts stay out of it.
      expect(events.reduce((n, e) => n + (e.type === 'drill' ? e.points ?? 0 : 0), 0)).toBe(a.trainingPoints);
      expect(events.some((e) => e.type === 'goal' || e.type === 'foul' || e.type === 'restart')).toBe(false);
      expect(a.score[0]).toBe(a.trainingPoints);
      bot += a.trainingPoints;
      still += b.trainingPoints;
    }
    expect(bot).toBeGreaterThan(still * 1.4);
  });

  it('gives a keeper nobody is moving no points for the shots that hit them', () => {
    for (const difficulty of ['easy', 'normal'] as const) {
      const sim = start('keeper', { difficulty, halfSeconds: 180 });
      const lucky = play(sim, idle).filter((e) => e.text?.startsWith('Lucky'));
      expect(lucky.length).toBeGreaterThan(0);
      expect(sim.trainingPoints).toBe(0);
    }
  });

  it('puts the right players on the pitch', () => {
    const count = (s: MatchSim) => [s.teamOf(0).length, s.teamOf(1).length];
    expect(count(start('shooting'))).toEqual([5, 1]);
    expect(start('shooting').drill).toBeNull();
    expect(count(start('dribble'))).toEqual([1, 0]);
    expect(count(start('passing', { difficulty: 'easy' }))).toEqual([4, 0]);
    expect(count(start('passing', { assist: true }))).toEqual([4, 0]);
    expect(count(start('passing'))).toEqual([4, 1]);
    expect(count(start('keeper'))).toEqual([1, 4]);
    expect(start('keeper').controlled?.isKeeper).toBe(true);
  });

  it('gives 3 more for a lap without knocking a cone over, and stands the cones up again', () => {
    const clean = start('dribble', { halfSeconds: 40 });
    expect(play(clean, BOTS.dribble).find((e) => e.text === 'Clean lap!')?.points).toBe(4);
    const messy = start('dribble', { halfSeconds: 40 });
    const cone = messy.drill!.cones[0];
    messy.drill!.you.pos = { x: cone.x, z: cone.z };
    messy.step(1 / 60, IDLE_INPUT);
    expect(cone.down).toBe(true);
    const laps = play(messy, BOTS.dribble).filter((e) => e.text === 'All the way round!');
    expect(laps[0]?.points).toBe(1);
    expect(cone.down).toBe(false);
  });

  it('never heads a lobbed pass at goal in the passing game', () => {
    for (const age of ['U5', 'U8', 'U10'] as const) {
      const lobs: Bot = (sim, drill, t) => { const i = BOTS.passing(sim, drill, t); return { ...i, pass: false, lob: i.pass }; };
      const sim = start('passing', { difficulty: 'easy' }, age);
      expect(play(sim, lobs).filter((e) => e.type === 'shot'), age).toEqual([]);
      expect(sim.trainingPoints, age).toBeGreaterThan(0);
    }
  });

  it('fetches the ball back when it is kicked away', () => {
    for (const id of ['dribble', 'passing'] as Game[]) {
      const sim = start(id, { halfSeconds: 60 });
      let away = 0;
      play(sim, (s, d, t) => {
        away = s.ball.owner ? 0 : away + 1;
        expect(away).toBeLessThan(60 * 5);
        return { ...IDLE_INPUT, moveX: 1, shootHeld: t % 90 < 45, trick: t % 50 === 0, lob: t % 70 === 0 && !!d };
      });
    }
  });

  it('pauses, and waits for the last shot before the whistle', () => {
    const sim = start('keeper', { halfSeconds: 5 });
    sim.togglePause();
    for (let i = 0; i < 60; i++) sim.step(1 / 60, IDLE_INPUT);
    expect(sim.clock).toBe(0);
    sim.togglePause();
    while (!sim.drill!.busy) sim.step(1 / 60, IDLE_INPUT);
    sim.clock = 5;
    sim.step(1 / 60, IDLE_INPUT);
    expect(sim.phase).toBe('play');
    for (let i = 0; i < 60 * 3; i++) sim.step(1 / 60, IDLE_INPUT);
    expect(sim.phase).toBe('fulltime');
  });
});
