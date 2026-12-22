import { describe, expect, it } from 'vitest';
import { getSavedMatch, getTeams, getTournament, resetAll, saveTeam, setLeague, setSavedMatch, setTournament } from '../data/storage';
import { Commentator } from '../game/commentary';
import { createLeague } from '../game/league';
import { keepMatch, savedMatch, savedTitle, scoreLine } from '../game/savedMatch';
import { IDLE_INPUT, MatchSim } from '../game/sim';
import { applyResult, createTournament, currentFixture } from '../game/tournament';
import type { MatchResult } from '../game/MatchScene';
import type { StartOptions } from '../ui/screens';
import { cpuMatch, runUntil, team } from './helpers';

const MATCH_KEY = 'five-a-side-stars:v1:match';
const DAY = { weather: 'rain', time: 'night' } as const;
const again = (sim: MatchSim): MatchSim => { const s = new MatchSim(sim.config); s.restore(JSON.parse(JSON.stringify(sim.snapshot()))); return s; };
const simFor = (o: StartOptions) => new MatchSim({ home: o.home, away: o.away, difficulty: o.difficulty, halfSeconds: o.halfSeconds, humanSide: 0, mode: o.mode });

describe('carrying on a match part-way', () => {
  it('keeps the score, the clock, the goals, the stats and the subs', () => {
    const sim = cpuMatch({ halfSeconds: 60 });
    // Far enough in for goals and for the computer to have made subs.
    runUntil(sim, (s) => s.half === 2 && s.clock > 100 && s.goals.length > 0 && s.phase === 'play');
    expect(sim.goals.length).toBeGreaterThan(0);
    const b = again(sim);
    expect(b.score).toEqual(sim.score);
    expect(b.clock).toBe(sim.clock);
    expect(b.half).toBe(2);
    expect(b.phase).toBe('kickoff');
    expect(b.goals.map((g) => [g.scorer.name, g.minute, g.side])).toEqual(sim.goals.map((g) => [g.scorer.name, g.minute, g.side]));
    expect(b.playerStats()).toEqual(sim.playerStats());
    expect(b.playedShare()).toEqual(sim.playedShare());
    expect(b.players.map((p) => p.id)).toEqual(sim.players.map((p) => p.id));
    // It plays on to a normal finish.
    runUntil(b, (s) => s.phase === 'fulltime');
    expect(b.phase).toBe('fulltime');
    expect(b.score[0] + b.score[1]).toBe(b.goals.length);
  });

  it('keeps subs on the pitch and their numbers when they go off', () => {
    const home = team('h', 'Home');
    home.players.push({ ...home.players[4], id: 'super-sub', name: 'Super Sub', number: 12, starter: false });
    const sim = new MatchSim({ home, away: team('a', 'Away'), difficulty: 'normal', halfSeconds: 60, humanSide: 0 });
    const line = sim.teamOf(0).map((p) => p.id);
    const off = sim.teamOf(0)[2];
    off.match.tackles = 3;
    sim.requestSubs(0, line.map((id, i) => (i === 2 ? 'super-sub' : id)));
    expect(sim.teamOf(0)[2].id).toBe('super-sub');
    const b = again(sim);
    expect(b.teamOf(0)[2].info.name).toBe('Super Sub');
    expect(b.bench[0].map((p) => p.id)).toEqual([line[2]]);
    expect(b.playerStats()[line[2]].tackles).toBe(3);
  });

  it('brings everyone back as they were, however tired, instead of the computer making a sub on the way', () => {
    const sim = cpuMatch({ halfSeconds: 60 });
    runUntil(sim, (s) => s.half === 2 && s.phase === 'play');
    for (const p of sim.players) p.energy = 0.1;
    const b = again(sim);
    expect(b.players.map((p) => p.id)).toEqual(sim.players.map((p) => p.id));
    expect(b.clock).toBe(sim.clock);
  });

  it('gives the kick-off to the side that let in a goal, and holds the clock until it is taken', () => {
    const sim = cpuMatch({ halfSeconds: 60 });
    runUntil(sim, (s) => s.phase === 'goal');
    const conceded = 1 - sim.goals[sim.goals.length - 1].side;
    sim.togglePause(); // a hidden tab pauses first
    const b = again(sim);
    expect(b.kickoffSide).toBe(conceded);
    b.step(1 / 60, IDLE_INPUT);
    expect(b.clock).toBe(sim.clock);
  });

  it('blows the final whistle again for a match closed at full time', () => {
    const sim = cpuMatch();
    runUntil(sim, (s) => s.phase === 'fulltime');
    const b = again(sim);
    b.events.length = 0;
    b.step(1 / 60, IDLE_INPUT);
    expect(b.phase).toBe('fulltime');
    expect(b.events.map((e) => e.type)).toContain('fulltime');
    expect(b.score).toEqual(sim.score);
  });

  it('goes to half time when it was closed at half time', () => {
    const sim = cpuMatch();
    runUntil(sim, (s) => s.phase === 'halftime');
    const b = again(sim);
    runUntil(b, (s) => s.half === 2, 600);
    expect(b.half).toBe(2);
    expect(b.phase).toBe('kickoff');
  });

  it('carries on a shoot-out with the next penalty, and ends a decided one', () => {
    const sim = cpuMatch({ mode: 'shootout' });
    runUntil(sim, (s) => s.shootout!.results[0].length === 2 && s.phase === 'goal');
    const b = again(sim);
    expect(b.shootout!.results).toEqual(sim.shootout!.results);
    expect(b.shootout!.taking).toBe(1);
    expect(b.score).toEqual(sim.score);
    runUntil(b, (s) => s.phase === 'fulltime');
    expect(b.shootoutWinner()).not.toBeNull();
    const c = again(b);
    c.step(1 / 60, IDLE_INPUT);
    expect(c.phase).toBe('fulltime');
    expect(c.score).toEqual(b.score);
  });

  it('still calls a hat-trick when the first two goals came before', () => {
    const sim = cpuMatch();
    const scorer = sim.teamOf(0)[3].info;
    sim.goals = [1, 2].map((minute) => ({ side: 0 as const, scorer, minute, ownGoal: false }));
    sim.score = [2, 0];
    const b = again(sim);
    const said: string[] = [];
    const c = new Commentator();
    c.onSay = (key) => said.push(key);
    c.catchUp(b);
    b.goals.push({ side: 0, scorer, minute: 30, ownGoal: false });
    b.score = [3, 0];
    c.onEvents(b, [{ type: 'goal', side: 0, player: scorer }]);
    expect(said).toEqual(['goalHatTrick']);
  });
});

describe('the saved match', () => {
  const cupMatch = (): StartOptions => {
    resetAll();
    setTournament(createTournament(getTeams()[0], 'normal', 60));
    const t = getTournament()!, f = currentFixture(t)!;
    return { home: f.home, away: f.away, difficulty: 'normal', halfSeconds: 60, mode: 'match', tournament: t };
  };
  const save = (o: StartOptions, score: [number, number] = [2, 1]) => {
    const sim = simFor(o);
    sim.clock = 80; sim.half = 2; sim.score = score;
    keepMatch(o)(sim.snapshot(), DAY);
  };

  it('comes back with its cup, score and weather', () => {
    const o = cupMatch();
    save(o);
    const m = savedMatch()!;
    expect(m.options.tournament).toBe(getTournament());
    expect(m.sim.score).toEqual([2, 1]);
    expect(m.conditions).toEqual(DAY);
    expect(savedTitle(m)).toBe('Cup semi-final · 2nd half');
    expect(scoreLine(m)).toBe(`${o.home.name} 2 – 1 ${o.away.name}`);
  });

  it('is dropped once its cup has moved on or been replaced', () => {
    const o = cupMatch();
    save(o);
    applyResult(getTournament()!, { ...simFor(o), mode: 'match', score: [3, 0] } as unknown as MatchResult);
    expect(savedMatch()).toBeNull();
    save(cupMatch());
    setTournament(createTournament(getTeams()[0], 'normal', 60));
    expect(savedMatch()).toBeNull();
  });

  it('is dropped once its league round has been played or the league is left', () => {
    resetAll();
    const you = getTeams()[0];
    const ls = createLeague(you, 60);
    setLeague(ls);
    const o: StartOptions = { home: you, away: ls.teams[0], difficulty: 'normal', halfSeconds: 60, league: true, cpuLevel: 0.2 };
    save(o);
    expect(savedMatch()?.options.cpuLevel).toBe(0.2);
    ls.round++;
    expect(savedMatch()).toBeNull();
    ls.round--;
    setLeague(null);
    expect(savedMatch()).toBeNull();
  });

  it('goes with a reset, and can be cleared', () => {
    const o: StartOptions = { home: getTeams()[0], away: getTeams()[1], difficulty: 'easy', halfSeconds: 60 };
    save(o);
    expect(savedMatch()).not.toBeNull();
    setSavedMatch(null);
    expect(savedMatch()).toBeNull();
    save(o);
    resetAll();
    expect(savedMatch()).toBeNull();
  });

  it('remembers a Just Right match and the count of rematches', () => {
    save({ home: getTeams()[0], away: getTeams()[1], difficulty: 'normal', halfSeconds: 60, cpuLevel: 0.4, fair: true, series: [2, 1] });
    expect(savedMatch()!.options).toMatchObject({ cpuLevel: 0.4, fair: true, series: [2, 1] });
  });

  it('remembers two players on one team, and which goals were headers', () => {
    const o: StartOptions = { home: getTeams()[0], away: getTeams()[1], difficulty: 'easy', halfSeconds: 60, coop: true };
    const sim = new MatchSim({ home: o.home, away: o.away, difficulty: o.difficulty, halfSeconds: o.halfSeconds, humanSide: 0, humanSide2: 0 });
    sim.clock = 30;
    sim.goals = [{ side: 0, scorer: sim.teamOf(0)[4].info, minute: 5, ownGoal: false, header: true }];
    sim.score = [1, 0];
    keepMatch(o)(sim.snapshot(), DAY);
    const m = savedMatch()!;
    expect(m.options.coop).toBe(true);
    const b = new MatchSim(sim.config);
    b.restore(m.sim);
    expect(b.goals[0].header).toBe(true);
    // Both players are back on the pitch, each with a player of their own.
    expect(b.controlled).not.toBeNull();
    expect(b.controlled2).not.toBeNull();
    expect(b.controlled2).not.toBe(b.controlled);
  });

  it('ignores one that cannot be read, and fills in what is missing', () => {
    saveTeam(team('mine', 'Mine'));
    save({ home: team('mine', 'Mine'), away: team('x', 'Others'), difficulty: 'hard', halfSeconds: 60 });
    const good = JSON.parse(localStorage.getItem(MATCH_KEY)!);
    const load = (change: (m: typeof good) => void) => { const m = structuredClone(good); change(m); localStorage.setItem(MATCH_KEY, JSON.stringify(m)); return getSavedMatch(); };
    expect(load(() => undefined)).not.toBeNull();
    expect(load((m) => { m.sim.lineup[0][1] = 'nobody'; })).toBeNull();
    expect(load((m) => { m.sim.goals = [{ side: 0, scorerId: 'nobody', minute: 3 }]; })).toBeNull();
    expect(load((m) => { m.options.home = null; })).toBeNull();
    expect(load((m) => { m.sim.clock = 1e9; })!.sim.clock).toBeLessThanOrEqual(180);
    const bare = load((m) => { delete m.sim.energy; delete m.sim.stats; delete m.sim.superMeter; m.conditions = {}; })!;
    expect(bare.sim.superMeter).toEqual([0, 0]);
    expect(bare.conditions).toEqual({ weather: 'clear', time: 'day' });
    localStorage.setItem(MATCH_KEY, '{broken');
    expect(getSavedMatch()).toBeNull();
  });
});
