import { describe, expect, it } from 'vitest';
import type { SimConfig } from '../game/sim';
import { IDLE_INPUT } from '../game/sim';
import { tierInfo } from '../game/league';
import { cpuMatch } from './helpers';
import { seedRandom } from './setup';

/** Shots over a few computer matches: how many a match, and the share from beyond 35% of the pitch's length. */
function shooting(over: Partial<SimConfig>, matches = 6): { shots: number; far: number } {
  let shots = 0, far = 0;
  for (let i = 0; i < matches; i++) {
    seedRandom(500 + i);
    const sim = cpuMatch({ halfSeconds: 60, ...over });
    for (let n = 0; sim.phase !== 'fulltime' && n < 60 * 60 * 10; n++) {
      sim.step(1 / 60, IDLE_INPUT);
      for (const e of sim.events) {
        if (e.type !== 'shot') continue;
        const p = sim.players.find((q) => q.info === e.player)!;
        shots++;
        if (Math.hypot(sim.goalX(p.side) - p.pos.x, p.pos.z) > sim.length * 0.35) far++;
      }
      sim.events.length = 0;
    }
  }
  return { shots: shots / matches, far: far / shots };
}

describe('picking chances', () => {
  it('Hard works the ball closer instead of shooting from far out', () => {
    const hard = shooting({ difficulty: 'hard' });
    expect(hard.far).toBeLessThan(0.1);
    // Still football with plenty going on, but not a shot every few seconds.
    expect(hard.shots).toBeGreaterThan(4);
    expect(hard.shots).toBeLessThan(18);
  });

  it('Normal still has a go from further out, and so do the leagues below the top', () => {
    expect(shooting({ difficulty: 'normal' }).far).toBeGreaterThan(0.2);
    expect(shooting({ cpuLevel: 0.45 }).far).toBeGreaterThan(0.2);
  });

  it('the top league picks its chances better than the one below, but shoots on sight more than Hard', () => {
    const top = shooting({ cpuLevel: tierInfo(1).level }, 12).far;
    expect(top).toBeLessThan(shooting({ cpuLevel: tierInfo(2).level }, 12).far);
    expect(top).toBeGreaterThan(shooting({ difficulty: 'hard' }, 12).far);
  });
});
