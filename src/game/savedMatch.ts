import { getCareer, getLeague, getSavedMatch, getTournament, setSavedMatch } from '../data/storage';
import type { StartOptions } from '../ui/screens';
import type { Conditions } from './Weather';
import type { MatchSnapshot } from './sim';
import { currentFixture } from './tournament';

/**
 * Carrying on a match after the tab was closed part-way through. The match is saved as it is played
 * (see SceneOptions.onSave) and dropped when its result is recorded or the player quits it.
 */

/** How the match was started. A cup match finds its bracket in the save again, so only the fact is kept. */
export type SavedOptions = Omit<StartOptions, 'tournament'> & { cup?: boolean };

export interface SavedMatch {
  options: SavedOptions;
  sim: MatchSnapshot;
  conditions: Conditions;
  /** Which match of the cup, league or career it is (see matchKey). */
  key: string;
}

/** A saved match that can still be played, ready for the pitch. */
export interface Resume {
  options: StartOptions;
  sim: MatchSnapshot;
  conditions: Conditions;
}

/**
 * The place in the save this match's result would go. It changes once the cup, league or career moves on
 * or is swapped for another, so an old match can never be counted in the wrong place. Null: no such match.
 */
export function matchKey(o: SavedOptions): string | null {
  const ids = `${o.home.id}|${o.away.id}`;
  if (o.cup) {
    const t = getTournament();
    const f = t && currentFixture(t);
    if (!t || !f || f.home.id !== o.home.id || f.away.id !== o.away.id || t.needsShootout !== (o.mode === 'shootout')) return null;
    return `cup|${t.stage}|${ids}`;
  }
  if (o.league) {
    const ls = getLeague();
    return ls && `league|${ls.teamId}|${ls.tier}|${ls.season}|${ls.round}|${ids}|${ls.teams.map((t) => t.id).join()}`;
  }
  if (o.career) {
    const c = getCareer();
    if (!c || c.done) return null;
    return `career|${c.teamId}|${c.starId}|${c.year}|${c.season}|${c.league.round}|${o.big ?? ''}|${c.cup?.round ?? ''}|${ids}|${c.league.teams.map((t) => t.id).join()}`;
  }
  return `friendly|${ids}`;
}

/** Saves this match each time the scene asks. */
export function keepMatch({ tournament, ...rest }: StartOptions): (sim: MatchSnapshot, conditions: Conditions) => void {
  const options: SavedOptions = { ...rest, cup: !!tournament };
  return (sim, conditions) => {
    const key = matchKey(options);
    if (key) setSavedMatch({ options, sim, conditions, key });
  };
}

/** The match waiting to be carried on, or null. Reads the save but changes nothing. */
export function savedMatch(): Resume | null {
  const m = getSavedMatch();
  if (!m || matchKey(m.options) !== m.key) return null;
  const { cup, ...options } = m.options;
  return { options: cup ? { ...options, tournament: getTournament()! } : options, sim: m.sim, conditions: m.conditions };
}

/** What kind of match is waiting: "Cup final · 2nd half". */
export function savedTitle({ options: o, sim }: Resume): string {
  const kind = o.tournament ? (o.tournament.stage === 'final' ? 'Cup final' : 'Cup semi-final')
    : o.big === 'cup-final' ? 'Career cup final' : o.big === 'cup' ? 'Career cup match' : o.big === 'playoff' ? 'Play-off'
    : o.career ? 'Career match' : o.league ? 'League match' : 'Quick match';
  return `${kind} · ${sim.shootout ? 'penalties' : sim.half === 1 ? '1st half' : '2nd half'}`;
}

/** "Rocket Rovers 2 – 1 Sunny Sharks". Plain text: escape it before it goes in a template. */
export const scoreLine = ({ options: o, sim }: Resume): string => `${o.home.name} ${sim.score[0]} – ${sim.score[1]} ${o.away.name}`;
