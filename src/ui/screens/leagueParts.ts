/** The parts the league and career screens share: the table, the next match and kicking it off. */
import type { Team } from '../../data/types';
import { controlsSentence } from '../../data/controls';
import { getSettings, updateSettings } from '../../data/storage';
import type { TableRow } from '../../game/league';
import { esc } from '../hud';
import { badgeSvg } from '../kitPreview';
import { logoControls } from '../logoUpload';
import type { Router, StartOptions } from '../screens';
import { resolveKits } from './setup';
import { pressed } from './shared';

export interface TableOptions {
  /** Team names are buttons that open the team's page. */
  tap?: boolean;
  /** Career rules: champions go up, 2nd and 5th play off, the bottom club goes down. */
  playoffs?: boolean;
  rivalId?: string;
  /** Pills above the table (Table, Stats...), already made. */
  tabs?: string;
}

/** The table, with the promotion and relegation places marked; with `logos`, the computer teams get a logo button. */
export function tableCard(table: TableRow[], tier: number, upNote: string, logos = false, o: TableOptions = {}): string {
  const mark = (i: number) => o.playoffs
    ? i === 0 && tier > 1 ? 'is-up' : (i === 1 && tier > 1) || (i === 4 && tier < 5) ? 'is-playoff' : i === table.length - 1 && tier < 5 ? 'is-down' : ''
    : `${i < 2 && tier > 1 ? 'is-up' : ''} ${i === table.length - 1 && tier < 5 ? 'is-down' : ''}`;
  const name = (row: TableRow) => `${badgeSvg(row.team.badge, 22)} ${esc(row.team.name)}${row.team.id === o.rivalId ? ' 🔥' : ''}`;
  return `<div class="card table-card">${o.tabs ?? ''}
          <table class="league-table">
            <thead><tr><th>#</th><th>Team</th><th>P</th><th>W</th><th>D</th><th>L</th><th>GD</th><th>Pts</th></tr></thead>
            <tbody>
              ${table.map((row, i) => `<tr class="${row.isYou ? 'is-you' : ''} ${mark(i)}">
                <td>${i + 1}</td><td class="t-name">${o.tap ? `<button class="t-link" data-club="${esc(row.team.id)}">${name(row)}</button>` : name(row)}${logos && !row.isYou ? ` <span class="logo-mini">${logoControls(row.team.badge, row.team.id, '📷')}</span>` : ''}</td><td>${row.played}</td><td>${row.won}</td><td>${row.drawn}</td><td>${row.lost}</td><td>${row.gf - row.ga > 0 ? '+' : ''}${row.gf - row.ga}</td><td><strong>${row.points}</strong></td>
              </tr>`).join('')}
            </tbody>
          </table>
          <p class="muted small">${o.playoffs ? upNote : `${tier > 1 ? upNote : 'Top of the tree!'} ${tier < 5 ? 'Bottom team goes down.' : ''}`}</p>
        </div>`;
}

export interface NextMatch { home: Team; away: Team; youAreHome: boolean }

/** Two people can share a keyboard (or two controllers) here; on a phone or tablet the touch buttons are for one. */
const canShare = (): boolean => window.matchMedia('(pointer: fine)').matches;

const seasonCoop = (): boolean => canShare() && getSettings().seasonCoop;

/** One player, or two together on your team. The choice stays for the rest of the season, and can be changed before any match. */
function playersPicker(): string {
  if (!canShare()) return '';
  const on = seasonCoop();
  return `<div class="players-pick">
              <div class="pills" role="group" aria-label="Players"><button class="pill" data-season-players="1" ${pressed(!on)}>1 player</button><button class="pill" data-season-players="2" ${pressed(on)}>🤝 2 players, same team</button></div>
              <p class="muted small" data-season-keys ${on ? '' : 'hidden'}>Player 1: ${esc(controlsSentence('p1'))}.<br/>Player 2: ${esc(controlsSentence('p2'))}.</p>
            </div>`;
}

/** The season's own level: Starter for the youngest, or the tier's strength. It can be changed before any match, and nothing else changes it. */
function levelPicker(): string {
  const on = getSettings().seasonHelp;
  return `<div class="players-pick">
              <div class="pills" role="group" aria-label="Computer difficulty"><button class="pill ${on ? 'is-active' : ''}" data-season-help="1" ${pressed(on)}>🐣 Starter</button><button class="pill ${on ? '' : 'is-active'}" data-season-help="0" ${pressed(!on)}>Normal</button></div>
              <p class="muted small" data-season-help-note ${on ? '' : 'hidden'}>A slower computer team, and help aiming shots.</p>
            </div>`;
}

/** What can be changed before a league or career match: the level, and how many are playing. */
export const seasonPickers = (): string => levelPicker() + playersPicker();

export function wireSeasonPickers(root: HTMLElement): void {
  wirePlayersPicker(root);
  root.querySelectorAll<HTMLElement>('[data-season-help]').forEach((b) => b.addEventListener('click', () => {
    updateSettings({ seasonHelp: b.dataset.seasonHelp === '1' });
    const on = getSettings().seasonHelp;
    root.querySelectorAll<HTMLElement>('[data-season-help]').forEach((x) => {
      const mine = (x.dataset.seasonHelp === '1') === on;
      x.classList.toggle('is-active', mine);
      x.setAttribute('aria-pressed', String(mine));
    });
    root.querySelectorAll<HTMLElement>('[data-season-help-note]').forEach((p) => { p.hidden = !on; });
  }));
}

function wirePlayersPicker(root: HTMLElement): void {
  const show = () => {
    const on = seasonCoop();
    root.querySelectorAll<HTMLElement>('[data-season-players]').forEach((b) => {
      const mine = (b.dataset.seasonPlayers === '2') === on;
      b.classList.toggle('is-active', mine);
      b.setAttribute('aria-pressed', String(mine));
    });
    root.querySelectorAll<HTMLElement>('[data-season-keys]').forEach((p) => { p.hidden = !on; });
  };
  root.querySelectorAll<HTMLElement>('[data-season-players]').forEach((b) => b.addEventListener('click', () => {
    updateSettings({ seasonCoop: b.dataset.seasonPlayers === '2' });
    show();
  }));
  show();
}

/** The next match: both badges with yours marked, and a play button with the given id. */
export function nextMatchHtml(next: NextMatch, label: string, playId: string, flag = ''): string {
  return `
            <span class="muted">${label}</span>${flag}
            <div class="fx-team ${next.youAreHome ? 'is-you' : ''}">${badgeSvg(next.home.badge, 40)}<span class="fx-name">${esc(next.home.name)}</span></div>
            <div class="vs-mid">VS</div>
            <div class="fx-team ${!next.youAreHome ? 'is-you' : ''}">${badgeSvg(next.away.badge, 40)}<span class="fx-name">${esc(next.away.name)}</span></div>
            ${seasonPickers()}
            <button class="btn btn-primary btn-big" id="${playId}">⚽ Play next match</button>`;
}

/** Kick off the next match. The human always controls the home side of the sim, so your team goes there; the table flips the score when you were away. */
export function playNextMatch(router: Router, next: NextMatch, o: Pick<StartOptions, 'halfSeconds' | 'cpuLevel' | 'league' | 'career' | 'starId' | 'big' | 'mode'>): void {
  const [h, a] = resolveKits(next.youAreHome ? next.home : next.away, next.youAreHome ? next.away : next.home);
  router.startMatch({ home: h, away: a, difficulty: 'normal', mode: 'match', coop: seasonCoop(), ...o });
}

/** Career rules for the note under the table. */
export function careerTableNote(tier: number): string {
  if (tier === 1) return 'Win it to be champions! 5th plays a play-off to stay up. Bottom goes down.';
  if (tier === 5) return 'Champions go up! 2nd plays a play-off to go up.';
  return 'Champions go up! 2nd plays off to go up, 5th plays off to stay up. Bottom goes down.';
}
