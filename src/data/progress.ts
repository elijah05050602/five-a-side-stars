import type { MatchResult } from '../game/MatchScene';
import { loadSave, persist } from './storage';
import type { AgeGroup } from './types';
import type { SeasonRecord } from '../game/league';
import { DAILIES, moveDaily, type DailyDef, type DailyState } from './daily';
import { DRILLS, type DrillId } from '../game/drills';
import { SEASON_AWARD_IDS, awardsFor, type SeasonAwardId } from '../game/seasonAwards';

export type DrillBests = Partial<Record<Exclude<DrillId, 'shooting'>, number>>;

/** Everything the sticker album and unlockables are built from. Lives in the save file. */
export interface Progress {
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  trophies: number;
  shootoutsWon: number;
  /** Best in the shooting game, and in each of the others that has been played. */
  trainingBest: number;
  drillBests: DrillBests;
  agesPlayed: AgeGroup[];
  stickers: string[];
  /** How many times a sticker that can be won again (a tier title) has been won, by sticker id. */
  counts: Record<string, number>;
  /** The daily challenge last played, and how far along it is. */
  daily: DailyState | null;
}

export function freshProgress(): Progress {
  return { played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, trophies: 0, shootoutsWon: 0, trainingBest: 0, drillBests: {}, agesPlayed: [], stickers: [], counts: {}, daily: null };
}

export interface Sticker {
  id: string;
  emoji: string;
  name: string;
  how: string;
  /** Badge icon this sticker unlocks for the badge builder, if any. */
  unlocks?: string;
}

export const STICKERS: Sticker[] = [
  { id: 'first-match', emoji: '🥾', name: 'First Boots', how: 'Finish your first match.' },
  { id: 'first-win', emoji: '🥇', name: 'Winner', how: 'Win a match.', unlocks: '🏆' },
  { id: 'hat-trick', emoji: '🎩', name: 'Hat-trick Hero', how: 'One player scores three goals in a match.', unlocks: '🎩' },
  { id: 'clean-sheet', emoji: '🧤', name: 'Clean Sheet', how: 'Win without letting a goal in.', unlocks: '🧤' },
  { id: 'five-goals', emoji: '🖐️', name: 'High Five', how: 'Score five goals in one match.' },
  { id: 'comeback', emoji: '🔁', name: 'Comeback Kings', how: 'Win after going a goal behind.', unlocks: '🦄' },
  { id: 'shootout', emoji: '🥅', name: 'Spot-kick Star', how: 'Win a penalty shoot-out.', unlocks: '🎯' },
  { id: 'training-10', emoji: '🎯', name: 'Sharp Shooter', how: 'Score 10 points in one training session.' },
  { id: 'drill-dribble', emoji: '🚧', name: 'Cone Wizard', how: `Score ${DRILLS.dribble.great} points in one dribbling session.` },
  { id: 'drill-passing', emoji: '🤝', name: 'Pass Master', how: `Score ${DRILLS.passing.great} points in one passing session.` },
  { id: 'drill-keeper', emoji: '🐙', name: 'Octopus Arms', how: `Score ${DRILLS.keeper.great} points in one goalkeeping session.` },
  { id: 'trophy', emoji: '🏆', name: 'Champions', how: 'Win a tournament.', unlocks: '🐉' },
  { id: 'two-player', emoji: '👯', name: 'Best Mates', how: 'Play a two-player match.' },
  { id: 'all-ages', emoji: '📏', name: 'Growing Up', how: 'Play a match with a team from every age group.', unlocks: '🦖' },
  { id: 'ten-matches', emoji: '🔟', name: 'Regular', how: 'Finish ten matches.', unlocks: '🌈' },
  { id: 'promoted', emoji: '⬆️', name: 'Going Up!', how: 'Win promotion in League mode.', unlocks: '🏅' },
  { id: 'league-champ', emoji: '👑', name: 'League Legends', how: 'Win the Star Premier League (Tier 1).', unlocks: '🏟️' },
  { id: 'career-start', emoji: '🌱', name: 'Little Stars', how: 'Start a career with an Under 5s team.' },
  { id: 'star-up', emoji: '⭐', name: 'Rising Star', how: 'A career player earns a new star.', unlocks: '🌟' },
  { id: 'mini-champ', emoji: '🎖️', name: 'Mini Champs', how: 'Win a career mini season.' },
  { id: 'moved-up', emoji: '🎒', name: 'Big School', how: 'Move your career team up an age group.', unlocks: '🎒' },
  { id: 'golden-boot', emoji: '👟', name: 'Golden Boot', how: 'One career player scores 8 goals in a mini season.', unlocks: '👟' },
  { id: 'motm-3', emoji: '🎤', name: 'Star of the Show', how: 'One career player is Player of the Match three times.' },
  { id: 'five-star', emoji: '💫', name: 'Superstar', how: 'A career player reaches five stars in a skill.', unlocks: '💫' },
  { id: 'career-done', emoji: '🎓', name: 'All Grown Up', how: 'Finish the Under 10s year of a career.', unlocks: '🎓' },
  { id: 'star-moment', emoji: '🌟', name: 'Star Moment', how: 'Your career Star reaches a milestone.' },
  { id: 'star-legend', emoji: '🌠', name: 'Legend in the Making', how: 'Your career Star reaches eight milestones.', unlocks: '🌠' },
  { id: 'tier5-champ', emoji: '🌰', name: 'Acorn Champions', how: 'Win the Acorn League (Tier 5) in a career.' },
  { id: 'tier4-champ', emoji: '💧', name: 'Puddle Champions', how: 'Win the Puddle League (Tier 4) in a career.' },
  { id: 'tier3-champ', emoji: '⛈️', name: 'Thunder Champions', how: 'Win the Thunder League (Tier 3) in a career.' },
  { id: 'tier2-champ', emoji: '⚡', name: 'Lightning Champions', how: 'Win the Lightning League (Tier 2) in a career.' },
  { id: 'tier1-champ', emoji: '👑', name: 'Star Premier Champions', how: 'Win the Star Premier League (Tier 1) in a career.', unlocks: '👑' },
  { id: 'all-the-way-up', emoji: '🪜', name: 'All the Way Up', how: 'Win all five tiers in one career.', unlocks: '🪜' },
  { id: 'every-year', emoji: '📆', name: 'Champions Every Year', how: 'Win a title at every age from the Under 5s to the Under 10s in one career.' },
  { id: 'rival-beaten', emoji: '🔥', name: 'Rival Beaten', how: 'Beat your career rival.', unlocks: '🔥' },
  { id: 'rival-master', emoji: '☄️', name: 'Rival Master', how: 'Beat your career rival five times.' },
  { id: 'playoff-hero', emoji: '🎟️', name: 'Play-off Hero', how: 'Win a career play-off to go up.' },
  { id: 'great-escape', emoji: '🛟', name: 'Great Escape', how: 'Win a career play-off to stay up.' },
  { id: 'living-legend', emoji: '🌌', name: 'Living Legend', how: 'Your career Star reaches 16 milestones.', unlocks: '🌌' },
  { id: 'goat', emoji: '🪐', name: 'Greatest of All Time', how: 'Your career Star reaches all 24 milestones.', unlocks: '🪐' },
  { id: 'front-page', emoji: '📰', name: 'Front Page', how: 'One of your players makes the Gazette headline 10 times.' },
  { id: 'cup-winners', emoji: '🏵️', name: 'Cup Winners', how: 'Win the yearly cup in a career.' },
  { id: 'cup-kings', emoji: '🫅', name: 'Cup Kings', how: 'Win the yearly career cup three times.', unlocks: '🫅' },
  { id: 'award-night', emoji: '🎤', name: 'Award Night', how: 'Your career Star wins an end-of-year award.' },
  { id: 'twist-underdogs', emoji: '🐭', name: 'Underdog Story', how: 'Finish an Underdogs career.' },
  { id: 'twist-keeper', emoji: '🥅', name: "Keeper's Journey", how: "Finish a Keeper's Journey career." },
  { id: 'twist-town', emoji: '🏘️', name: 'Town Team Hero', how: 'Finish a Town Team career with Davao Strikers.' },
  { id: 'twist-late', emoji: '⏰', name: 'Late Bloomer', how: 'Finish a Start Late career.' },
  { id: 'twist-big', emoji: '🏰', name: 'Big Club Boss', how: 'Finish a Big Club career.' },
  { id: 'legacy-2', emoji: '👪', name: 'Family Club', how: 'Start a Legacy career with the third generation of your club.' },
  { id: 'legacy-3', emoji: '🌳', name: 'Family Tree', how: 'Start a Legacy career with the fourth generation of your club.', unlocks: '🌳' },
  { id: 'new-adventure', emoji: '✈️', name: 'New Adventure', how: 'Your career Star joins a new club.' },
  { id: 'loyal-club', emoji: '🛡️', name: 'Loyal Club', how: 'Finish a career with your Star staying at the same club at every transfer window.' },
  { id: 'hall-of-famer', emoji: '🏛️', name: 'Hall of Famer', how: 'Put three careers in the Hall of Fame.', unlocks: '🏛️' },
  { id: 'season-boot', emoji: '👟', name: 'Golden Boot Winner', how: 'One of your players wins the Golden Boot at the end of a league or career season.' },
  { id: 'season-mid', emoji: '🎯', name: 'Midfield Maestro', how: 'One of your players is Best Midfielder at the end of a league or career season.' },
  { id: 'season-def', emoji: '🛡️', name: 'Rock at the Back', how: 'One of your players is Best Defender at the end of a league or career season.' },
  { id: 'season-keeper', emoji: '🧤', name: 'Safe Hands', how: 'Your keeper is Best Goalkeeper at the end of a league or career season.' },
  { id: 'award-sweep', emoji: '🏅', name: 'Award Sweep', how: 'Your players win all four end-of-season awards in one season.', unlocks: '🏅' },
  { id: 'clean-sweep', emoji: '🧹', name: 'Clean Sweep', how: 'Do all three season goals in a career mini season.', unlocks: '🧹' },
  { id: 'daily-fan', emoji: '📅', name: 'Challenge Fan', how: 'Do 7 daily challenges, on any days you like.', unlocks: '📅' },
  { id: 'daily-champion', emoji: '🦸', name: 'Challenge Champion', how: 'Collect the sticker from every daily challenge.', unlocks: '🦸' },
  ...DAILIES.map((d): Sticker => ({ id: d.id, emoji: d.emoji, name: d.sticker, how: `${d.text}.` })),
];

/** The stickers won in daily challenges, which have a part of the album to themselves. */
export const isDailySticker = (id: string): boolean => id.startsWith('daily-');

/** Stickers that can be won again, with a count on them in the album. */
export const COUNTED_STICKERS = ['cup-winners', 'clean-sweep', 'tier5-champ', 'tier4-champ', 'tier3-champ', 'tier2-champ', 'tier1-champ', 'rival-beaten', 'playoff-hero', 'great-escape', ...DAILIES.map((d) => d.id)];

export function getProgress(): Progress {
  const save = loadSave();
  if (!save.progress) save.progress = freshProgress();
  return save.progress;
}

/** The best score in a training game. */
export function drillBest(p: Progress, drill: DrillId): number {
  return drill === 'shooting' ? p.trainingBest : p.drillBests[drill] ?? 0;
}

export function hasSticker(id: string): boolean {
  return getProgress().stickers.includes(id);
}

/** Badge icons unlocked by stickers earned so far. */
export function unlockedIcons(): string[] {
  const got = getProgress().stickers;
  return STICKERS.filter((s) => s.unlocks && got.includes(s.id)).map((s) => s.unlocks!);
}

/** Icons still locked, with the sticker that unlocks each. */
export function lockedIcons(): { icon: string; sticker: Sticker }[] {
  const got = getProgress().stickers;
  return STICKERS.filter((s) => s.unlocks && !got.includes(s.id)).map((s) => ({ icon: s.unlocks!, sticker: s }));
}

function award(p: Progress, id: string, out: Sticker[]): void {
  if (COUNTED_STICKERS.includes(id)) { p.counts ??= {}; p.counts[id] = (p.counts[id] ?? 0) + 1; }
  if (p.stickers.includes(id)) return;
  const st = STICKERS.find((s) => s.id === id);
  if (!st) return;
  p.stickers.push(id);
  out.push(st);
}

/** Record a finished match, shoot-out or training session and return any new stickers. */
export function recordResult(r: MatchResult): Sticker[] {
  const p = getProgress();
  const out: Sticker[] = [];
  const [h, a] = r.score;
  if (r.mode === 'training') {
    if (r.drill && r.drill !== 'shooting') {
      p.drillBests[r.drill] = Math.max(drillBest(p, r.drill), r.trainingPoints);
      if (r.trainingPoints >= DRILLS[r.drill].great) award(p, `drill-${r.drill}`, out);
      persist();
      return out;
    }
    p.trainingBest = Math.max(p.trainingBest, r.trainingPoints);
    if (r.trainingPoints >= 10) award(p, 'training-10', out);
    persist();
    return out;
  }
  if (r.mode === 'shootout') {
    if (h > a) { p.shootoutsWon++; award(p, 'shootout', out); }
    persist();
    return out;
  }
  p.played++;
  p.goalsFor += h;
  p.goalsAgainst += a;
  if (h > a) p.won++; else if (h < a) p.lost++; else p.drawn++;
  if (!p.agesPlayed.includes(r.home.ageGroup)) p.agesPlayed.push(r.home.ageGroup);
  award(p, 'first-match', out);
  if (p.played >= 10) award(p, 'ten-matches', out);
  if (h > a) award(p, 'first-win', out);
  if (h > a && a === 0) award(p, 'clean-sheet', out);
  if (h >= 5) award(p, 'five-goals', out);
  if (r.twoPlayer) award(p, 'two-player', out);
  if (p.agesPlayed.length >= 6) award(p, 'all-ages', out);
  const perScorer = new Map<string, number>();
  let behind = false, home = 0, away = 0;
  for (const g of r.goals) {
    if (g.side === 0) home++; else away++;
    if (away > home) behind = true;
    if (g.side === 0 && !g.ownGoal) perScorer.set(g.scorer.id, (perScorer.get(g.scorer.id) ?? 0) + 1);
  }
  if ([...perScorer.values()].some((n) => n >= 3)) award(p, 'hat-trick', out);
  if (h > a && behind) award(p, 'comeback', out);
  persist();
  return out;
}

/** What a finished match did for the daily challenge, for the results screen. */
export interface DailyNote { emoji: string; text: string; progress: number; target: number; done: boolean }

/**
 * Add a finished match, shoot-out or training session to today's challenge. The note is null when it
 * did not count: another mode's challenge, or one already done today.
 */
export function recordDaily(r: MatchResult, now = new Date()): { note: DailyNote | null; stickers: Sticker[] } {
  const p = getProgress();
  const out: Sticker[] = [];
  const { def, state, counted, justDone } = moveDaily(p.daily, r, now);
  if (!counted) return { note: null, stickers: out };
  p.daily = state;
  if (justDone) awardDaily(p, def, out);
  persist();
  return { note: { emoji: def.emoji, text: def.text, progress: state.progress, target: def.target, done: state.done }, stickers: out };
}

function awardDaily(p: Progress, def: DailyDef, out: Sticker[]): void {
  award(p, def.id, out);
  if (DAILIES.reduce((n, d) => n + (p.counts[d.id] ?? 0), 0) >= 7) award(p, 'daily-fan', out);
  if (DAILIES.every((d) => p.stickers.includes(d.id))) award(p, 'daily-champion', out);
}

/** Record the end of a league season and return any new stickers. */
export function recordSeason(rec: SeasonRecord, youId?: string): Sticker[] {
  const p = getProgress();
  const out: Sticker[] = [];
  if (rec.outcome === 'promoted') award(p, 'promoted', out);
  if (rec.outcome === 'champion') award(p, 'league-champ', out);
  if (youId) seasonAwardStickers(p, awardsFor(rec.awards, youId).map((a) => a.id), out);
  persist();
  return out;
}

/** Career milestones; each flag is a sticker that may be new. */
export interface CareerMilestones {
  started?: boolean;
  starUp?: boolean;
  fiveStar?: boolean;
  goldenBoot?: boolean;
  motm3?: boolean;
  champion?: boolean;
  movedUp?: boolean;
  finished?: boolean;
  /** How many milestones the career's Star has reached, when one was just reached. */
  starMilestones?: number;
  /** The tier (1 to 5) whose title was just won. */
  tierTitle?: number | null;
  allTheWayUp?: boolean;
  everyYear?: boolean;
  /** A win over the rival, and how many there have been. */
  rivalWins?: number;
  playoff?: 'up' | 'stayed' | null;
  /** All three season goals done. */
  sweep?: boolean;
  /** One of your players made the Gazette headline. */
  headline?: boolean;
  /** A Legacy career started, at this level. */
  legacy?: number;
  /** A career that started with a twist was finished. */
  twistDone?: string | null;
  /** End-of-season awards your players won. */
  seasonAwards?: SeasonAwardId[];
  /** The Star won an award at awards night. */
  starAward?: boolean;
  /** Won the career's yearly cup. */
  cupWon?: boolean;
  /** The Star joined another club. */
  joined?: boolean;
  /** A career finished with the Star at the same club all the way. */
  loyal?: boolean;
  /** Careers in the Hall of Fame, after one was added. */
  hall?: number;
}

const SEASON_AWARD_STICKERS: Record<SeasonAwardId, string> = { 'golden-boot': 'season-boot', 'best-mid': 'season-mid', 'best-def': 'season-def', 'best-keeper': 'season-keeper' };
function seasonAwardStickers(p: Progress, won: readonly SeasonAwardId[], out: Sticker[]): void {
  for (const id of won) award(p, SEASON_AWARD_STICKERS[id], out);
  if (SEASON_AWARD_IDS.every((id) => won.includes(id))) award(p, 'award-sweep', out);
}

export function recordCareer(m: CareerMilestones): Sticker[] {
  const p = getProgress();
  const out: Sticker[] = [];
  if (m.started) award(p, 'career-start', out);
  if (m.starUp) award(p, 'star-up', out);
  if (m.fiveStar) award(p, 'five-star', out);
  if (m.goldenBoot) award(p, 'golden-boot', out);
  if (m.motm3) award(p, 'motm-3', out);
  if (m.champion) award(p, 'mini-champ', out);
  if (m.movedUp) award(p, 'moved-up', out);
  if (m.finished) award(p, 'career-done', out);
  if (m.starMilestones && m.starMilestones >= 1) award(p, 'star-moment', out);
  if (m.starMilestones && m.starMilestones >= 8) award(p, 'star-legend', out);
  if (m.starMilestones && m.starMilestones >= 16) award(p, 'living-legend', out);
  if (m.starMilestones && m.starMilestones >= 24) award(p, 'goat', out);
  if (m.legacy && m.legacy >= 2) award(p, 'legacy-2', out);
  if (m.legacy && m.legacy >= 3) award(p, 'legacy-3', out);
  if (m.twistDone) award(p, `twist-${m.twistDone}`, out);
  if (m.starAward) award(p, 'award-night', out);
  if (m.seasonAwards) seasonAwardStickers(p, m.seasonAwards, out);
  if (m.cupWon) {
    award(p, 'cup-winners', out);
    if ((p.counts?.['cup-winners'] ?? 0) >= 3) award(p, 'cup-kings', out);
  }
  if (m.joined) award(p, 'new-adventure', out);
  if (m.loyal) award(p, 'loyal-club', out);
  if (m.hall && m.hall >= 3) award(p, 'hall-of-famer', out);
  if (m.headline) {
    p.counts ??= {};
    p.counts.headlines = (p.counts.headlines ?? 0) + 1;
    if (p.counts.headlines >= 10) award(p, 'front-page', out);
  }
  if (m.tierTitle) award(p, `tier${m.tierTitle}-champ`, out);
  if (m.allTheWayUp) award(p, 'all-the-way-up', out);
  if (m.everyYear) award(p, 'every-year', out);
  if (m.rivalWins) award(p, 'rival-beaten', out);
  if (m.rivalWins && m.rivalWins >= 5) award(p, 'rival-master', out);
  if (m.playoff === 'up') award(p, 'playoff-hero', out);
  if (m.playoff === 'stayed') award(p, 'great-escape', out);
  if (m.sweep) award(p, 'clean-sweep', out);
  persist();
  return out;
}

/** Record a tournament win. */
export function recordTrophy(): Sticker[] {
  const p = getProgress();
  const out: Sticker[] = [];
  p.trophies++;
  award(p, 'trophy', out);
  persist();
  return out;
}
