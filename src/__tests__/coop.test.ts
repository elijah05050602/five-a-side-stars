import { describe, expect, it } from 'vitest';
import { IDLE_INPUT, MatchSim, type SimConfig, type SimPlayer } from '../game/sim';
import type { InputState } from '../game/input';
import { createTournament, humanStillIn } from '../game/tournament';
import { seedRandom } from './setup';
import { team } from './helpers';

const STEP = 1 / 60;
const pair = (over: Partial<SimConfig> = {}) =>
  new MatchSim({ home: team('h', 'Home'), away: team('a', 'Away'), difficulty: 'normal', halfSeconds: 60, humanSide: 0, humanSide2: 0, ...over });
const press = (over: Partial<InputState>): InputState => ({ ...IDLE_INPUT, ...over });

/** In open play, with my four outfield players and the ball where the test wants them, and the other team far away. */
function openPlay(sim: MatchSim, spots: [number, number][]): SimPlayer[] {
  sim.phase = 'play';
  const mine = sim.teamOf(0).filter((p) => !p.isKeeper);
  mine.forEach((p, i) => { p.pos = { x: spots[i][0], z: spots[i][1] }; p.vel = { x: 0, z: 0 }; });
  sim.teamOf(1).forEach((p, i) => { p.pos = { x: 13, z: i * 2 - 4 }; p.vel = { x: 0, z: 0 }; p.speedMul = 0; });
  return mine;
}
const giveBall = (sim: MatchSim, p: SimPlayer) => { sim.ball.owner = p; sim.ball.pos = { x: p.pos.x + 0.3, z: p.pos.z }; sim.ball.vel = { x: 0, z: 0 }; };

describe('two players on one team', () => {
  it('leaves the other team to the computer', () => {
    const sim = pair();
    expect(sim.coop).toBe(true);
    expect(sim.isHuman(0)).toBe(true);
    expect(sim.isHuman(1)).toBe(false);
    expect(sim.controlledBy[1]).toBeNull();
  });

  it('is not switched on when they play against each other', () => {
    const sim = pair({ humanSide2: 1 });
    expect(sim.coop).toBe(false);
    expect(sim.controlled!.side).toBe(0);
    expect(sim.controlled2!.side).toBe(1);
  });

  it('starts with one on the ball and the other beside them', () => {
    const sim = pair();
    expect(sim.controlled).toBe(sim.ball.owner);
    expect(sim.controlled2).not.toBeNull();
    expect(sim.controlled2).not.toBe(sim.controlled);
    expect(sim.controlled2!.side).toBe(0);
  });

  it('through whole matches they never share a player, and whoever has the ball is always controlled', () => {
    for (const seed of [1, 2, 3, 4]) {
      seedRandom(seed);
      const sim = pair({ supers: true, halfSeconds: 40 });
      const kinds = new Set<string>();
      for (let i = 0; i < 60 * 400 && sim.phase !== 'fulltime'; i++) {
        const wobble = (k: number): InputState => press({
          moveX: Math.sin(i / 50 + k), moveZ: Math.cos(i / 37 + k * 2), pass: i % (97 + k) === 0, shootHeld: i % (240 + k) < 20,
          switchPlayer: i % (131 + k * 7) === 0, trick: i % (170 + k) === 0, lob: i % (311 + k) === 0,
        });
        sim.step(STEP, wobble(0), wobble(3));
        if (sim.setPiece) kinds.add(sim.setPiece.kind);
        expect(sim.controlled).not.toBeNull();
        expect(sim.controlled2).not.toBeNull();
        expect(sim.controlled).not.toBe(sim.controlled2);
        expect([sim.controlled!.side, sim.controlled2!.side]).toEqual([0, 0]);
        // The pick is made at the start of a step, so a ball won during one is somebody's by the next.
        const owner = sim.ball.owner;
        if (sim.phase === 'play' && owner?.side === 0 && owner.holdTime > 0.05) expect([sim.controlled, sim.controlled2]).toContain(owner);
        sim.events.length = 0;
      }
      expect(sim.phase).toBe('fulltime');
      expect(kinds.size).toBeGreaterThan(0);
    }
  });

  it('each stick moves its own player', () => {
    const sim = pair();
    const mine = openPlay(sim, [[-6, -4], [-6, 4], [0, -3], [0, 3]]);
    giveBall(sim, mine[2]);
    sim.controlledBy[0] = mine[2];
    sim.partner = mine[3];
    for (let i = 0; i < 20; i++) sim.step(STEP, press({ moveZ: -1 }), press({ moveZ: 1 }));
    expect(sim.controlled).toBe(mine[2]);
    expect(sim.controlled2).toBe(mine[3]);
    expect(mine[2].vel.z).toBeLessThan(-1);
    expect(mine[3].vel.z).toBeGreaterThan(1);
  });

  it('a pass from one to the other leaves both with the player they had', () => {
    const sim = pair();
    const mine = openPlay(sim, [[-9, -5], [-9, 5], [0, -3], [0, 3]]);
    giveBall(sim, mine[2]);
    sim.controlledBy[0] = mine[2];
    sim.partner = mine[3];
    sim.step(STEP, press({ moveZ: 1, pass: true }), IDLE_INPUT);
    for (let i = 0; i < 120 && sim.ball.owner !== mine[3]; i++) sim.step(STEP, IDLE_INPUT, IDLE_INPUT);
    expect(sim.ball.owner).toBe(mine[3]);
    sim.step(STEP, IDLE_INPUT, IDLE_INPUT);
    expect(sim.controlled).toBe(mine[2]);
    expect(sim.controlled2).toBe(mine[3]);
  });

  it('when a computer team-mate gets the ball only one of them changes player, the one who passed it', () => {
    const sim = pair();
    const mine = openPlay(sim, [[-6, -4], [-9, 5], [0, -3], [0, 3]]);
    sim.controlledBy[0] = mine[2];
    sim.partner = mine[3];
    sim.ball.lastKick = mine[3];
    giveBall(sim, mine[0]);
    sim.step(STEP, IDLE_INPUT, IDLE_INPUT);
    expect(sim.controlled).toBe(mine[2]);
    expect(sim.controlled2).toBe(mine[0]);
  });

  it('switch jumps to a team-mate nobody is playing as, and never leaves the ball', () => {
    const sim = pair();
    const mine = openPlay(sim, [[-3, -4], [-9, 5], [0, -3], [0, 3]]);
    giveBall(sim, mine[2]);
    sim.controlledBy[0] = mine[2];
    sim.partner = mine[3];
    sim.step(STEP, press({ switchPlayer: true }), press({ switchPlayer: true }));
    expect(sim.controlled).toBe(mine[2]);
    expect(sim.controlled2).toBe(mine[0]);
  });

  it("player 2's super is done by player 2's player", () => {
    const sim = pair({ supers: true });
    const mine = openPlay(sim, [[-6, -4], [-9, 5], [0, -3], [0, 3]]);
    giveBall(sim, mine[3]);
    sim.controlledBy[0] = mine[2];
    sim.partner = mine[3];
    sim.superMeter[0] = 1;
    sim.step(STEP, press({ trick: true }), IDLE_INPUT);
    expect(sim.superPending).toBeNull(); // player 1 is not on the ball
    sim.step(STEP, IDLE_INPUT, press({ trick: true }));
    expect(sim.superPending?.p).toBe(mine[3]);
  });

  /** Player 1 runs the ball at goal and shoots; player 2 does whatever `two` says. Returns how long player 2 stood on the ball, and the sim. */
  const season = (two: (i: number) => InputState) => {
    let stuck = 0, ours = 0;
    for (const seed of [1, 2, 3]) {
      seedRandom(seed);
      const sim = pair({ halfSeconds: 60 });
      for (let i = 0; i < 60 * 300 && sim.phase !== 'fulltime'; i++) {
        const me = sim.controlled!, b = sim.ball;
        const to = b.owner === me ? { x: sim.length / 2 - me.pos.x, z: -me.pos.z } : { x: b.pos.x - me.pos.x, z: b.pos.z - me.pos.z };
        const l = Math.hypot(to.x, to.z) || 1;
        sim.step(STEP, press({ moveX: to.x / l, moveZ: to.z / l, pass: i % 90 === 0, shootHeld: b.owner === me && i % 120 < 30 }), two(i));
        sim.events.length = 0;
        if (sim.phase !== 'play' || sim.ball.owner?.side !== 0 || sim.ball.owner.isKeeper) continue;
        ours++;
        if (sim.ball.owner === sim.controlled2) stuck++;
      }
    }
    return stuck / ours;
  };

  it('with nobody on the second controls, the one who is there gets the ball and the other never freezes on it', () => {
    expect(season(() => IDLE_INPUT)).toBeLessThan(0.1);
    // Somebody who is there keeps their own player.
    expect(season((i) => press({ moveX: Math.sin(i / 40), moveZ: Math.cos(i / 40) }))).toBeGreaterThan(0.15);
  });

  it('hands the player back the moment somebody picks the second controls up', () => {
    const sim = pair();
    const mine = openPlay(sim, [[-6, -4], [-6, 4], [0, -3], [0, 3]]);
    giveBall(sim, mine[2]);
    sim.controlledBy[0] = mine[2];
    sim.partner = mine[3];
    for (let i = 0; i < 60 * 5; i++) { giveBall(sim, mine[2]); sim.step(STEP, press({ moveZ: 0.2 }), IDLE_INPUT); }
    const two = sim.controlled2!, z = two.pos.z;
    for (let i = 0; i < 20; i++) { giveBall(sim, mine[2]); sim.step(STEP, press({ moveZ: 0.2 }), press({ moveZ: -1 })); }
    expect(sim.controlled2).toBe(two);
    expect(two.pos.z).toBeLessThan(z);
  });

  it('in a shoot-out they take turns to shoot, and the other goes in goal for the reply', () => {
    const sim = pair({ mode: 'shootout' });
    const order: string[] = [];
    let last = -1;
    for (let i = 0; i < 60 * 200 && sim.phase !== 'fulltime' && order.length < 6; i++) {
      const so = sim.shootout!;
      const n = so.results[0].length + so.results[1].length;
      if (sim.phase === 'setpiece' && n !== last) {
        last = n;
        const [one, two] = [sim.controlled, sim.controlled2];
        expect([one, two].filter(Boolean)).toHaveLength(1);
        const up = (one ?? two)!;
        expect(up.side).toBe(0);
        expect(up.isKeeper).toBe(so.taking === 1);
        order.push(`${one ? 'P1' : 'P2'} ${up.isKeeper ? 'saves' : 'shoots'}`);
      }
      sim.step(STEP, IDLE_INPUT, IDLE_INPUT);
      sim.events.length = 0;
    }
    expect(order).toEqual(['P1 shoots', 'P2 saves', 'P2 shoots', 'P1 saves', 'P1 shoots', 'P2 saves']);
  });

  it('a cup played together has one human team, and is out when that team is', () => {
    const s = createTournament(team('h', 'Home'), 'normal', 60, false, undefined, true);
    expect(s.coop).toBe(true);
    expect(s.twoPlayer).toBe(false);
    s.stage = 'final';
    s.final = { ...s.semis[1], home: s.semis[0].away };
    expect(humanStillIn(s)).toBe(false);
  });
});
