import { getProgress, type DailyNote } from '../../data/progress';
import { dailyFor, dayKey } from '../../data/daily';
import { esc } from '../hud';
import type { Router } from '../screens';

const today = () => dailyFor(getProgress().daily, new Date());

/** "2 of 5" and a bar, for a challenge that takes more than one. */
const howFar = (progress: number, target: number): string =>
  target > 1 ? `<span class="daily-far"><span class="mini-bar" aria-hidden="true"><i style="width:${Math.round((progress / target) * 100)}%"></i></span>${progress} of ${target}</span>` : '';

/** Today's challenge, on the lobby. */
export function dailyStrip(): string {
  const { def, state } = today();
  return `<button class="daily ${state.done ? 'is-done' : ''}" id="m-daily">
            <span class="portal-icon">${state.done ? def.emoji : '📅'}</span>
            <span class="portal-text"><small>Today's challenge</small><strong>${esc(def.text)}</strong>${state.done ? `<span>You won the ${esc(def.sticker)} sticker! New challenge tomorrow.</span>` : howFar(state.progress, def.target) || '<span>Do it to win a sticker</span>'}</span>
            <span class="daily-go">${state.done ? '✅ Done!' : 'Play ▶'}</span>
          </button>`;
}

/** Make the lobby's challenge work. Returns the clean-up for when the lobby goes. */
export function wireDaily(root: HTMLElement, router: Router): () => void {
  const shown = dayKey(new Date());
  root.querySelector('#m-daily')?.addEventListener('click', () => {
    const { def, state } = today();
    router.go(state.done ? { name: 'album' } : { name: 'setup', mode: def.mode });
  });
  // A tablet left on the lobby overnight wakes up to the new day's challenge.
  const onWake = () => { if (!document.hidden && dayKey(new Date()) !== shown) router.go({ name: 'menu' }); };
  document.addEventListener('visibilitychange', onWake);
  return () => document.removeEventListener('visibilitychange', onWake);
}

/** How a match moved today's challenge on, on the results screen. */
export function dailyNoteHtml(n: DailyNote): string {
  return `<div class="star-note daily-note"><h3>📅 ${n.done ? 'Daily challenge done!' : "Today's challenge"}</h3><p>${esc(n.text)} ${n.done ? '✅' : howFar(n.progress, n.target)}</p>${n.done ? '' : '<p class="muted small">Have another go any time today.</p>'}</div>`;
}
