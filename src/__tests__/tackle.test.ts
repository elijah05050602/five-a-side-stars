import { describe, expect, it } from 'vitest';
import { IDLE_INPUT, MatchSim, type SimConfig } from '../game/sim';
import type { InputState } from '../game/input';
import { team } from './helpers';

/** An opponent on the ball in midfield, with your player `gap` metres in front of them and everyone else out of the way. */
function duel(gap: number, over: Partial<SimConfig> = {}) {
  const sim = new MatchSim({ home: team('h', 'Home'), away: team('a', 'Away'), difficulty: 'normal', halfSeconds: 60, humanSide: 0, ...over });
  const you = sim.teamOf(0).find((p) => !p.isKeeper)!;
  const them = sim.teamOf(1).find((p) => !p.isKeeper)!;
  sim.players.forEach((p, i) => { if (!p.isKeeper) p.pos = { x: p.side ? 10 : -10, z: i - 5 }; });
  you.pos = { x: -gap, z: 0 };
  them.pos = { x: 0.4, z: 0 };
  them.facing = Math.PI;
  sim.phase = 'play';
  sim.ball.owner = them;
  sim.ball.pos = { x: 0, z: 0 };
  sim.controlledBy[0] = you;
  return { sim, you, them };
}
const press: InputState = { ...IDLE_INPUT, shoot: true, shootHeld: true };
/** Press Tackle once and see whether your player comes away with it in the next half second. */
function tackle(gap: number, over?: Partial<SimConfig>) {
  const d = duel(gap, over);
  d.sim.step(1 / 60, press);
  let won = false;
  for (let i = 0; i < 30 && !won; i++) { won = d.sim.events.some((e) => e.type === 'tackle'); d.sim.step(1 / 60, IDLE_INPUT); }
  return { ...d, won };
}
const share = (n: number, f: () => boolean) => Array.from({ length: n }, f).filter(Boolean).length / n;

describe('the Tackle button', () => {
  it('usually wins the ball from close in front, and never from far away', () => {
    expect(share(100, () => tackle(1.2).won)).toBeGreaterThan(0.5);
    expect(share(30, () => tackle(6).won)).toBe(0);
  });

  it('gives you the ball and counts as a tackle', () => {
    let t = tackle(1.2);
    while (!t.won) t = tackle(1.2);
    expect(t.you.match.tackles).toBe(1);
    expect(t.sim.ball.lastTouch).toBe(t.you);
  });

  it('is a Shoot button again once your team has the ball', () => {
    const { sim, you } = duel(1.2);
    expect(sim.defending(0)).toBe(true);
    expect(sim.defending(1)).toBe(false);
    sim.ball.owner = you;
    expect(sim.defending(0)).toBe(false);
  });

  it('needs a rest between lunges, so hammering it does not pay', () => {
    const { sim, you } = duel(6);
    let starts = 0, was = 0;
    for (let i = 0; i < 120; i++) {
      sim.step(1 / 60, press);
      if (you.lunge > was) starts++;
      was = you.lunge;
    }
    expect(starts).toBeLessThanOrEqual(2);
  });

  it('does not shoot the ball straight away when the button is still held down', () => {
    for (let n = 0; n < 40; n++) {
      const { sim, you } = duel(1.2);
      sim.step(1 / 60, press);
      for (let i = 0; i < 30 && sim.ball.owner !== you; i++) sim.step(1 / 60, { ...IDLE_INPUT, shootHeld: true });
      if (sim.ball.owner !== you) continue;
      for (let i = 0; i < 6; i++) sim.step(1 / 60, { ...IDLE_INPUT, shootHeld: true });
      expect(you.charge).toBe(0);
      sim.events.length = 0;
      sim.step(1 / 60, IDLE_INPUT);
      expect(sim.events.some((e) => e.type === 'shot')).toBe(false);
      return;
    }
    throw new Error('never won the ball');
  });

  it('held on the way to a loose ball, powers up a shot as soon as you have it', () => {
    const { sim, you, them } = duel(3);
    sim.step(1 / 60, IDLE_INPUT); // they had it last...
    them.pos = { x: 9, z: 6 };
    sim.ball.owner = null; // ...and now nobody does
    sim.ball.pos = { x: 0, z: 0 };
    sim.ball.vel = { x: 0, z: 0 };
    expect(sim.defending(0)).toBe(true);
    const held: InputState = { ...IDLE_INPUT, moveX: 1, shootHeld: true };
    sim.step(1 / 60, { ...held, shoot: true });
    for (let i = 0; i < 180 && sim.ball.owner !== you; i++) sim.step(1 / 60, held);
    expect(sim.ball.owner).toBe(you);
    for (let i = 0; i < 6; i++) sim.step(1 / 60, held);
    expect(you.charge).toBeGreaterThan(0);
  });

  it("cannot take the ball out of the keeper's hands", () => {
    const { sim, you } = duel(1.2);
    const keeper = sim.teamOf(1).find((p) => p.isKeeper)!;
    keeper.handling = true;
    keeper.pos = { x: sim.length / 2 - 1.5, z: 0 };
    you.pos = { x: keeper.pos.x - 1, z: 0 };
    sim.ball.owner = keeper;
    sim.ball.pos = { ...keeper.pos };
    sim.step(1 / 60, press);
    for (let i = 0; i < 25; i++) sim.step(1 / 60, IDLE_INPUT);
    expect(you.match.tackles).toBe(0);
  });
});
