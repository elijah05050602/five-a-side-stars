import type { Difficulty, Player } from '../data/types';
import type { InputState } from './input';
import { vyForHeight } from './flight';
import type { MatchSim, Side, SimPlayer, V2 } from './sim';

/**
 * The training games. Shooting is the original one and its rules are in `sim.ts`; the other three are run by
 * `Drill` below, which the sim owns: it says who you control, moves everyone you do not, and gives out the points.
 * You are always side 0. No Three.js and no DOM; `drillProps.ts` draws the cones and the star.
 */
export type DrillId = 'shooting' | 'dribble' | 'passing' | 'keeper';
export const DRILL_IDS: readonly DrillId[] = ['shooting', 'dribble', 'passing', 'keeper'];

export interface DrillInfo {
  icon: string;
  name: string;
  /** On the setup screen and the pause card. */
  blurb: string;
  /** Points for the top headline on the results screen (and the game's sticker), and for the middle one. */
  great: number;
  good: number;
  headline: string;
  /** What to do, shown for the first few seconds. */
  tip: (passKey: string) => string;
}

export const DRILLS: Record<DrillId, DrillInfo> = {
  shooting: {
    icon: '🎯', name: 'Shooting', great: 10, good: 5, headline: 'Sharp shooting!', tip: () => '',
    blurb: 'Just you, a keeper and a bag of balls. Score as many as you can before the time runs out. Rocket shots count double!',
  },
  dribble: {
    icon: '🚧', name: 'Dribbling', great: 30, good: 15, headline: 'Twinkle toes!', tip: () => 'Run with the ball through the gate under the star!',
    blurb: 'Run with the ball through the gates of cones, following the star. Every gate is a point. Go all the way round without knocking a cone over for 3 more!',
  },
  passing: {
    icon: '🤝', name: 'Passing', great: 30, good: 15, headline: 'Pinpoint passing!', tip: (pass) => `Aim at the team-mate under the star, then ${pass} to pass!`,
    blurb: 'Pass to the team-mate under the star. Every good pass is a point. After five in a row they count double, until one goes astray!',
  },
  keeper: {
    icon: '🧤', name: 'Goalkeeping', great: 30, good: 15, headline: 'Super saves!', tip: () => 'Move along your line to get in the way of the shots!',
    blurb: 'You are in goal and the shots keep coming. Get in the way, or push the stick as the ball arrives to dive. A save is a point, and a clean catch is 2!',
  },
};

export interface Gate { x: number; z: number }
export interface Cone { x: number; z: number; down: boolean; gate: number }

/** Passes in a row before they count double. */
export const DOUBLE_AFTER = 5;
export const CLEAN_LAP = 3;
/** Seconds a shooter takes to line a shot up, and the pause after it before the next. */
const AIM_TIME = 1.1;
const REST_TIME = 1.1;

const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const gap = (a: V2, b: V2) => Math.hypot(a.x - b.x, a.z - b.z);

/** Whether this player of a starting five is on the pitch for a training game. */
export function inDrill(drill: DrillId, side: Side, info: Player, five: readonly Player[], difficulty: Difficulty, assist: boolean): boolean {
  const keeper = info === five[0]; // startingFive puts the keeper first
  const first = five[1];
  switch (drill) {
    case 'shooting': return side === 0 || info.position === 'GK';
    // The first striker takes the cones on alone.
    case 'dribble': return side === 0 && info === (five.find((p) => p.position === 'ATT') ?? first);
    // Your outfield players, and from Normal up someone in the middle trying to cut the passes out.
    case 'passing': return side === 0 ? !keeper : difficulty !== 'easy' && !assist && info === first;
    case 'keeper': return side === 0 ? keeper : !keeper;
  }
}

export class Drill {
  /** The player you control. */
  you: SimPlayer;
  /** Where the star is (null = nowhere). */
  marker: V2 | null = null;
  /** Dribbling: the gates in the order to run them, their cones, and the one to go through next. */
  readonly gates: Gate[] = [];
  readonly cones: Cone[] = [];
  next = 0;
  /** Passing: the team-mate to find. */
  target: SimPlayer | null = null;
  /** Good passes, saves or clean gates in a row. */
  streak = 0;
  private lastX = 0;
  private loose = 0;
  /** Goalkeeping: shots since you last moved. A save counts if you moved for this shot or the one before. */
  private still = 2;
  private timer = 0;
  private shots = 0;
  private shooter: SimPlayer | null = null;
  private aim = { z: 0, y: 0 };
  private stage: 'aim' | 'flight' | 'rest' = 'aim';
  private readonly easy: boolean;
  private readonly hard: boolean;

  constructor(private readonly sim: MatchSim, readonly id: Exclude<DrillId, 'shooting'>) {
    this.easy = !!sim.config.assist || sim.config.difficulty === 'easy';
    this.hard = !this.easy && sim.config.difficulty === 'hard';
    this.you = sim.teamOf(0)[0];
    // Whoever is in goal has the gloves, and nobody else does, however odd the squad.
    for (const p of sim.players) p.isKeeper = id === 'keeper' && p.side === 0;
    const L = sim.length, W = sim.width;
    if (id === 'dribble') {
      // Up one side of the pitch and back down the other, weaving in and out.
      const xs = [-0.3, -0.1, 0.1, 0.3];
      xs.forEach((x, i) => this.gates.push({ x: x * L, z: -W * (i % 2 ? 0.12 : 0.32) }));
      [...xs].reverse().forEach((x, i) => this.gates.push({ x: x * L, z: W * (i % 2 ? 0.32 : 0.12) }));
      this.gates.forEach((g, gate) => { for (const s of [-1, 1]) this.cones.push({ x: g.x, z: g.z + s * this.gateHalf, down: false, gate }); });
      this.you.pos = { x: -L * 0.42, z: this.gates[0].z };
      this.lastX = this.you.pos.x;
      this.marker = this.gates[0];
      this.giveBall(this.you);
    } else if (id === 'passing') {
      sim.teamOf(0).forEach((p, i) => {
        p.home = { x: (i < 2 ? -1 : 1) * L * 0.18, z: (i % 2 ? 1 : -1) * W * 0.2 };
        p.pos = { ...p.home };
      });
      for (const p of sim.teamOf(1)) { p.home = { x: 0, z: 0 }; p.pos = { x: 0, z: 0 }; }
      this.giveBall(this.you);
      this.newTarget(null);
    } else {
      const own = sim.ownGoalX(0);
      this.you.pos = { x: own + 0.4, z: 0 };
      const row = sim.teamOf(1);
      row.forEach((p, i) => {
        const across = row.length > 1 ? i / (row.length - 1) - 0.5 : 0;
        p.home = { x: own + L * (0.34 - 0.1 * Math.abs(across)), z: across * W * 0.6 };
        p.pos = { ...p.home };
      });
      this.nextShot();
    }
  }

  /** Half the width of a gate: room to spare on Easy, tight on Hard. */
  get gateHalf(): number { return this.you.radius + this.sim.stats.scale * (this.easy ? 1.0 : this.hard ? 0.6 : 0.8) + 0.2; }

  /** A shot is on its way: the whistle waits for it. */
  get busy(): boolean { return this.id === 'keeper' && this.stage === 'flight'; }

  /** Move a player for this step. False leaves them to the usual human controls. */
  drive(p: SimPlayer, input: InputState | null): boolean {
    if (this.id === 'keeper') {
      if (p === this.you) this.driveKeeper(p, input);
      else this.sim.steer(p, { x: 0, z: 0 }, 30);
      return true;
    }
    if (p === this.you) return !input;
    if (p.side === 1) this.driveMiddle(p);
    else this.driveMate(p);
    return true;
  }

  /** After each step: did anything score, and does the ball need fetching? */
  step(dt: number): void {
    this.timer += dt;
    if (this.id === 'dribble') this.stepDribble(dt);
    else if (this.id === 'passing') this.stepPassing(dt);
    else this.stepKeeper();
  }

  // ---------- dribbling ----------

  private stepDribble(dt: number): void {
    const p = this.you;
    const onBall = this.sim.ball.owner === p;
    for (const c of this.cones) {
      if (c.down || gap(c, p.pos) > p.radius + 0.14) continue;
      c.down = true;
      this.streak = 0;
      this.say('Oops, a cone!');
    }
    const g = this.gates[this.next];
    const crossed = (this.lastX - g.x) * (p.pos.x - g.x) <= 0 && this.lastX !== p.pos.x;
    if (onBall && crossed && Math.abs(p.pos.z - g.z) < this.gateHalf) {
      this.streak++;
      this.next = (this.next + 1) % this.gates.length;
      this.marker = this.gates[this.next];
      if (this.next === 0) {
        const clean = this.cones.every((c) => !c.down);
        for (const c of this.cones) c.down = false;
        if (clean) this.score(1 + CLEAN_LAP, 'Clean lap!'); else this.score(1, 'All the way round!');
      } else this.score(1);
    }
    this.lastX = p.pos.x;
    if (this.lost(dt, 2)) this.giveBall(p);
  }

  // ---------- passing ----------

  private stepPassing(dt: number): void {
    const o = this.sim.ball.owner;
    if (o && o !== this.you) {
      if (o.side === 1) {
        this.miss('Cut out!');
        this.giveBall(this.you);
        o.kickCooldown = 1;
      } else {
        const from = this.you;
        this.you = o;
        if (o === this.target) {
          this.streak++;
          const double = this.streak > DOUBLE_AFTER;
          this.score(double ? 2 : 1, this.streak === DOUBLE_AFTER ? 'Five in a row! Now they count double!' : '');
          this.newTarget(from);
        } else this.miss('Find the star!');
      }
    }
    if (this.target) this.marker = this.target.pos;
    if (this.lost(dt, 1.2)) { this.miss('Try again!'); this.giveBall(this.you); }
  }

  /** Someone new to find: not the player with the ball, and not the one it just came from. */
  private newTarget(from: SimPlayer | null): void {
    const mates = this.sim.teamOf(0).filter((p) => p !== this.you);
    const fresh = mates.filter((p) => p !== from);
    this.target = pick(fresh.length ? fresh : mates) ?? null;
    this.marker = this.target?.pos ?? null;
  }

  /** Team-mates wait on their spots. The one the ball is coming to steps out to meet it. */
  private driveMate(p: SimPlayer): void {
    const sim = this.sim, b = sim.ball;
    if (!b.owner) {
      const mates = sim.teamOf(0).filter((m) => m !== b.lastKick);
      const meets = b.receiver ?? mates.sort((x, y) => gap(x.pos, b.pos) - gap(y.pos, b.pos))[0];
      if (p === meets) { sim.moveTowards(p, sim.interceptPoint(p), 1); return; }
    }
    sim.moveTowards(p, p.home, 0.8);
  }

  /** The one in the middle shuffles across to block the way to the star, but never leaves the middle or tackles. */
  private driveMiddle(p: SimPlayer): void {
    const sim = this.sim, b = sim.ball;
    if (b.owner) p.kickCooldown = Math.max(p.kickCooldown, 0.05);
    const to = this.target?.pos ?? { x: 0, z: 0 };
    const room = sim.width * (this.hard ? 0.16 : 0.1);
    const x = (b.pos.x + to.x) / 2, z = (b.pos.z + to.z) / 2, d = Math.hypot(x, z);
    const k = d > room ? room / d : 1;
    sim.moveTowards(p, { x: x * k, z: z * k }, this.hard ? 0.55 : 0.35);
  }

  // ---------- goalkeeping ----------

  private driveKeeper(p: SimPlayer, input: InputState | null): void {
    const sim = this.sim, b = sim.ball;
    const own = sim.ownGoalX(0);
    const push = input?.moveZ ?? 0;
    if (Math.abs(push) > 0.3) this.still = 0;
    sim.steer(p, { x: 0, z: push * sim.stats.speed * p.speedMul }, 26);
    p.pos.x = own + 0.4;
    const post = sim.goalWidth / 2 + 0.1;
    p.pos.z = clamp(p.pos.z, -post, post);
    p.facing = b.owner === p ? 0 : Math.atan2(b.pos.z - p.pos.z, b.pos.x - p.pos.x);
    // A dive waits until the ball is nearly there, so running across early never leaves you lying on the grass.
    const coming = !b.owner && this.stage === 'flight' && b.vel.x < -3;
    const t = coming ? (p.pos.x - b.pos.x) / b.vel.x : 99;
    if (Math.abs(push) > 0.5 && t > 0 && t < 0.32) sim.startDive(p, Math.sign(push), sim.goalWidth * 0.35);
  }

  private stepKeeper(): void {
    const sim = this.sim, b = sim.ball, keeper = this.you, p = this.shooter;
    if (this.stage === 'aim') {
      if (p && this.timer > AIM_TIME) this.shoot(p);
      return;
    }
    if (this.stage === 'rest') {
      if (this.timer > REST_TIME) this.nextShot();
      return;
    }
    if (b.inGoal) this.miss("It's in! Next one!");
    else if (this.still > 1 && (b.owner === keeper || b.lastTouch === keeper)) this.say('Lucky! Move to make saves!');
    else if (b.owner === keeper) { this.streak++; this.score(2, this.streak >= 3 ? `${this.streak} in a row!` : 'What a catch!'); }
    else if (b.lastTouch === keeper) { this.streak++; this.score(1, this.streak >= 3 ? `${this.streak} in a row!` : 'Great save!'); }
    else if (this.timer > 2.5 || b.vel.x > 0 || Math.hypot(b.vel.x, b.vel.z) < 0.5) this.say('Missed! Lucky!');
    else return;
    this.still++;
    this.marker = null;
    this.stage = 'rest';
    this.timer = 0;
  }

  private nextShot(): void {
    const sim = this.sim;
    const others = sim.teamOf(1).filter((p) => p !== this.shooter);
    const p = pick(others.length ? others : sim.teamOf(1));
    if (!p) return;
    this.shooter = p;
    // Always between the posts, higher as the session goes on, and mostly to where the keeper is not: standing still will not do.
    const wide = sim.goalWidth / 2 - sim.ball.radius - 0.15;
    let z = rand(-1, 1) * wide * (0.65 + 0.35 * this.heat);
    if (Math.random() < (this.easy ? 0.6 : 0.85)) z = this.awayFrom(this.you.pos.z, wide);
    this.aim = { z, y: sim.ball.radius + Math.random() * sim.goalHeight * (0.3 + 0.35 * this.heat) };
    // They look where they are going to shoot, for sharp eyes. On Easy a star shows it as well.
    p.facing = Math.atan2(this.aim.z - p.pos.z, sim.ownGoalX(0) - p.pos.x);
    if (this.easy) this.marker = { x: sim.ownGoalX(0) + 0.4, z: this.aim.z };
    this.you.handling = false;
    this.giveBall(p);
    this.stage = 'aim';
    this.timer = 0;
  }

  /** Somewhere in the goal out of reach of a keeper who stays where they are. */
  private awayFrom(z: number, wide: number): number {
    const reach = Math.min(this.sim.stats.keeperReach * 0.7, wide * 0.85);
    const gaps = [[-wide, z - reach], [z + reach, wide]].filter(([lo, hi]) => hi > lo);
    const [lo, hi] = pick(gaps);
    return rand(lo, hi);
  }

  /** How warmed up the shooters are, 0 to 1 over the first 20 shots. */
  private get heat(): number { return Math.min(1, this.shots / 20); }

  private shoot(p: SimPlayer): void {
    const sim = this.sim, b = sim.ball;
    const dir = { x: sim.ownGoalX(0) - b.pos.x, z: this.aim.z - b.pos.z };
    const pace = (this.easy ? 0.68 : this.hard ? 0.95 : 0.8) + 0.15 * this.heat;
    const speed = sim.stats.power * pace;
    sim.kick(p, dir, speed, vyForHeight(Math.hypot(dir.x, dir.z), speed, this.aim.y, Math.max(3, speed * 0.6)));
    p.kickKind = 'shot';
    this.shots++;
    this.stage = 'flight';
    this.timer = 0;
    sim.events.push({ type: 'shot', side: p.side, player: p.info });
  }

  // ---------- shared ----------

  /** The ball has been in a net, off the pitch, or out of everyone's reach for this long. */
  private lost(dt: number, wait: number): boolean {
    const b = this.sim.ball;
    this.loose = b.owner ? 0 : this.loose + dt;
    const still = Math.hypot(b.vel.x, b.vel.z) < 1;
    return !b.owner && (b.inGoal !== 0 || this.sim.isOut() || (still && this.loose > wait) || this.loose > 4);
  }

  private giveBall(p: SimPlayer): void {
    const b = this.sim.ball;
    b.owner = p;
    b.pos = { x: p.pos.x + Math.cos(p.facing) * 0.4, z: p.pos.z + Math.sin(p.facing) * 0.4 };
    b.vel = { x: 0, z: 0 };
    b.y = 0;
    b.vy = 0;
    b.inGoal = 0;
    b.lastTouch = p;
    b.wasPass = false;
    b.receiver = null;
    p.kickCooldown = 0;
    p.touchTimer = 0;
    this.loose = 0;
  }

  private score(points: number, text = ''): void {
    this.sim.trainingPoints += points;
    this.sim.score[0] = this.sim.trainingPoints;
    this.say(text, points);
  }

  private miss(text: string): void {
    this.streak = 0;
    this.say(text);
  }

  private say(text: string, points = 0): void {
    this.sim.events.push({ type: 'drill', side: 0, text, points });
  }
}
