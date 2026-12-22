import { HAIR_COLOURS, SKIN_TONES, generateOpponent, genderOfName, makePlayer, randomPlayerName } from '../../data/defaults';
import { CLUB_TEAM_ID, davaoStrikersTeam } from '../../data/club';
import { getCareer, getHall, getSettings, getTeam, getTeams, retireCareer, saveTeam, setCareer, updateSettings } from '../../data/storage';
import { GENDERS, HAIR_STYLES, HAIR_STYLE_LABELS, POSITIONS, POSITION_LABELS, type Gender, type HairStyle, type Player, type Position, type Team } from '../../data/types';
import { isNameOk } from '../../data/wordFilter';
import { recordCareer } from '../../data/progress';
import { CAREER_AGES, LEGACY_RELATIONS, TWISTS, TWIST_IDS, careerStar, createCareer, legacyAfter, nextGeneration, type LegacyRelation, type Twist } from '../../game/career';
import { esc } from '../hud';
import { badgeSvg, kitChip } from '../kitPreview';
import { topBar, wire, pressed, focusKey, restoreFocus } from './shared';
import type { Router } from '../screens';
import { askConfirm } from '../dialog';

type StarChoice = 'existing' | 'create';
type TeamChoice = 'random' | 'club' | 'mine';
type Step = 'star' | 'team' | 'go';
const STEP_LABELS: Record<Step, string> = { star: 'Star', team: 'Team', go: 'Kick off' };

/**
 * Starting a career in three short steps, one on the screen at a time: your Star (a player from
 * one of your teams, or one you make up), the team they play for (a random team, Davao Strikers,
 * or one of your own), and kick off. The extras (looks, twists, difficulty, half length) are
 * folded away. The next generation after a finished career already has its team, so it skips that step.
 */
export function renderCareerStart(root: HTMLElement, router: Router, homeId?: string): void {
  const settings = getSettings();
  const mine = getTeams().filter((t) => !t.career && t.id !== CLUB_TEAM_ID);
  // One copy of the club team for both steps, so picking a club player and the club team is the same kid.
  const club = getTeam(CLUB_TEAM_ID) ?? davaoStrikersTeam();
  const sources = [...mine, club];
  let starChoice: StarChoice = 'existing';
  let sourceId = (homeId && sources.find((t) => t.id === homeId)?.id) || sources[0].id;
  let playerId = '';
  const made: Player = makePlayer('ATT', 10, randomPlayerName(), true, 'U5');
  let teamChoice: TeamChoice = homeId && mine.some((t) => t.id === homeId) ? 'mine' : 'random';
  let random = generateOpponent('U5', club.kit);
  let mineId = (homeId && mine.find((t) => t.id === homeId)?.id) || mine[0]?.id || '';
  let help = settings.beginnerHelp;
  let halfSeconds = settings.halfLengthSeconds;
  let twist: Twist | null = null;
  // After a finished career, the next generation can start at the same club.
  const finished = getCareer();
  const oldTeam = finished?.done ? getTeam(finished.teamId) : undefined;
  const oldStar = finished && oldTeam ? careerStar(finished, oldTeam) : undefined;
  let legacyOn = !!oldTeam;
  let relation: LegacyRelation = 'cousin';
  const heirs = oldTeam ? nextGeneration(oldTeam) : null;
  let step: Step = 'star';
  let looksOpen = false;
  let moreOpen = false;
  // Until the player picks a team, a Star chosen from one of the teams brings that team along.
  let teamPicked = teamChoice === 'mine';

  const steps = (): Step[] => (legacyOn ? ['star', 'go'] : ['star', 'team', 'go']);
  const nameReady = (p: Player | null) => !!p && p.name.trim().length > 0 && isNameOk(p.name);

  const source = () => sources.find((t) => t.id === sourceId) ?? sources[0];
  const team = (): Team => (legacyOn && heirs ? heirs : teamChoice === 'club' || twist === 'town' ? club : teamChoice === 'mine' ? mine.find((t) => t.id === mineId) ?? random : random);
  const star = (): Player | null => (starChoice === 'create' || legacyOn ? made : source().players.find((p) => p.id === playerId) ?? null);

  const playerTile = (t: Team, p: Player) => `<button class="btn star-pick-btn ${p.id === playerId ? 'is-suggested' : ''}" data-player="${esc(p.id)}" ${pressed(p.id === playerId)}>${kitChip(p.position === 'GK' ? t.keeperKit : t.kit, 36)}<span><strong>${esc(p.name)}</strong> #${p.number}<br/><span class="chip chip-pos chip-${p.position.toLowerCase()}">${POSITION_LABELS[p.position]}</span></span></button>`;
  const teamTile = (id: TeamChoice, t: Team, label: string) => `<button class="card team-choice ${teamChoice === id ? 'is-active' : ''}" data-team="${id}" ${pressed(teamChoice === id)}>
      <span class="muted small">${label}</span><span class="row">${badgeSvg(t.badge, 48)}${kitChip(t.kit, 48)}</span><strong>${esc(t.name)}</strong></button>`;

  const followStar = () => {
    if (teamPicked) return;
    if (starChoice === 'create') teamChoice = 'random';
    else if (sourceId === club.id) teamChoice = 'club';
    else { teamChoice = 'mine'; mineId = sourceId; }
  };
  /** Show another step, starting at its top with the keyboard on its heading. */
  const show = (to: Step) => {
    step = to;
    render();
    root.closest('#ui')?.scrollTo(0, 0);
    root.querySelector<HTMLElement>('#c-step')?.focus({ preventScroll: true });
  };
  const foldButton = (id: string, open: boolean, label: string) => `<button class="btn btn-ghost fold-btn" id="${id}" aria-expanded="${open}">${label} <span aria-hidden="true">${open ? '▴' : '▾'}</span></button>`;

  const render = () => {
    const focused = focusKey(document.activeElement);
    const s = star();
    const t = team();
    const go = nameReady(s);
    const all = steps();
    const at = all.indexOf(step);
    const tw = legacyOn ? null : twist;
    const starStep = () => `
        ${oldTeam ? `<div class="card options legacy-card">
          <h3>👪 Legacy start</h3>
          <div class="pills"><button class="pill ${legacyOn ? 'is-active' : ''}" data-legacy="1" ${pressed(legacyOn)}>👪 Next generation at ${esc(oldTeam.name)}</button><button class="pill ${!legacyOn ? 'is-active' : ''}" data-legacy="0" ${pressed(!legacyOn)}>🌱 A brand new career</button></div>
          ${legacyOn ? `<p>${oldStar ? `<strong>${esc(oldStar.name)}</strong> hangs up their boots and becomes the coach (a bonus training point every mini season). ` : ''}A new squad of Under 5s starts at ${esc(oldTeam.name)}, and the club remembers what it won.</p>
          ${oldStar ? `<div class="field"><span>Your new Star is ${esc(oldStar.name)}'s</span><div class="pills">${(Object.keys(LEGACY_RELATIONS) as LegacyRelation[]).map((r) => `<button class="pill ${relation === r ? 'is-active' : ''}" data-relation="${r}" ${pressed(relation === r)}>${LEGACY_RELATIONS[r]}</button>`).join('')}</div></div>` : ''}` : ''}
        </div>` : ''}
        <div class="card options">
          ${legacyOn ? '' : `<div class="pills"><button class="pill ${starChoice === 'existing' ? 'is-active' : ''}" data-star="existing" ${pressed(starChoice === 'existing')}>👟 Choose a player</button><button class="pill ${starChoice === 'create' ? 'is-active' : ''}" data-star="create" ${pressed(starChoice === 'create')}>✏️ Create your own</button></div>`}
          ${starChoice === 'existing' && !legacyOn ? `
            ${sources.length > 1 ? `<label class="field"><span>From the team</span><select id="c-source">${sources.map((x) => `<option value="${esc(x.id)}" ${x.id === sourceId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>` : ''}
            <div class="star-pick-grid">${source().players.map((p) => playerTile(source(), p)).join('')}</div>` : `
            <label class="field"><span>Name</span><div class="row"><input id="c-name" maxlength="14" value="${esc(made.name)}" /><button class="btn btn-blue btn-icon" id="c-dice" title="Random name" aria-label="Random player name">🎲</button></div></label>
            <p class="warn" id="c-name-warn" ${made.name.trim() && !isNameOk(made.name) ? '' : 'hidden'}>Let's pick a different name, that one is not allowed.</p>
            <div class="field"><span>Position</span><div class="pills">${POSITIONS.map((pos) => `<button class="pill ${made.position === pos ? 'is-active' : ''}" data-pos="${pos}" ${pressed(made.position === pos)}>${POSITION_LABELS[pos]}</button>`).join('')}</div></div>
            <div class="field"><span>Boy or girl</span><div class="pills">${GENDERS.map((g) => `<button class="pill ${made.gender === g ? 'is-active' : ''}" data-gender="${g}" ${pressed(made.gender === g)}>${g === 'boy' ? 'Boy' : 'Girl'}</button>`).join('')}</div></div>
            ${foldButton('c-looks', looksOpen, '🎨 Looks and shirt number')}
            ${looksOpen ? `
            <div class="field"><span>Shirt number</span><input id="c-number" type="number" min="1" max="99" value="${made.number}" /></div>
            <div class="field"><span>Skin</span><div class="swatches">${SKIN_TONES.map((c) => `<button class="swatch round ${made.skin === c ? 'is-active' : ''}" style="background:${c}" data-skin="${c}" aria-label="Skin tone" ${pressed(made.skin === c)}></button>`).join('')}</div></div>
            <div class="field"><span>Hair style</span><div class="pills">${HAIR_STYLES.map((h) => `<button class="pill ${made.hairStyle === h ? 'is-active' : ''}" data-hairstyle="${h}" ${pressed(made.hairStyle === h)}>${HAIR_STYLE_LABELS[h]}</button>`).join('')}</div></div>
            <div class="field"><span>Hair colour</span><div class="swatches">${HAIR_COLOURS.map((c) => `<button class="swatch round ${made.hair === c ? 'is-active' : ''}" style="background:${c}" data-hair="${c}" aria-label="Hair colour" ${pressed(made.hair === c)}></button>`).join('')}</div></div>` : ''}`}
        </div>`;
    const teamStep = () => `
        <div class="card options">
          <div class="team-choices">
            ${teamTile('random', random, '🎲 Random team')}
            ${teamTile('club', club, '🦊 Davao Strikers')}
            ${mine.length ? teamTile('mine', mine.find((x) => x.id === mineId) ?? mine[0], '👕 One of my teams') : ''}
          </div>
          ${teamChoice === 'random' ? '<button class="btn btn-ghost" id="c-reroll">🎲 Another random team</button>' : ''}
          ${teamChoice === 'mine' ? `<label class="field"><span>Which team</span><select id="c-mine">${mine.map((x) => `<option value="${esc(x.id)}" ${x.id === mineId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>` : ''}
          ${teamChoice === 'random' ? '' : '<p class="muted small">Your career plays with a copy, so this team stays just as it is.</p>'}
        </div>`;
    const goStep = () => `
        <div class="card options">
          <div class="career-pair">
            <div>${kitChip(s?.position === 'GK' || tw === 'keeper' ? t.keeperKit : t.kit, 64)}<strong>${esc(s?.name.trim() ?? '')}</strong><span class="muted small">🌟 Your Star</span></div>
            <div>${badgeSvg(t.badge, 64)}<strong>${esc(t.name)}</strong><span class="muted small">Your team</span></div>
          </div>
          <div class="age-ladder">${CAREER_AGES.slice(tw === 'late' ? CAREER_AGES.indexOf('U7') : 0).map((a) => `<span class="rung-age">${a}</span>`).join('<span class="rung-arrow">→</span>')}</div>
          <p>Win matches, train your Star and grow up together!</p>
        </div>
        ${foldButton('c-more', moreOpen, '⚙️ More choices')}
        ${moreOpen ? `${legacyOn ? '' : `<div class="card options twist-card">
          <h3>🎲 Story</h3>
          <div class="pills"><button class="pill ${!twist ? 'is-active' : ''}" data-twist="" ${pressed(!twist)}>🌱 The usual way</button>${TWIST_IDS.map((id) => `<button class="pill ${twist === id ? 'is-active' : ''}" data-twist="${id}" ${pressed(twist === id)}>${TWISTS[id].emoji} ${esc(TWISTS[id].name)}</button>`).join('')}</div>
          <p class="muted small">${twist ? `${esc(TWISTS[twist].blurb)} Finish it for its own sticker.` : 'Start in the Under 5s in the Acorn League.'}</p>
        </div>`}
        <div class="card options">
          <div class="field"><span>Computer difficulty</span>
            <div class="pills"><button class="pill ${help ? 'is-active' : ''}" data-help="1" ${pressed(help)}>🐣 Starter</button><button class="pill ${!help ? 'is-active' : ''}" data-help="0" ${pressed(!help)}>Normal</button></div>
          </div>
          <div class="field"><span>Half length</span>
            <div class="pills">${[60, 120, 180, 300].map((n) => `<button class="pill ${n === halfSeconds ? 'is-active' : ''}" data-len="${n}" ${pressed(n === halfSeconds)}>${n / 60} min</button>`).join('')}</div>
          </div>
        </div>` : ''}`;
    const titles: Record<Step, string> = { star: legacyOn ? 'Meet your new Star' : 'Who is your Star?', team: `Who does ${s?.name.trim() ?? 'your Star'} play for?`, go: 'Ready to kick off?' };
    root.innerHTML = `
      <div class="screen setup career-start">
        ${topBar('Career', 'none', at > 0 ? 'Back' : 'Lobby')}
        <ol class="career-steps">${all.map((x, i) => `<li class="${i < at ? 'is-done' : ''}" ${i === at ? 'aria-current="step"' : ''}><span class="step-dot">${i < at ? '✓' : i + 1}</span>${STEP_LABELS[x]}</li>`).join('')}</ol>
        <h2 class="career-step-title" id="c-step" tabindex="-1">${esc(titles[step])}</h2>
        ${step === 'star' ? starStep() : step === 'team' ? teamStep() : goStep()}
        <div class="career-next">${step === 'go'
          ? `<button class="btn btn-primary btn-big btn-kickoff" id="c-go" ${go ? '' : 'disabled'}>${tw ? TWISTS[tw].emoji : '🌱'} Start in the ${tw === 'late' ? 'Under 7s' : 'Under 5s'}!</button>`
          : `<button class="btn btn-primary btn-big btn-kickoff" id="c-next" ${go ? '' : 'disabled'}>${s || step !== 'star' ? 'Next →' : 'Tap a player'}</button>`}</div>
      </div>`;
    // Back (the button, Esc and the phone's own) goes back a step, and to the lobby from the first.
    wire(root, () => (at > 0 ? show(all[at - 1]) : router.go({ name: 'menu' })));
    root.querySelector('#c-next')?.addEventListener('click', () => { if (nameReady(star())) show(all[at + 1]); });
    root.querySelector('#c-looks')?.addEventListener('click', () => { looksOpen = !looksOpen; render(); });
    root.querySelector('#c-more')?.addEventListener('click', () => { moreOpen = !moreOpen; render(); });
    root.querySelectorAll<HTMLElement>('[data-star]').forEach((b) => b.addEventListener('click', () => { starChoice = b.dataset.star as StarChoice; followStar(); render(); }));
    root.querySelector<HTMLSelectElement>('#c-source')?.addEventListener('change', (e) => { sourceId = (e.target as HTMLSelectElement).value; playerId = ''; render(); });
    root.querySelectorAll<HTMLElement>('[data-player]').forEach((b) => b.addEventListener('click', () => { playerId = b.dataset.player!; followStar(); render(); }));
    const name = root.querySelector<HTMLInputElement>('#c-name');
    name?.addEventListener('input', () => {
      made.name = name.value;
      made.gender = undefined;
      root.querySelector('#c-name-warn')!.toggleAttribute('hidden', !made.name.trim() || isNameOk(made.name));
      root.querySelector<HTMLButtonElement>('#c-next')!.disabled = !nameReady(made);
      // Changed in place: a redraw as the box loses focus would swallow the tap on Next.
      root.querySelectorAll('[data-gender]').forEach((b) => { b.classList.remove('is-active'); b.setAttribute('aria-pressed', 'false'); });
    });
    root.querySelector('#c-dice')?.addEventListener('click', () => { made.name = randomPlayerName(made.gender); render(); });
    const num = root.querySelector<HTMLInputElement>('#c-number');
    num?.addEventListener('change', () => { const n = Math.round(Number(num.value)); made.number = Number.isFinite(n) ? Math.max(1, Math.min(99, n)) : 10; num.value = String(made.number); });
    root.querySelectorAll<HTMLElement>('[data-pos]').forEach((b) => b.addEventListener('click', () => { made.position = b.dataset.pos as Position; render(); }));
    root.querySelectorAll<HTMLElement>('[data-gender]').forEach((b) => b.addEventListener('click', () => { made.gender = b.dataset.gender as Gender; render(); }));
    root.querySelectorAll<HTMLElement>('[data-skin]').forEach((b) => b.addEventListener('click', () => { made.skin = b.dataset.skin!; render(); }));
    root.querySelectorAll<HTMLElement>('[data-hairstyle]').forEach((b) => b.addEventListener('click', () => { made.hairStyle = b.dataset.hairstyle as HairStyle; render(); }));
    root.querySelectorAll<HTMLElement>('[data-hair]').forEach((b) => b.addEventListener('click', () => { made.hair = b.dataset.hair!; render(); }));
    root.querySelectorAll<HTMLElement>('[data-team]').forEach((b) => b.addEventListener('click', () => { teamChoice = b.dataset.team as TeamChoice; teamPicked = true; if (teamChoice !== 'club' && twist === 'town') twist = null; render(); }));
    root.querySelectorAll<HTMLElement>('[data-legacy]').forEach((b) => b.addEventListener('click', () => { legacyOn = b.dataset.legacy === '1'; render(); }));
    root.querySelectorAll<HTMLElement>('[data-relation]').forEach((b) => b.addEventListener('click', () => {
      relation = b.dataset.relation as LegacyRelation;
      if (relation !== 'cousin') { made.gender = relation === 'brother' ? 'boy' : 'girl'; if (genderOfName(made.name) && genderOfName(made.name) !== made.gender) made.name = randomPlayerName(made.gender); }
      render();
    }));
    root.querySelectorAll<HTMLElement>('[data-twist]').forEach((b) => b.addEventListener('click', () => { twist = (b.dataset.twist || null) as Twist | null; if (twist === 'town') { teamChoice = 'club'; teamPicked = true; } render(); }));
    root.querySelector('#c-reroll')?.addEventListener('click', () => { random = generateOpponent('U5', club.kit); render(); });
    root.querySelector<HTMLSelectElement>('#c-mine')?.addEventListener('change', (e) => { mineId = (e.target as HTMLSelectElement).value; render(); });
    root.querySelectorAll<HTMLElement>('[data-help]').forEach((b) => b.addEventListener('click', () => { help = b.dataset.help === '1'; render(); }));
    root.querySelectorAll<HTMLElement>('[data-len]').forEach((b) => b.addEventListener('click', () => { halfSeconds = Number(b.dataset.len); render(); }));
    root.querySelector('#c-go')?.addEventListener('click', async () => {
      const chosen = star();
      if (!chosen || !nameReady(chosen)) return;
      if (getCareer() && !(await askConfirm({ tone: 'warn', title: 'Start a new career?', body: 'Your current career goes into the Hall of Fame, with its Star, trophies and scrapbook.\n\nThe team stays in My Teams.', yes: 'Start new career', no: 'Keep my career' }))) return;
      updateSettings({ beginnerHelp: help, halfLengthSeconds: halfSeconds });
      const legacy = legacyOn && finished && oldTeam ? legacyAfter(finished, oldTeam, relation) : null;
      if (getCareer() && retireCareer()) recordCareer({ hall: getHall().length });
      const { career, team: you } = createCareer(team(), halfSeconds, { ...chosen, name: chosen.name.trim() }, legacy ? null : twist, legacy);
      saveTeam(you);
      setCareer(career);
      recordCareer({ started: true, legacy: legacy?.level });
      router.go({ name: 'career' });
    });
    restoreFocus(root, focused);
  };
  render();
}

