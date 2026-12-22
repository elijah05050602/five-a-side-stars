import * as THREE from 'three';
import { BallModel } from './BallModel';
import { Input, PressLatch, type InputState } from './input';
import { CAMERA_HEIGHT_SCALE, getControls } from '../data/controls';
import { buildPitch, pitchExtras, stadiumParts } from './Pitch';
import type { BoardTeam } from './adBoards';
import { Crowd } from './Crowd';
import { Commentator } from './commentary';
import { Weather, resolveConditions, type Conditions, type WeatherChoice } from './Weather';
import { toonMaterial } from './toon';
import { PlayerModel, type AnimState } from './PlayerModel';
import { clearPlayerAtlasCache } from './playerAtlas';
import { clearFaceCache, type Expression } from './playerFace';
import { CROWD_SHOT_AT, DIVE_RECOVER, MatchSim, RUNOFF_END, RUNOFF_SIDE, type PlayerMatchStats, type MatchSnapshot, type SimConfig, type SimPlayer, type Side, type SimEvent, type TrickKind } from './sim';
import { renderHud, type CeremonyInfo, type HudRefs } from '../ui/hud';
import { Sfx } from './sfx';
import { Commentary } from './voice';
import { music } from './music';
import { getSettings } from '../data/storage';
import { TutorialCoach } from './tutorial';
import { DrillProps } from './drillProps';
import type { DrillId } from './drills';
import { batchStatic } from './batchStatic';
import { graphicsProfile, type GraphicsProfile } from './graphics';
import { EXPOSURE, TONE_MAPPING, disposeObject } from './renderer';
import { BallTrail, Puffs, SuperAura } from './effects';
import { SUPERS, superLook, type SuperKind } from './supers';
import { lastingSuper, puffsFor, startedSupers, type FxPlayer } from './fxView';
import { P1_RING, P2_RING, teamRingColours } from './ringColours';
import { GROUNDS, crowdFill, groundFor, type Ground, type GroundId, type Occasion } from './grounds';
import { goalCamShot } from './replayCamera';
import { Ceremony } from './ceremony';
import type { TrophyWin } from './trophy';

/** Whether the touch buttons are showing (the same test the CSS uses). */
const TOUCH_SCREEN = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

export type SimMode = NonNullable<SimConfig['mode']>;

export interface SceneOptions {
  /** Weather and time of day; 'random' picks for you. */
  weather?: WeatherChoice;
  /** A career match: the id of the player's Star, who wears a gold star over their head. */
  starId?: string;
  /** What kind of match it is, for where it is played and how full the stands are (default a friendly). */
  occasion?: Occasion;
  /**
   * Asked at the final whistle: does this match win a trophy? If it does, the winners lift it on the pitch
   * (see ceremony.ts) before the full-time card.
   */
  trophy?: (r: MatchResult) => Promise<TrophyWin | null>;
  /** Carry on a saved match: where it had got to, and the weather it was played in. */
  resume?: { sim: MatchSnapshot; conditions: Conditions };
  /** Called every few seconds of play and at the big moments, so a closed tab does not lose the match. */
  onSave?: (sim: MatchSnapshot, conditions: Conditions) => void;
}

/** Seconds of play between saves of a match in progress. */
const SAVE_EVERY = 5;

/**
 * Instant replays show this many frames (60 a second) of play before a goal and this many after it, so the ball
 * is seen hitting the net. The last REPLAY_SLOW frames before the goal, and the goal, play in slow motion; the
 * build-up before them at normal speed.
 */
const REPLAY_BEFORE = 210;
const REPLAY_AFTER = 45;
const REPLAY_SLOW = 90;

/** One recorded frame of the match, used for the instant replay. */
interface ReplayFrame {
  players: { x: number; z: number; facing: number; speed: number; kick: number; dive: number; diveDir: number; stun: number; recover: number; trick: TrickKind | null; trickT: number; trickDir: number; trickFrom: number; tackle: number; superKind: SuperKind | null }[];
  ball: { x: number; y: number; z: number; vx: number; vz: number; owned: boolean; superShot: boolean; superPass: boolean };
}

/** A live player, as the match effects see them. */
const liveFx = (p: SimPlayer): FxPlayer => ({ x: p.pos.x, z: p.pos.z, speed: Math.hypot(p.vel.x, p.vel.z), superKind: p.superKind, puff: puffsFor(p.tackleTimer, p.diveAnim) });
/** A player in a replay frame, as the match effects see them. */
const replayFx = (p: ReplayFrame['players'][number]): FxPlayer => ({ x: p.x, z: p.z, speed: p.speed, superKind: p.superKind, puff: puffsFor(p.tackle, p.dive) });

export interface MatchResult {
  mode: SimMode;
  score: [number, number];
  goals: MatchSim['goals'];
  home: SimConfig['home'];
  away: SimConfig['away'];
  stats: { touches: [number, number]; distance: [number, number] };
  /** What everyone who played did, by player id. */
  players: Record<string, PlayerMatchStats>;
  /** How much of the match each player was on the pitch for, 0 to 1, by player id. Missing means the starting five played it all. */
  played?: Record<string, number>;
  /** Penalty-by-penalty record in a shoot-out (true = scored). */
  shootout: [boolean[], boolean[]] | null;
  trainingPoints: number;
  /** Which training game it was (missing means shooting). */
  drill?: DrillId;
  twoPlayer: boolean;
}

/**
 * Owns the Three.js scene for one match: builds the pitch and players from the
 * sim, runs the fixed-step loop, follows the action with the camera and drives
 * the HUD. Call dispose() when leaving the match. The renderer is borrowed (one
 * for the app's lifetime, see renderer.ts), so it is set up afresh here and
 * left for the next match afterwards.
 */
export class MatchScene {
  readonly sim: MatchSim;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly models = new Map<SimPlayer, PlayerModel>();
  /**
   * The subs, standing by their team's bench on the near touchline, by player id. They are all built at kick-off
   * so a sub never stalls the match while a model loads; a player who goes off walks over and joins them.
   */
  private readonly benchModels = new Map<string, PlayerModel>();
  private readonly walkers: { m: PlayerModel; t: number }[] = [];
  /** Models dressed in the keeper's kit. */
  private readonly gloved = new WeakSet<PlayerModel>();
  private readonly ringColours: ReturnType<typeof teamRingColours>;
  private readonly starId: string | undefined;
  private readonly ball: BallModel;
  private readonly input: Input;
  private readonly input2: Input | null;
  private readonly hud: HudRefs;
  private readonly sfx = new Sfx();
  private readonly crowd: Crowd;
  private readonly commentator: Commentator;
  private readonly voice = new Commentary();
  readonly conditions: Conditions;
  /** Where the match is played. */
  readonly ground: Ground;
  private readonly weather: Weather;
  private readonly pitch: THREE.Group;
  private readonly sun: THREE.DirectionalLight;
  private readonly extras: ReturnType<typeof pitchExtras>;
  /** Rolling record of the last few seconds, oldest first. */
  private readonly history: ReplayFrame[] = [];
  private replay: { frames: ReplayFrame[]; t: number; wait: number; slowFrom: number; hold: number; slow: boolean; goalSign: 1 | -1 } | null = null;
  /** The screen was tapped during a replay, to skip it. */
  private skipTapped = false;
  /** The match camera's lens, put back after the replay's close-up. */
  private readonly baseFov = 42;
  /** Frames filmed since the latest goal, for the end of its replay. */
  private afterGoal = 0;
  /** The team-mate waving for a pass, chosen afresh every so often. */
  private caller: SimPlayer | null = null;
  private callTimer = 0;
  /** The fans have had their moment on camera for this goal (so the second roar plays once). */
  private celebrated = false;
  private raf = 0;
  private last = 0;
  private acc = 0;
  /** Taps read on frames that ran no sim step, kept for the next step that does. */
  private readonly latches = [new PressLatch(), new PressLatch()] as const;
  private readonly camTarget = new THREE.Vector3();
  private readonly camPos = new THREE.Vector3();
  private readonly camLook = new THREE.Vector3();
  private disposed = false;
  private readonly onResize = () => this.resize();
  private readonly resizeObserver: ResizeObserver | null;
  /** Upright screens can look up the pitch instead of across it; `dir` is the way "up" points along x. */
  private upfield = false;
  private upDir: 1 | -1 = 1;
  /** First-time tutorial coach and its glowing star, when this is the tutorial. */
  private readonly coach: TutorialCoach | null = null;
  private readonly marker = new THREE.Group();
  /** The cones and star of a training game. */
  /** The passing game's fixed view of the whole square of team-mates (see fitSquare). */
  private squareView: { target: THREE.Vector3; close: number } | null = null;
  private readonly drillProps: DrillProps | null = null;
  private readonly gfx: GraphicsProfile;
  /** The streak behind a rocket of a shot and the dust and grass puffs; none of it when motion is calm. */
  private readonly trail: BallTrail;
  private readonly puffs = new Puffs();
  private readonly calm = getSettings().reduceMotion;
  /** Players already puffed for the tackle or dive they are in. */
  private readonly puffed = new Set<number>();
  /**
   * Super skills. Play freezes while the cutscene runs, then goes into slow motion for a moment as the
   * super lets rip. If a cutscene ever fails, the rest of the match's supers just show their banner.
   */
  private readonly aura: SuperAura;
  private cut: { t: number; dur: number; p: SimPlayer; kind: SuperKind; from: THREE.Vector3; look: THREE.Vector3; angle: number } | null = null;
  private slowmo = 0;
  private cutsBroken = false;
  private readonly superMode = getSettings().supers;
  private trailColour: number | null = null;
  /** Current render resolution; Auto graphics nudges it down while frames are slow. */
  private pixelRatio: number;
  private prCeiling = Infinity;
  private lastAdaptUp = false;
  private frameMs = 16.7;
  private adaptTimer = -3;
  /** The trophy lift: asked once at the final whistle, waiting for any replay to finish, then running. */
  private readonly askTrophy: SceneOptions['trophy'];
  private trophyAsked = false;
  private trophyWin: TrophyWin | null = null;
  private ceremony: Ceremony | null = null;
  private ceremonyOver = false;
  private skipCeremony = false;
  private readonly onSave: SceneOptions['onSave'];
  private sinceSave = 0;
  private skyColours: { bg: THREE.Color; fog: THREE.Color } | null = null;

  constructor(renderer: THREE.WebGLRenderer, uiRoot: HTMLElement, config: SimConfig, private readonly onFinish: (r: MatchResult) => void, private readonly onQuit: () => void, options: SceneOptions = {}) {
    this.sim = new MatchSim(config);
    if (options.resume) this.sim.restore(options.resume.sim);
    this.onSave = options.onSave;
    this.conditions = options.resume?.conditions ?? resolveConditions(options.weather ?? 'random');
    this.commentator = new Commentator(this.conditions);
    if (options.resume) this.commentator.catchUp(this.sim);
    this.commentator.onSay = (key, score) => this.voice.say(key, score);
    this.voice.load();
    music.preloadJingles();
    this.sfx.setWeather(this.conditions.weather);
    const twoPlayer = config.humanSide2 != null;
    // Two players: the first gamepad joins player 1 and the second joins player 2.
    const controls = getControls();
    this.input = new Input(twoPlayer ? controls.keys.p1 : controls.keys.solo, twoPlayer ? 0 : 'any', controls.pad);
    this.input2 = twoPlayer ? new Input(controls.keys.p2, 1, controls.pad) : null;
    this.renderer = renderer;
    // The Graphics setting (Auto picks Low on phones) trades detail for a smooth frame rate.
    const gfx = graphicsProfile();
    this.gfx = gfx;
    this.pixelRatio = Math.min(window.devicePixelRatio, gfx.maxPixelRatio);
    // Everything the match relies on is set here, whatever the last match (or Auto graphics) left behind.
    renderer.setPixelRatio(this.pixelRatio);
    renderer.shadowMap.enabled = gfx.shadowMap;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = TONE_MAPPING;
    renderer.toneMappingExposure = EXPOSURE;
    renderer.setClearColor(0x000000, 1);
    renderer.info.reset();
    this.scene.background = new THREE.Color('#8fd3ff');
    this.scene.fog = new THREE.Fog('#8fd3ff', 70, 130);
    this.camera = new THREE.PerspectiveCamera(this.baseFov, 1, 0.1, 200);

    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    this.sun = sun;
    sun.position.set(-12, 30, 18);
    sun.castShadow = gfx.shadowMap;
    sun.shadow.mapSize.set(gfx.shadowSize, gfx.shadowSize);
    const sc = sun.shadow.camera;
    sc.left = -this.sim.length / 2 - 6; sc.right = this.sim.length / 2 + 6;
    sc.top = this.sim.width / 2 + 6; sc.bottom = -this.sim.width / 2 - 6;
    sc.near = 1; sc.far = 80;
    sun.shadow.bias = -0.0005;
    // A cool rim light from behind the camera's far side lifts faces and shirt numbers off the grass.
    const rim = new THREE.DirectionalLight(0xbfe3ff, 0.9);
    rim.position.set(14, 10, -18);
    const sky = new THREE.HemisphereLight(0xdff3ff, 0x3b7f4e, 1.25);
    this.scene.add(sun, rim, sky);

    const runoff = this.sim.mode === 'match';
    const occasion = options.occasion ?? 'friendly';
    // `?ground=seaside` (or any ground's id) picks the ground, for testing and screenshots.
    const asked = new URLSearchParams(location.search).get('ground');
    this.ground = asked && asked in GROUNDS ? GROUNDS[asked as GroundId] : groundFor({ occasion, homeId: this.sim.teams[0].id, weather: this.conditions.weather, time: this.conditions.time });
    const boardTeams = this.sim.teams.map((t) => ({ name: t.name, short: t.short, shirt: t.kit.shirt, shirt2: t.kit.shirt2 })) as [BoardTeam, BoardTeam];
    const pitch = buildPitch({
      sceneryShadows: gfx.sceneryShadows, pbr: gfx.pbrGround, length: this.sim.length, width: this.sim.width, goalWidth: this.sim.goalWidth, goalHeight: this.sim.goalHeight, goalDepth: this.sim.goalDepth,
      runoffSide: runoff ? RUNOFF_SIDE : 0, runoffEnd: runoff ? RUNOFF_END : 0, netDetail: gfx.netDetail, netCols: gfx.netCols, calmNets: this.calm,
      ground: this.ground, teams: boardTeams, lite: gfx.tier === 'low', extras: gfx.stadiumExtras, grassDetail: gfx.grassDetail, calm: this.calm,
    });
    this.scene.add(pitch);
    this.pitch = pitch;
    this.extras = pitchExtras(pitch);
    // The weather restyles the sun and the sky light; the rim light keeps its own colour and angle.
    this.weather = new Weather(this.scene, { length: this.sim.length, width: this.sim.width }, this.conditions, gfx, { sun, sky }, this.ground);
    const keep = [...this.extras.nets.map((n) => n.group), this.extras.scoreboard.group];
    if (gfx.batchScenery) batchStatic(pitch, keep);
    else for (const part of stadiumParts(pitch)) batchStatic(part, keep);
    this.extras.scoreboard.set(this.sim.teams[0].short, this.sim.teams[1].short, this.sim.score[0], this.sim.score[1]);

    this.crowd = new Crowd(this.sim, { lite: gfx.liteCrowd, fill: crowdFill(occasion), endStand: gfx.stadiumExtras ? { runoffEnd: runoff ? RUNOFF_END : 0 } : null, flagsForAll: occasion === 'final' });
    this.crowd.setConditions({ night: this.conditions.time === 'night', weather: this.conditions.weather });
    this.scene.add(this.crowd.group);
    // Dev builds only: lets a test script poke the crowd (window.__crowd.onEvent({ type: 'goal', side: 0 })).
    if (import.meta.env.DEV) (window as unknown as { __crowd: Crowd }).__crowd = this.crowd;

    this.starId = options.starId;
    this.askTrophy = options.trophy;
    this.ringColours = teamRingColours(this.sim.teams[0].kit, this.sim.teams[1].kit);
    for (const p of this.sim.players) this.models.set(p, this.makeModel(p.info, p.side, p.isKeeper));
    for (const side of [0, 1] as Side[]) for (const info of this.sim.bench[side]) this.benchModels.set(info.id, this.makeModel(info, side, info.position === 'GK'));
    this.ball = new BallModel(this.sim.ball.radius);
    this.scene.add(this.ball.group);
    this.trail = new BallTrail(this.sim.ball.radius);
    this.scene.add(this.trail.group, this.puffs.group);
    this.aura = new SuperAura(0.6 + 0.5 * this.sim.stats.scale);
    this.scene.add(this.aura.group);
    if (this.sim.mode === 'tutorial') {
      this.coach = new TutorialCoach(this.sim);
      const gold = new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.85, side: THREE.DoubleSide });
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.75, 1.0, 40), gold);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.02;
      const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.45), toonMaterial({ color: 0xffd23f }));
      star.position.y = 2.1;
      star.name = 'star';
      this.marker.add(ring, star);
      this.marker.visible = false;
      this.scene.add(this.marker);
    }

    if (this.sim.drill) {
      this.drillProps = new DrillProps(this.sim.drill, this.sim.stats.scale, this.calm);
      this.scene.add(this.drillProps.group);
    }

    this.hud = renderHud(uiRoot, this.sim, {
      onPause: () => this.sim.togglePause(),
      onResume: () => this.sim.togglePause(),
      onQuit: () => { this.dispose(); this.onQuit(); },
      onFinish: () => { const r = this.result(); this.dispose(); this.onFinish(r); },
      onCamera: () => this.updateView(),
      onOpenSubs: (side) => this.openSubs(side),
      onSubs: (side, lineup) => this.sim.requestSubs(side, lineup),
      onSkipReplay: () => { this.skipTapped = true; },
      onSkipCeremony: () => { this.skipCeremony = true; },
      onLiftAgain: () => this.liftAgain(),
    }, this.coach ?? undefined);
    // Name the ground in the commentary ticker as the players come out.
    if (options.resume) this.hud.say(`Welcome back! It is ${this.sim.score[0]}-${this.sim.score[1]}.`);
    else if (this.sim.mode !== 'tutorial' && !this.sim.drill) this.hud.say(`Today's match is at ${this.ground.name}!`);
    this.input.attachJoystick(this.hud.joystickZone, this.hud.joystickBase, this.hud.joystickKnob);
    this.input.attachButton(this.hud.btnShoot, 'shoot');
    this.input.attachButton(this.hud.btnPass, 'pass');
    this.input.attachButton(this.hud.btnSprint, 'sprint');
    this.input.attachButton(this.hud.btnSwitch, 'switch');
    this.input.attachButton(this.hud.btnTrick, 'trick');
    this.input.attachButton(this.hud.btnLob, 'lob');

    window.addEventListener('resize', this.onResize);
    window.addEventListener('orientationchange', this.onResize);
    window.visualViewport?.addEventListener('resize', this.onResize);
    // Phones report the new size late after a turn, so also watch the canvas itself.
    this.resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(this.onResize);
    this.resizeObserver?.observe(renderer.domElement);
    this.resize();
    this.camTarget.set(0, 0, 0);
    this.camPos.copy(this.cameraGoal(this.camTarget));
    this.camera.position.copy(this.camPos);
    this.camLook.set(0, 0.5, 0);
    this.last = performance.now();
    this.sfx.start(this.conditions.weather);
    this.raf = requestAnimationFrame(this.frame);
  }

  /**
   * Auto graphics: when frames keep running slow (under about 40 a second), draw at a lower
   * resolution; when they stay smooth for a while, step back up, but never above a level that
   * was already too slow.
   */
  private adapt(ms: number): void {
    // A frame that took no time (or claims to have ended before it began) says nothing about speed.
    if (!this.gfx.adaptive || ms <= 0 || ms > 250 || document.hidden) return;
    this.frameMs += (ms - this.frameMs) * 0.05;
    this.adaptTimer += ms / 1000;
    const slow = this.frameMs > 25, smooth = this.frameMs < 19;
    if (!slow && !smooth) { this.adaptTimer = Math.min(this.adaptTimer, 0); return; }
    if (slow && this.adaptTimer > 2 && this.pixelRatio > this.gfx.minPixelRatio + 0.01) {
      if (this.lastAdaptUp) this.prCeiling = this.pixelRatio - 0.01;
      this.setPixelRatio(Math.max(this.gfx.minPixelRatio, this.pixelRatio - 0.15), false);
    } else if (smooth && this.adaptTimer > 8) {
      const next = Math.min(window.devicePixelRatio, this.gfx.maxPixelRatio, this.pixelRatio + 0.1);
      if (next > this.pixelRatio + 0.01 && next <= this.prCeiling) this.setPixelRatio(next, true);
      else this.adaptTimer = 0;
    }
  }

  private setPixelRatio(pr: number, up: boolean): void {
    this.pixelRatio = pr;
    this.lastAdaptUp = up;
    this.adaptTimer = 0;
    this.frameMs = 16.7;
    this.renderer.setPixelRatio(pr);
    this.resize();
  }

  private makeModel(info: SimPlayer['info'], side: Side, keeper: boolean): PlayerModel {
    const team = this.sim.teams[side];
    const m = new PlayerModel(info, keeper ? team.keeperKit : team.kit, this.sim.stats.scale);
    m.setTeamColour(this.ringColours[side]);
    if (side === 0 && this.starId && info.id === this.starId) m.setStar(true);
    if (keeper) this.gloved.add(m);
    this.scene.add(m.group);
    return m;
  }

  /** Where a sub stands: in a row in front of their team's bench, just behind the boards. */
  private benchStand(side: Side, id: string): THREE.Vector3 {
    const row = this.sim.bench[side];
    const i = Math.max(0, row.findIndex((b) => b.id === id));
    const x = (side === 0 ? -1 : 1) * this.sim.length * 0.18 + (i - (row.length - 1) / 2) * 0.85;
    return new THREE.Vector3(x, 0, this.sim.width / 2 + 1.75);
  }

  /** A sub has come on: their model takes over on the pitch, and the player going off walks to the bench. */
  private onSub(ev: SimEvent): void {
    const p = this.sim.players.find((q) => q.id === ev.player?.id);
    if (!p || !ev.off) return;
    const old = this.models.get(p);
    let incoming = this.benchModels.get(p.id);
    this.benchModels.delete(p.id);
    // A sub going in goal needs the keeper's kit (and a keeper coming off, the outfield one).
    if (!incoming || this.gloved.has(incoming) !== p.isKeeper) {
      incoming?.dispose();
      incoming = this.makeModel(p.info, p.side, p.isKeeper);
      incoming.group.position.set(p.pos.x, 0, p.pos.z);
    }
    this.models.set(p, incoming);
    if (old) {
      old.setSelected(false);
      this.benchModels.set(ev.off.id, old);
      this.walkers.push({ m: old, t: 0 });
    }
  }

  /** The subs stand by the bench watching the ball, and anyone just subbed off walks over to join them. */
  private updateBench(dt: number): void {
    const b = this.sim.ball;
    const scale = this.sim.stats.scale;
    for (const side of [0, 1] as Side[]) {
      for (const info of this.sim.bench[side]) {
        const m = this.benchModels.get(info.id);
        if (!m) continue;
        const spot = this.benchStand(side, info.id);
        const w = this.walkers.find((x) => x.m === m);
        let speed = 0;
        if (w) {
          w.t += dt;
          const to = new THREE.Vector3().subVectors(spot, m.group.position);
          const d = to.length();
          const step = Math.min(d, 3.2 * scale * dt + 0.02);
          if (d > 0.05) {
            m.group.position.addScaledVector(to, step / d);
            m.setFacing(Math.atan2(to.z, to.x));
            speed = step / Math.max(dt, 1e-3);
          }
          if (d <= 0.05 || w.t > 12) { m.group.position.copy(spot); this.walkers.splice(this.walkers.indexOf(w), 1); }
        } else {
          m.group.position.copy(spot);
          m.setFacing(Math.atan2(b.pos.z - spot.z, b.pos.x - spot.x));
        }
        m.animate(this.cut ? dt * 0.02 : dt, { speed, kick: 0, dive: 0, diveDir: 1, stun: 0, recover: 0, tackle: 0, scale, wobble: 0, mood: 'neutral', gazeX: 0, gazeY: 0, cheer: false });
      }
    }
  }

  /** Pause and bring up a side's subs card (Done or Cancel on the card carries on). */
  private openSubs(side: Side): void {
    if (!this.sim.canSub(side) || this.sim.phase === 'fulltime') return;
    this.hud.openSubs(side);
    if (this.sim.phase !== 'paused') this.sim.togglePause();
  }

  /** Save the match now (the tab is being hidden or closed). Nothing to save before the first kick. */
  saveNow(): void {
    if (this.disposed || !this.onSave) return;
    this.sinceSave = 0;
    const so = this.sim.shootout;
    if (so ? !so.results[0].length && !so.results[1].length : this.sim.clock === 0) return;
    this.onSave(this.sim.snapshot(), this.conditions);
  }

  /** Save every few seconds of play, and straight away when something happens that nobody would want to lose. */
  private autosave(dt: number): void {
    if (!this.onSave) return;
    if (this.sim.phase !== 'paused' && this.sim.phase !== 'fulltime') this.sinceSave += dt;
    const big = this.sim.events.some((e) => e.type === 'goal' || e.type === 'miss' || e.type === 'halftime' || e.type === 'fulltime');
    if (big || this.sinceSave >= SAVE_EVERY) this.saveNow();
  }

  /** Snapshot the sim for the replay buffer (about five seconds kept). */
  private record(): void {
    const b = this.sim.ball;
    this.history.push({
      players: this.sim.players.map((p) => ({ x: p.pos.x, z: p.pos.z, facing: p.facing, speed: Math.hypot(p.vel.x, p.vel.z), kick: p.kickAnim, dive: p.diveAnim, diveDir: p.diveDir, stun: p.stunAnim, recover: Math.min(1, p.recover / DIVE_RECOVER), trick: p.trickKind, trickT: p.trickAnim, trickDir: p.trickDir, trickFrom: p.trickFrom, tackle: p.tackleTimer, superKind: p.superKind })),
      ball: { x: b.pos.x, y: b.y, z: b.pos.z, vx: b.vel.x, vz: b.vel.z, owned: !!b.owner, superShot: b.superShot, superPass: b.superPass },
    });
    if (this.history.length > 300) this.history.shift();
  }

  /**
   * Play the build-up back at normal speed from a low TV angle, then cut to behind the net for the shot
   * and the ball hitting the net in slow motion. The buttons are hidden and the picture gets cinema bars.
   * Returns true while the replay has the screen; it sets the camera itself.
   */
  private runReplay(dt: number, scale: number): boolean {
    const r = this.replay;
    if (!r) return false;
    if (r.wait > 0) { r.wait -= dt; return false; }
    try {
      if (!r.frames.length) {
        // Cut the clip now, once the moments after the goal are filmed too.
        r.frames = this.history.slice(-(REPLAY_BEFORE + this.afterGoal));
        r.slowFrom = Math.max(0, r.frames.length - this.afterGoal - REPLAY_SLOW);
        r.goalSign = r.frames[r.frames.length - 1].ball.x >= 0 ? 1 : -1;
      }
      const first = r.t === 0;
      if (first) {
        // The live glow and dust belong to where the players are now, not to the replay.
        this.clearEffects();
        const g = this.sim.goals[this.sim.goals.length - 1];
        this.hud.setReplay(true, {
          name: g ? g.scorer.name : '', team: g ? this.sim.teams[g.side].short : '', minute: g ? g.minute : 0, ownGoal: !!g?.ownGoal,
          lite: this.gfx.tier === 'low',
        });
      }
      // Paused from the keyboard: the replay waits too.
      if (this.sim.phase === 'paused') dt = 0;
      const speed = Math.floor(r.t * 60) < r.slowFrom ? 1 : 0.55;
      const shown = Math.min(r.frames.length - 1, Math.floor(r.t * 60));
      r.t += dt * speed;
      const idx = Math.min(r.frames.length - 1, Math.floor(r.t * 60));
      const f = r.frames[idx];
      this.sim.players.forEach((p, i) => {
        const m = this.models.get(p)!, fp = f.players[i];
        m.group.position.set(fp.x, 0, fp.z);
        m.setFacing(fp.facing);
        m.animate(dt * speed, { speed: fp.speed, kick: fp.kick, dive: fp.dive, diveDir: fp.diveDir, stun: fp.stun, recover: fp.recover, trick: fp.trick, trickT: fp.trickT, trickDir: fp.trickDir, trickFrom: fp.trickFrom, tackle: fp.tackle, scale, wobble: 0, mood: 'focus', gazeX: 0, gazeY: 0, cheer: false });
        m.setSelected(false, 0xffffff);
      });
      this.ball.update(f.ball.x, f.ball.y, f.ball.z, this.sim.ball.radius, f.ball.vx, f.ball.vz, dt * speed);
      // The super's glow, dust and streak play back with the players and the ball, and a super that
      // starts during the clip bursts into light again where it started.
      const fx = f.players.map(replayFx);
      if (!first && !this.calm) {
        for (const i of startedSupers(r.frames[shown].players.map(replayFx), fx)) {
          const k = fx[i].superKind;
          if (k) this.aura.burst(fx[i].x, fx[i].z, superLook(k, this.sim.players[i]?.info).hex);
        }
      }
      this.effects(dt * speed, fx, f.ball.owned, Math.hypot(f.ball.vx, f.ball.vz), f.ball.superShot, f.ball.superPass);
      const slow = idx >= r.slowFrom;
      const cutNow = slow && !r.slow;
      if (cutNow) { r.slow = true; this.hud.replayCut(); }
      if (slow) {
        // Behind the net, pushing in slowly as the ball comes in.
        const push = (idx - r.slowFrom) / Math.max(1, r.frames.length - 1 - r.slowFrom);
        const shot = goalCamShot({ length: this.sim.length, goalHeight: this.sim.goalHeight, goalDepth: this.sim.goalDepth, runoffEnd: RUNOFF_END }, r.goalSign, f.ball, this.camera.aspect, push);
        this.camera.position.set(shot.pos.x, shot.pos.y, shot.pos.z);
        this.camLook.lerp(new THREE.Vector3(shot.look.x, shot.look.y, shot.look.z), cutNow ? 1 : 1 - Math.pow(0.002, dt));
        this.camera.lookAt(this.camLook);
        if (Math.abs(this.camera.fov - shot.fov) > 0.01) { this.camera.fov = shot.fov; this.camera.updateProjectionMatrix(); }
      } else {
        // The build-up: lower and closer than the match camera, like a TV gantry.
        this.camTarget.lerp(new THREE.Vector3(THREE.MathUtils.clamp(f.ball.x, -this.sim.length * 0.4, this.sim.length * 0.4), 0, THREE.MathUtils.clamp(f.ball.z, -this.sim.width * 0.25, this.sim.width * 0.25)), first ? 1 : 1 - Math.pow(0.02, dt));
        const goal = this.cameraGoal(this.camTarget, 0.72);
        if (!this.upfield) { goal.y *= 0.8; goal.z = this.camTarget.z + goal.y * 1.15; }
        this.camPos.lerp(goal, first ? 1 : 1 - Math.pow(0.02, dt));
        this.camLook.set(this.camTarget.x, 0.5, this.camTarget.z);
        this.camera.position.copy(this.camPos);
        this.camera.lookAt(this.camLook);
      }
      // Hold the last picture a moment before cutting to the celebration.
      if (idx >= r.frames.length - 1 && (r.hold += dt) > 0.4) this.endReplay();
    } catch (e) {
      console.warn('Goal replay stopped after an error', e);
      this.endReplay();
      return false;
    }
    return true;
  }

  /** Finish or skip the replay: the buttons come back and the camera cuts back to the match. */
  private endReplay(): void {
    const was = this.replay && this.replay.t > 0;
    this.replay = null;
    try { this.hud.setReplay(false); } catch { /* the HUD is already gone */ }
    if (was) this.clearEffects();
    if (this.camera.fov !== this.baseFov) { this.camera.fov = this.baseFov; this.camera.updateProjectionMatrix(); }
    if (was) {
      this.camPos.copy(this.cameraGoal(this.camTarget));
      this.camLook.set(this.camTarget.x, 0.5, this.camTarget.z);
    }
  }

  private resize(): void {
    const canvas = this.renderer.domElement;
    const w = canvas.clientWidth || window.innerWidth, h = canvas.clientHeight || window.innerHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.updateView();
  }

  /** Pick side-on or up-the-pitch for the current screen shape and camera choice. Call after a resize or a camera change. */
  updateView(): void {
    const wasUp = this.upfield, wasDir = this.upDir;
    const so = this.sim.shootout;
    // Look the way the player attacks: behind the penalty taker in a shoot-out, from your own goal otherwise.
    const side = so ? so.taking : (this.sim.config.humanSide ?? 0);
    this.upDir = side === 0 ? 1 : -1;
    this.upfield = this.camera.aspect < 0.9 && getControls().camera.portrait === 'upfield';
    this.fitSquare();
    if (wasUp !== this.upfield || wasDir !== this.upDir) {
      // Cut rather than swoop across the pitch.
      this.camPos.copy(this.cameraGoal(this.camTarget));
      this.camLook.set(this.camTarget.x, 0.5, this.camTarget.z);
    }
  }

  /**
   * The passing game: a camera spot that shows all four team-mates (and the star over them) at once, clear of the
   * edges, the scoreboard and the touch buttons. Tries the usual view first, then further back and shifted.
   */
  private fitSquare(): void {
    this.squareView = null;
    if (this.sim.drill?.id !== 'passing') return;
    const canvas = this.renderer.domElement.getBoundingClientRect();
    if (!canvas.width || !canvas.height) return;
    const boxes = [...document.querySelectorAll('.hud .joystick, .hud .abtn, .hud .scoreboard, .hud .hud-pause')]
      .map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
    const scale = this.sim.stats.scale;
    const cam = this.camera.clone();
    const at = new THREE.Vector3(), spot = new THREE.Vector3();
    const hidden = (x: number, y: number, z: number): boolean => {
      at.set(x, y, z).project(cam);
      const px = canvas.left + (at.x * 0.5 + 0.5) * canvas.width, py = canvas.top + (0.5 - at.y * 0.5) * canvas.height;
      const gap = 14;
      return px < canvas.left + gap || px > canvas.right - gap || py < canvas.top + gap || py > canvas.bottom - gap
        || boxes.some((r) => px > r.left - gap && px < r.right + gap && py > r.top - gap && py < r.bottom + gap);
    };
    let best = Infinity;
    for (let close = 1; close < 2.05; close += 0.1) {
      for (let i = -4; i <= 4; i++) {
        for (let j = -4; j <= 4; j++) {
          spot.set((i / 4) * this.sim.length * 0.3, 0, (j / 4) * this.sim.width * 0.3);
          cam.position.copy(this.cameraGoal(spot, close));
          cam.lookAt(spot.x, 0.5, spot.z);
          cam.updateMatrixWorld();
          let bad = 0;
          for (const p of this.sim.teamOf(0)) for (const y of [0, 0.9 * scale, 1.75 * scale + 1.2]) if (hidden(p.home.x, y, p.home.z)) bad++;
          const cost = bad * 10 + (close - 1) * 4 + (Math.abs(i) + Math.abs(j)) * 0.15;
          if (cost < best) { best = cost; this.squareView = { target: spot.clone(), close }; }
        }
      }
    }
  }

  /** The stick and keys work in screen directions; turn them into pitch directions for the current view. */
  private toPitch(i: InputState): InputState {
    if (!this.upfield) return i;
    const d = this.upDir;
    return { ...i, moveX: -d * i.moveZ, moveZ: d * i.moveX };
  }

  private result(): MatchResult {
    const touches: [number, number] = [0, 0];
    const distance: [number, number] = [0, 0];
    for (const p of this.sim.players) distance[p.side] += p.distanceRun;
    return {
      mode: this.sim.mode,
      score: [...this.sim.score] as [number, number],
      goals: this.sim.goals,
      home: this.sim.config.home,
      away: this.sim.config.away,
      stats: { touches, distance },
      players: this.sim.playerStats(),
      played: this.sim.mode === 'match' ? this.sim.playedShare() : undefined,
      shootout: this.sim.shootout ? [[...this.sim.shootout.results[0]], [...this.sim.shootout.results[1]]] : null,
      trainingPoints: this.sim.trainingPoints,
      ...(this.sim.drill ? { drill: this.sim.drill.id } : {}),
      twoPlayer: this.sim.config.humanSide2 != null,
    };
  }

  /**
   * Camera sits above and "south" of the focus point, looking down at a tilt. On an upright
   * screen it can instead sit behind the player's own goal, so the pitch runs up the screen.
   * `close` below 1 brings it in (to watch a goal celebration up close).
   */
  /** Now and then the most open team-mate up the pitch from the ball puts an arm up for it. */
  private updateCaller(dt: number): void {
    const sim = this.sim, o = sim.ball.owner;
    this.callTimer -= dt;
    if (sim.phase !== 'play' || !o) { this.caller = null; return; }
    if (this.caller && this.caller.side !== o.side) this.caller = null;
    if (this.callTimer > 0) return;
    this.callTimer = 0.9 + Math.random() * 0.6;
    this.caller = null;
    if (Math.random() < 0.35) return;
    const fwd = sim.goalX(o.side) > 0 ? 1 : -1;
    const clear = 2.2 * sim.stats.scale + 0.5;
    let best = 1.5;
    for (const p of sim.players) {
      if (p.side !== o.side || p === o || p.isKeeper) continue;
      const ahead = (p.pos.x - o.pos.x) * fwd;
      if (ahead <= best) continue;
      const marked = sim.players.some((q) => q.side !== p.side && Math.hypot(q.pos.x - p.pos.x, q.pos.z - p.pos.z) < clear);
      if (!marked) { best = ahead; this.caller = p; }
    }
  }

  private cameraGoal(target: THREE.Vector3, close = 1): THREE.Vector3 {
    const aspect = this.camera.aspect;
    const zoom = CAMERA_HEIGHT_SCALE[getControls().camera.height] * close;
    if (this.upfield) {
      // Fit most of the pitch's width across the narrow screen; the camera slides sideways for the rest.
      const height = ((this.sim.width * 0.5) / Math.max(0.42, aspect) + 2) * zoom;
      return new THREE.Vector3(target.x - this.upDir * height * 0.9, height, target.z);
    }
    // A little more tilt than straight down, so faces, kits and the stand show. A phone on its
    // side is short, so it sits a bit higher to keep both touchlines in view.
    const short = this.renderer.domElement.clientHeight < 520;
    const height = ((this.sim.width * 0.84) / Math.min(short ? 1.6 : 1.9, Math.max(1.0, aspect)) + 4.2) * zoom;
    return new THREE.Vector3(target.x, height, target.z + height * 0.9);
  }

  /** The LED boards join in: GOAL! in the scorer's colours until the restart, a super skill's name, PENALTY! */
  private boardsFor(ev: SimEvent): void {
    try {
      const boards = this.extras.boards;
      if (ev.type === 'goal' && (ev.side === 0 || ev.side === 1)) {
        boards.show('GOAL!', this.sim.teams[ev.side].kit.shirt, this.sim.shootout ? 3 : Infinity);
        this.extras.life.goal();
      } else if (ev.type === 'kickoff' || ev.type === 'fulltime') boards.clear();
      else if (ev.type === 'super' && ev.superKind && !boards.showing) { const look = superLook(ev.superKind, ev.player); boards.show(look.name.toUpperCase(), look.css, 3); }
      else if (ev.type === 'foul' && ev.kind === 'penalty' && !boards.showing) boards.show('PENALTY!', '#e63946', 3);
    } catch (e) {
      // The boards are only decoration: never let them stop the match.
      console.warn('ad boards', e);
    }
  }

  private frame = (now: number): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    // The first frame can be stamped up to a second or so before the loop started (the browser dates it
    // to a frame that fell due while the match was being built). Time must never run backwards: a
    // negative step flings the camera far off the pitch.
    const ms = Math.max(0, now - this.last);
    const dt = Math.min(0.1, ms / 1000);
    this.adapt(ms);
    this.last = now;
    if (this.sim.shootout && this.upfield && (this.sim.shootout.taking === 0 ? 1 : -1) !== this.upDir) this.updateView();
    const input = this.latches[0].take(this.toPitch(this.input.poll()));
    const raw2 = this.input2?.poll();
    const input2 = raw2 && this.latches[1].take(this.toPitch(raw2));
    if (input.pause || input2?.pause) this.sim.togglePause();
    else if (input.subs && this.sim.config.humanSide != null) this.openSubs(this.sim.config.humanSide);
    else if (input2?.subs && this.sim.config.humanSide2 != null) this.openSubs(this.sim.config.humanSide2);
    // Fixed 60 Hz simulation steps for stable physics. The sim waits while a replay plays.
    const replaying = !!this.replay && this.replay.wait <= 0;
    // A tap on the screen or any button during a replay skips it (taps during a replay are dropped below, so it kicks nothing).
    const tapped = (i: InputState | undefined | null) => !!i && (i.shoot || i.pass || i.lob || i.trick || i.switchPlayer);
    if (replaying && (this.skipTapped || tapped(input) || tapped(input2))) this.endReplay();
    this.skipTapped = false;
    const cutting = !!this.cut;
    if (this.cut) this.tickCut(dt, input.shoot || input.pass || input.lob || input.trick || !!input2?.shoot || !!input2?.pass || !!input2?.lob || !!input2?.trick);
    // Slow motion just after a super's cutscene: the sim runs at under half speed for a moment.
    this.acc += this.slowmo > 0 ? dt * 0.4 : dt;
    this.slowmo = Math.max(0, this.slowmo - dt);
    const step = 1 / 60;
    let steps = 0;
    while (!replaying && !cutting && this.acc >= step && steps < 8) {
      const once = { shoot: false, pass: false, lob: false, switchPlayer: false, pause: false, trick: false, subs: false };
      this.sim.step(step, steps === 0 ? input : { ...input, ...once }, input2 ? (steps === 0 ? input2 : { ...input2, ...once }) : undefined);
      const live = this.sim.phase === 'play' || this.sim.phase === 'setpiece' || this.sim.phase === 'kickoff';
      // Keep filming for a moment after a goal, so its replay shows the ball hit the net.
      if (live || (this.replay && !this.replay.frames.length && this.afterGoal < REPLAY_AFTER)) { this.record(); if (!live) this.afterGoal++; }
      this.acc -= step;
      steps++;
      // A super has been called: show its cutscene before it plays out (the sim waits for it).
      if (this.sim.superPending && !this.cut) {
        this.startCut();
        if (this.cut) { this.acc = 0; break; }
      }
    }
    if (replaying || cutting) this.acc = 0;
    // The first step has used the taps (a paused sim steps too, and drops them). Taps during a replay
    // are dropped as well, so they do not take the kick-off the moment it ends.
    if (steps > 0 || replaying || cutting) { this.latches[0].clear(); this.latches[1].clear(); }
    this.autosave(dt);
    for (const ev of this.sim.events) {
      this.sfx.play(ev);
      if (ev.type === 'fulltime') { music.jingle(this.fullTimeJingle()); this.checkTrophy(); }
      if (ev.type === 'sub') this.onSub(ev);
      this.crowd.onEvent(ev);
      if (!this.calm) this.puffFor(ev);
      this.boardsFor(ev);
      // Each shoot-out kick starts a fresh replay clip, so the winning kick's replay never shows the kick before it.
      if (ev.type === 'whistle' && this.sim.shootout) this.history.length = 0;
      if (ev.type === 'goal') {
        this.extras.scoreboard.set(this.sim.teams[0].short, this.sim.teams[1].short, this.sim.score[0], this.sim.score[1]);
        // In a shoot-out only the winning kick gets a replay (the sim only celebrates that one).
        const replayIt = this.sim.mode !== 'training' && (!this.sim.shootout || this.sim.celebrator !== null);
        if (replayIt && !getSettings().reduceMotion && this.history.length > 30) { this.replay = { frames: [], t: 0, wait: 1.1, slowFrom: 0, hold: 0, slow: false, goalSign: 1 }; this.afterGoal = 0; }
      }
    }
    if (this.coach) {
      this.coach.update(dt, this.sim.events);
      const m = this.coach.marker;
      this.marker.visible = m !== null;
      if (m) {
        this.marker.position.set(m.x, 0, m.z);
        const star = this.marker.getObjectByName('star')!;
        star.rotation.y = now / 400;
        star.position.y = 2.1 + Math.sin(now / 250) * 0.15;
      }
    }
    this.drillProps?.face(this.upfield);
    this.drillProps?.update(dt, now);
    const lines = this.commentator.onEvents(this.sim, this.sim.events);
    this.hud.update(this.sim, this.sim.events, lines);
    this.sim.events.length = 0;
    const quip = this.commentator.onFrame(this.sim, replaying ? 0 : dt);
    if (quip) this.hud.say(quip);
    this.sfx.update(dt, this.sim);
    this.weather.update(dt);
    this.extras.boards.update(dt);
    this.extras.life.update(dt);
    this.crowd.update(dt);
    // The nets follow the ball in live play only; a replay leaves them to settle.
    const b = this.sim.ball;
    for (const n of this.extras.nets) n.update(dt, { x: b.pos.x, y: b.y, z: b.pos.z, r: b.radius, inGoal: b.inGoal });

    // Sync models
    const scale = this.sim.stats.scale;
    // A trophy won: once any goal replay has finished, the winners lift it.
    if (this.trophyWin && !this.ceremony && !this.replay) this.startCeremony(this.trophyWin);
    if (this.ceremony) {
      if (this.skipCeremony || tapped(input) || tapped(input2)) this.ceremony.skip();
      this.skipCeremony = false;
      this.runCeremony(dt);
      this.renderer.render(this.scene, this.camera);
      return;
    }
    if (this.runReplay(dt, scale)) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    this.effects(dt, this.sim.players.map(liveFx), !!b.owner, Math.hypot(b.vel.x, b.vel.z), b.superShot, b.superPass);
    const wobble = getSettings().reduceMotion ? 0 : Math.max(0, 0.75 - this.sim.stats.control) * 2;
    const lastGoal = this.sim.goals[this.sim.goals.length - 1];
    // In a shoot-out only the winners celebrate (a goal that does not decide it is not celebrated).
    const celebrating = this.sim.phase !== 'goal' ? -1 : this.sim.shootout ? this.sim.celebrator?.side ?? -1 : lastGoal ? lastGoal.side : -1;
    const sprintSpeed = this.sim.stats.speed * 1.05;
    /** How fast the players' legs move: as slow as the sim while a super plays out in slow motion. */
    const animDt = this.slowmo > 0 ? dt * 0.4 : dt;
    this.updateCaller(dt);
    const sp = this.sim.setPiece;
    for (const p of this.sim.players) {
      const m = this.models.get(p)!;
      m.group.position.set(p.pos.x, 0, p.pos.z);
      m.setFacing(p.facing);
      const speed = Math.hypot(p.vel.x, p.vel.z);
      // The face follows the moment: joy or gloom after a goal, a wince when knocked, focus on the ball.
      let mood: Expression = 'neutral';
      if (celebrating >= 0) mood = celebrating === p.side ? 'happy' : 'sad';
      else if (p.stunAnim > 0 || p.diveAnim > 0) mood = 'ouch';
      else if (b.owner === p || speed > sprintSpeed) mood = 'focus';
      // Eyes look at the ball: quantised so the face texture rarely needs repainting.
      const ang = Math.atan2(b.pos.z - p.pos.z, b.pos.x - p.pos.x) - p.facing;
      const ahead = Math.cos(ang) > -0.2;
      const gazeX = ahead ? Math.round(Math.sin(ang) * 2) / 2 : 0;
      const gazeY = ahead && Math.hypot(b.pos.x - p.pos.x, b.pos.z - p.pos.z) < 2.5 * scale ? 0.5 : 0;
      const st: AnimState = { speed, kick: p.kickAnim, dive: p.diveAnim, diveDir: p.diveDir, stun: p.stunAnim, tackle: p.tackleTimer, scale, wobble, mood, gazeX, gazeY, cheer: celebrating === p.side, trick: p.trickKind, trickT: p.trickAnim, trickDir: p.trickDir, trickFrom: p.trickFrom,
        dribble: b.owner === p && !p.isKeeper && this.sim.phase === 'play', recover: Math.min(1, p.recover / DIVE_RECOVER), strafe: -p.vel.x * Math.sin(p.facing) + p.vel.z * Math.cos(p.facing),
        celebrate: celebrating >= 0 ? p.celebrate : null, celebrateT: this.sim.phaseTimer, move: p.move, moveAnim: p.moveAnim, hold: b.owner === p && p.handling,
        kickKind: p.kickKind, charge: p.charge, ready: this.sim.phase === 'kickoff' && b.owner !== p, call: p === (this.sim.drill?.target ?? this.caller),
        throwIn: this.sim.phase === 'setpiece' && sp?.kind === 'throwin' && sp.taker === p && b.owner === p };
      if (this.cut && p === this.cut.p) {
        // The hero strikes a pose while everyone else is frozen mid-stride.
        st.mood = 'happy';
        if (this.cut.kind === 'rocket') { st.charge = 1; st.kickKind = 'shot'; } else st.cheer = true;
      }
      // Everyone runs in slow motion with the sim after a super; in the cutscene the hero moves slowly and the rest are frozen.
      m.animate(this.cut ? (p === this.cut.p ? dt * 0.25 : dt * 0.02) : animDt, st);
      const isP1 = p === this.sim.controlled;
      const isP2 = p === this.sim.controlled2;
      m.setSelected(isP1 || isP2 || (this.sim.ball.owner === p && this.sim.config.humanSide === null), isP1 ? P1_RING : isP2 ? P2_RING : 0xffffff);
    }
    this.updateBench(dt);
    this.ball.update(b.pos.x, b.y, b.pos.z, b.radius, b.vel.x, b.vel.z, this.cut ? 0 : animDt);

    // Camera follows a blend of the ball and the controlled player, clamped to the pitch.
    // (In a shoot-out with two on one team only one of them is up at a time, and it may be player 2.)
    const c1 = this.sim.controlled ?? this.sim.controlled2, c2 = this.sim.controlled ? this.sim.controlled2 : null;
    // The celebration: watch the scorer and the team-mates piling on.
    const hero = this.sim.phase === 'goal' && this.sim.phaseTimer > 0.5 ? this.sim.celebrator : null;
    const focus = hero ? new THREE.Vector3(hero.pos.x, 0, hero.pos.z) : c1 && this.sim.phase !== 'goal'
      ? (c2
        ? new THREE.Vector3(b.pos.x * 0.6 + c1.pos.x * 0.2 + c2.pos.x * 0.2, 0, b.pos.z * 0.6 + c1.pos.z * 0.2 + c2.pos.z * 0.2)
        : new THREE.Vector3(b.pos.x * 0.65 + c1.pos.x * 0.35, 0, b.pos.z * 0.65 + c1.pos.z * 0.35))
      : new THREE.Vector3(b.pos.x, 0, b.pos.z);
    // Keep the next gate on screen too. (The passing game has a view of its own, below.)
    const drill = this.sim.drill;
    if (drill?.id === 'dribble' && drill.marker) focus.lerp(new THREE.Vector3(drill.marker.x, 0, drill.marker.z), 0.35);
    // Set pieces happen out by the lines, so let the camera follow further out for them.
    const wide = this.sim.phase === 'setpiece' ? 1.25 : 1;
    if (!hero) {
      focus.x = THREE.MathUtils.clamp(focus.x, -this.sim.length * 0.32 * wide, this.sim.length * 0.32 * wide);
      focus.z = THREE.MathUtils.clamp(focus.z, -this.sim.width * 0.2 * wide * wide, this.sim.width * 0.2 * wide * wide);
      // On a phone on its side the buttons sit over one bottom corner. Attacking that way, nudge the
      // view towards the goal and the near touchline so the goal comes out from behind them.
      if (c1 && !this.upfield && this.camera.aspect > 1.3 && TOUCH_SCREEN) {
        const buttonsSide = getControls().touch.leftHanded ? -1 : 1;
        const into = THREE.MathUtils.clamp((b.pos.x * buttonsSide) / (this.sim.length * 0.5), 0, 1);
        if (this.sim.goalX(c1.side) * buttonsSide > 0 && into > 0) {
          focus.x += buttonsSide * this.sim.length * 0.08 * into;
          focus.z += this.sim.width * 0.12 * into;
        }
      }
    }
    if (this.squareView) focus.copy(this.squareView.target);
    this.camTarget.lerp(focus, 1 - Math.pow(0.02, dt));
    // After a goal in a match the camera follows the scorer's celebration (after the replay, which
    // plays from 1.1s), then swings round to the scoring team's fans going wild, then back for kick-off.
    // Winning a shoot-out gets the same, for the winners.
    const cheerSide = this.sim.shootout ? this.sim.celebrator?.side : this.sim.mode === 'match' ? this.sim.goals[this.sim.goals.length - 1]?.side : undefined;
    const crowdShot = cheerSide !== undefined && this.sim.phase === 'goal' && this.sim.phaseTimer > CROWD_SHOT_AT
      ? this.crowd.celebrationShot(cheerSide, this.camera.aspect < 0.9) : null;
    if (crowdShot && cheerSide !== undefined) {
      this.crowd.celebrate(cheerSide);
      if (!this.celebrated) { this.celebrated = true; this.sfx.play('celebrate'); }
    } else if (this.sim.phase !== 'goal') this.celebrated = false;
    const k = 1 - Math.pow(crowdShot ? 0.01 : 0.02, dt);
    this.camPos.lerp(crowdShot ? crowdShot.pos : this.cameraGoal(this.camTarget, hero ? 0.55 : this.squareView?.close ?? 1), k);
    this.camLook.lerp(crowdShot ? crowdShot.look : new THREE.Vector3(this.camTarget.x, 0.5, this.camTarget.z), k);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    if (this.cut) this.cutCamera();

    this.renderer.render(this.scene, this.camera);
  };

  /** A super has been called: start its cutscene, or with "No cutscenes" just its banner. */
  private startCut(): void {
    const s = this.sim.superPending;
    if (!s) return;
    try {
      const yours = this.sim.isHuman(s.side);
      const quick = this.superMode === 'quick' || this.cutsBroken;
      this.hud.superStart(s.kind, s.p.info, yours, this.sim.teams[s.side].short, quick);
      if (!this.calm) this.aura.burst(s.p.pos.x, s.p.pos.z, superLook(s.kind, s.p.info).hex);
      if (quick) return;
      const from = this.camera.position.clone();
      this.cut = {
        t: 0, dur: this.calm ? 1.2 : yours ? 2.2 : 1.6, p: s.p, kind: s.kind, from, look: this.camLook.clone(),
        angle: Math.atan2(from.z - s.p.pos.z, from.x - s.p.pos.x),
      };
    } catch (e) { this.cutFailed(e); }
  }

  /** Time the cutscene (it waits while the game is paused); a tap skips the rest of it. */
  private tickCut(dt: number, tapped: boolean): void {
    const c = this.cut!;
    if (this.sim.phase === 'paused') return;
    c.t += dt;
    // A hard stop as well, so nothing can ever leave play frozen.
    if (c.t >= c.dur || c.t > 4 || (tapped && c.t > 0.5)) this.endCut();
  }

  private endCut(): void {
    const c = this.cut;
    this.cut = null;
    try { this.hud.superEnd(); } catch { /* the overlay is only decoration */ }
    // The normal camera eases back from wherever the cutscene left it.
    this.camPos.copy(this.camera.position);
    if (c) this.camLook.set(c.p.pos.x, 0.8, c.p.pos.z);
    if (c && !this.calm) { this.slowmo = 0.9; this.sfx.play('superGo'); }
  }

  private cutFailed(e: unknown): void {
    console.warn('Super skill cutscenes switched off for this match after an error', e);
    this.cutsBroken = true;
    this.cut = null;
    try { this.hud.superEnd(); } catch { /* nothing more to undo */ }
  }

  /** The camera swoops down to the hero and circles them, with a shake as the super fires up. */
  private cutCamera(): void {
    const c = this.cut!;
    try {
      const k = 0.7 + 0.5 * this.sim.stats.scale;
      const head = new THREE.Vector3(c.p.pos.x, 0.85 * k, c.p.pos.z);
      if (!this.calm) {
        const u = Math.min(1, c.t / c.dur);
        const a = c.angle + c.t * 0.45;
        const r = (5.2 - 2.3 * u) * k, h = (2.3 - 0.9 * u) * k;
        const orbit = new THREE.Vector3(c.p.pos.x + Math.cos(a) * r, h, c.p.pos.z + Math.sin(a) * r);
        const swoop = 1 - Math.pow(1 - Math.min(1, c.t / 0.45), 3);
        const pos = c.from.clone().lerp(orbit, swoop);
        const look = c.look.clone().lerp(head, swoop);
        const shake = c.t < 0.55 ? 0.12 * k * (1 - c.t / 0.55) : 0;
        pos.x += (Math.random() - 0.5) * shake;
        pos.y += (Math.random() - 0.5) * shake;
        this.camera.position.copy(pos);
        this.camera.lookAt(look);
      }
      const v = head.project(this.camera);
      this.hud.superFocus((v.x + 1) / 2, (1 - v.y) / 2);
    } catch (e) { this.cutFailed(e); }
  }

  /**
   * The final whistle: ask whether a trophy has been won. The full-time card waits for the answer (usually
   * there at once: the rest of the league round was played in the background during the match).
   */
  private checkTrophy(): void {
    if (!this.askTrophy || this.trophyAsked) return;
    this.trophyAsked = true;
    this.hud.holdFullTime(true);
    const release = () => { if (!this.disposed && !this.trophyWin && !this.ceremony) this.hud.holdFullTime(false); };
    // Never keep the card away for long, whatever happens to the answer.
    window.setTimeout(release, 4000);
    try {
      this.askTrophy(this.result()).then((win) => { if (this.disposed) return; if (win) this.trophyWin = win; else release(); }, release);
    } catch (e) {
      console.warn('trophy check', e);
      release();
    }
  }

  /** Build the trophy lift: who lifts it, who lines up beside them, and who looks on. */
  private startCeremony(win: TrophyWin): void {
    try {
      this.trophyWin = null;
      const side = win.side;
      const team = this.sim.players.filter((p) => p.side === side);
      const goals = new Map<string, number>();
      for (const g of this.sim.goals) if (g.side === side && !g.ownGoal) goals.set(g.scorer.id, (goals.get(g.scorer.id) ?? 0) + 1);
      const scorer = [...team].sort((a, b) => (goals.get(b.id) ?? 0) - (goals.get(a.id) ?? 0)).find((p) => (goals.get(p.id) ?? 0) > 0);
      // The career Star lifts it when they are on the pitch; otherwise the top scorer, or an outfield player.
      const lifterP = (side === 0 && this.starId ? team.find((p) => p.id === this.starId) : undefined) ?? scorer ?? team.find((p) => !p.isKeeper) ?? team[0];
      const lifter = this.models.get(lifterP)!;
      const bench = (s: Side) => this.sim.bench[s].map((b) => this.benchModels.get(b.id)).filter((m): m is PlayerModel => !!m);
      const mates = [...team.filter((p) => p !== lifterP).map((p) => this.models.get(p)!), ...bench(side)];
      const others = this.sim.players.filter((p) => p.side !== side);
      const losers = [...others.map((p) => this.models.get(p)!), ...bench(side === 0 ? 1 : 0)];
      const loserKeepers = others.filter((p) => p.isKeeper).map((p) => this.models.get(p)!);
      this.walkers.length = 0;
      for (const m of [...this.models.values(), ...this.benchModels.values()]) m.setSelected(false);
      this.clearEffects();
      const kit = this.sim.teams[side].kit;
      const c = new Ceremony(win, { lifter, mates, losers, loserKeepers }, {
        length: this.sim.length, width: this.sim.width, scale: this.sim.stats.scale, colours: [kit.shirt, kit.shirt2],
        calm: this.calm, lite: this.gfx.tier === 'low', night: this.conditions.time === 'night',
      }, this.camera, this.camLook);
      c.onPeak = () => {
        this.sfx.play('trophy');
        this.hud.ceremonyPeak();
        if (c.show.boards) { try { this.extras.boards.show('CHAMPIONS!', '#ffd23f', Infinity); } catch { /* only decoration */ } }
      };
      c.fireworks.onBurst = () => this.sfx.play('firework');
      c.onDusk = (k) => this.dusk(k);
      this.scene.add(c.group);
      this.ceremony = c;
      this.ceremonyOver = false;
      this.hud.holdFullTime(true);
      this.hud.ceremony(this.ceremonyInfo(win));
    } catch (e) { this.ceremonyFailed(e); }
  }

  private ceremonyInfo(win: TrophyWin): CeremonyInfo {
    const t = this.sim.teams[win.side];
    return { title: win.title, team: t.name, level: win.level, colours: [t.kit.shirt, t.kit.shirt2], calm: this.calm };
  }

  private runCeremony(dt: number): void {
    const c = this.ceremony!;
    try {
      c.update(dt, this.camera);
      // The winners' fans go wild all the way through.
      this.crowd.celebrate(c.win.side);
      if (c.finished && !this.ceremonyOver) {
        this.ceremonyOver = true;
        this.hud.ceremony(null, true);
        this.hud.holdFullTime(false);
      }
    } catch (e) { this.ceremonyFailed(e); }
  }

  /** "Lift it again" on the full-time card. */
  private liftAgain(): void {
    const c = this.ceremony;
    if (!c) return;
    c.restart();
    this.ceremonyOver = false;
    this.hud.holdFullTime(true);
    this.hud.ceremony(this.ceremonyInfo(c.win));
  }

  /** The top tier's show: the stadium dims towards dusk (0 to 1) so the fireworks glow. */
  private dusk(k: number): void {
    const bg = this.scene.background, fog = this.scene.fog;
    if (!(bg instanceof THREE.Color) || !fog) return;
    this.skyColours ??= { bg: bg.clone(), fog: fog.color.clone() };
    const evening = new THREE.Color('#232a5c');
    bg.lerpColors(this.skyColours.bg, evening, 0.85 * k);
    fog.color.lerpColors(this.skyColours.fog, evening, 0.7 * k);
    this.renderer.toneMappingExposure = EXPOSURE * (1 - 0.42 * k);
  }

  /** If the trophy lift ever fails, put the full-time card up as usual rather than stop the match ending. */
  private ceremonyFailed(e: unknown): void {
    console.warn('Trophy lift stopped after an error', e);
    if (this.ceremony) { this.scene.remove(this.ceremony.group); this.ceremony.dispose(); disposeObject(this.ceremony.group); }
    this.ceremony = null;
    this.trophyWin = null;
    try { this.hud.ceremony(null); this.hud.holdFullTime(false); } catch { /* the HUD is already gone */ }
  }

  /** A fanfare when the player wins (or when two play each other, and in training), a warm "well played" otherwise. */
  private fullTimeJingle(): 'win' | 'draw' {
    const me = this.sim.config.humanSide;
    if (me === null || (this.sim.config.humanSide2 != null && !this.sim.coop) || this.sim.mode === 'training') return 'win';
    return this.sim.score[me] > this.sim.score[1 - me] ? 'win' : 'draw';
  }

  /** A puff of dust and grass where a ball is struck. */
  private puffFor(ev: SimEvent): void {
    if (ev.type === 'shot') this.puffs.burst(this.sim.ball.pos.x, this.sim.ball.pos.z, 5, 0.45 * this.sim.stats.scale + 0.2);
  }

  /** The ball's streak while a hard shot flies, and puffs as a tackle flies in or a keeper dives. */
  private effects(dt: number, players: readonly FxPlayer[], owned: boolean, ballSpeed: number, superShot: boolean, superPass: boolean): void {
    this.puffs.update(dt);
    // A Rocket Shot streaks orange and a Magic Pass purple, bigger than the usual gold.
    const colour = superShot ? SUPERS.rocket.hex : superPass ? SUPERS.magic.hex : null;
    if (colour !== this.trailColour) { this.trailColour = colour; this.trail.setColour(colour); }
    this.trail.update(dt, this.ball.group.position, !this.calm && !owned && (colour !== null || ballSpeed > this.sim.stats.power * 1.05));
    // While a super lasts (a dash, a slide, the gloves), its glow stays with the player.
    const at = lastingSuper(players);
    const lasting = players[at];
    this.aura.follow(lasting?.x ?? 0, lasting?.z ?? 0, !!lasting && !this.calm, lasting?.superKind ? superLook(lasting.superKind, this.sim.players[at]?.info).hex : 0xffffff);
    this.aura.update(dt);
    if (lasting && !this.calm && (lasting.superKind === 'turbo' || lasting.superKind === 'bulldozer') && lasting.speed > 1) {
      this.puffs.burst(lasting.x, lasting.z, 1, 0.35 * this.sim.stats.scale + 0.2); // dust kicked up behind them
    }
    if (this.calm) return;
    players.forEach((p, i) => {
      if (p.puff > 0 && !this.puffed.has(i)) {
        this.puffed.add(i);
        this.puffs.burst(p.x, p.z, p.puff, 0.5 * this.sim.stats.scale + 0.2);
      } else if (p.puff === 0) this.puffed.delete(i);
    });
  }

  /** Put out the glow, dust and streak at once, when the picture cuts to or from a replay. */
  private clearEffects(): void {
    this.aura.clear();
    this.puffs.clear();
    this.trail.clear();
    this.puffed.clear();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('orientationchange', this.onResize);
    window.visualViewport?.removeEventListener('resize', this.onResize);
    this.resizeObserver?.disconnect();
    this.input.dispose();
    this.input2?.dispose();
    this.sfx.dispose();
    this.voice.dispose();
    this.weather.dispose();
    this.extras.boards.dispose();
    this.hud.destroy();
    this.models.forEach((m) => m.dispose());
    this.benchModels.forEach((m) => m.dispose());
    this.crowd.dispose();
    // The crowd frees its own meshes but not the textures it borrows from caches (kit shirts, the fans'
    // faces): this frees their GPU copies too, and they are uploaded again if the next match wants them.
    disposeObject(this.crowd.group);
    // The grass, boards, scoreboard, nets and merged stadium; then the ball, the tutorial star and the sun's shadow map.
    disposeObject(this.pitch);
    this.ball.dispose();
    disposeObject(this.trail.group);
    disposeObject(this.puffs.group);
    disposeObject(this.aura.group);
    disposeObject(this.marker);
    if (this.drillProps) disposeObject(this.drillProps.group);
    if (this.ceremony) { this.ceremony.dispose(); disposeObject(this.ceremony.group); this.ceremony = null; }
    this.sun.dispose();
    // Nobody is wearing a kit or pulling a face now: free the cached ones, bar any still held.
    clearPlayerAtlasCache();
    clearFaceCache();
    // The renderer outlives the match: let go of this scene's draw lists and blank the canvas.
    this.renderer.renderLists.dispose();
    this.renderer.info.reset();
    this.renderer.clear();
  }
}

export type { Side };

