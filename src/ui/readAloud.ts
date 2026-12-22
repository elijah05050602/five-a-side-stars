/**
 * The "👂 Listen" buttons: a card's words read out loud, for players who are still learning to read.
 *
 * Put `data-read` on a card and `listenButton('season goals')` inside it. One listener on the document
 * does the rest, so a card can be redrawn at any time. The voice is the device's own (the Web Speech
 * API), and only a voice that lives on the device is used: some browsers also offer online voices,
 * which would send what is read, children's names included, to a server. With no such English voice
 * the buttons stay hidden.
 *
 * What is read is what is on the card. `data-say="..."` on an element says something else instead
 * (or, when empty, skips it).
 */
import { getSettings } from '../data/storage';
import { music } from '../game/music';
import { esc } from './hud';

/** A little slower than normal speech, so a child can follow along. */
const RATE = 0.9;
/** A voice that has not started after this long (ms) is not going to. */
const START_WAIT = 5000;

const goalsWord = (n: string): string => (Number(n) === 0 ? 'nil' : n);

/** Written football as a commentator would say it: "🔥 Foxes 3–0 Owls · ★★☆" is "Foxes 3, nil Owls, 2 stars". */
export function speakable(text: string): string {
  return text
    .replace(/★+☆*|☆+/g, (s) => { const n = s.split('★').length - 1; return ` ${n} star${n === 1 ? '' : 's'} `; })
    .replace(/(\d+)\s*[–-]\s*(\d+)/g, (_, a: string, b: string) => `${goalsWord(a)}, ${goalsWord(b)}`)
    .replace(/(\d+)\/(\d+)/g, '$1 of $2')
    .replace(/#(\d+)/g, 'number $1')
    .replace(/\bU(\d{1,2})\b/g, 'Under $1s')
    .replace(/(\d+)'(?!\w)/g, 'minute $1')
    .replace(/➕/g, 'plus')
    .replace(/\+(\d)/g, 'plus $1')
    .replace(/×\s*(\d+)/g, 'times $1')
    .replace(/\(og\)/g, 'own goal')
    .replace(/\bpens\b/g, 'on penalties')
    .replace(/\b(v|VS)\b/g, 'versus')
    // Emoji (with their joiners, skin tones and variation marks) would be read as "party popper" and the like.
    .replace(/\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200d|\ufe0e|\ufe0f|\u20e3/gu, ' ')
    .replace(/[()]/g, ', ')
    .replace(/\s*·\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?:;])/g, '$1')
    .replace(/,(?:\s*,)+/g, ',')
    .replace(/,\s*([.!?:;])/g, '$1')
    .replace(/([.!?:;]),/g, '$1')
    .replace(/^[\s,.:;–-]+|[\s,:;–-]+$/g, '');
}

/** "WWL" as words, for the row of ticks and crosses. */
export function sayForm(form: string): string {
  if (!form) return '';
  return `Last ${form.length === 1 ? 'result' : `${form.length} results`}: ${[...form].map((r) => (r === 'W' ? 'won' : r === 'D' ? 'drew' : 'lost')).join(', ')}`;
}

type VoiceInfo = Pick<SpeechSynthesisVoice, 'lang' | 'localService' | 'default'>;

/** The voice to read with: English, on this device, British first. Null when there is none. */
export function pickVoice<V extends VoiceInfo>(voices: readonly V[]): V | null {
  // Android writes en_GB, everyone else en-GB.
  const lang = (v: V) => v.lang.toLowerCase().replace('_', '-');
  const local = voices.filter((v) => v.localService && /^en\b/.test(lang(v)));
  const british = local.filter((v) => lang(v).startsWith('en-gb'));
  return british.find((v) => v.default) ?? british[0] ?? local.find((v) => v.default) ?? local[0] ?? null;
}

/** The button for a card. `what` finishes "Listen to the ...", for screen readers: plain text, escaped here. */
export function listenButton(what: string): string {
  return `<button type="button" class="listen-btn" data-listen aria-label="${esc(`Listen to the ${what}`)}" aria-pressed="false">${LISTEN}</button>`;
}
const LISTEN = '<span aria-hidden="true">👂</span> Listen';
const STOP = '<span aria-hidden="true">⏹️</span> Stop';

interface Line { el: HTMLElement; text: string }

/** A card's words in reading order, one line for each block of text. Hidden parts are left out. */
function linesIn(card: HTMLElement): Line[] {
  const lines: Line[] = [];
  const add = (el: HTMLElement, raw: string) => {
    const text = speakable(raw);
    if (/[\p{L}\p{N}]/u.test(text)) lines.push({ el, text });
  };
  const walk = (el: HTMLElement) => {
    let run = '';
    const flush = () => { add(el, run); run = ''; };
    const visit = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) { run += node.textContent ?? ''; return; }
      if (!(node instanceof HTMLElement)) return; // badges and kits are SVG
      if (node.matches('[data-listen], [aria-hidden="true"], select, input')) return;
      if (node.tagName === 'BR') { flush(); return; }
      const display = getComputedStyle(node).display;
      if (display === 'none') return;
      if (node.dataset.say !== undefined) { flush(); add(node, node.dataset.say); return; }
      // A closed <details> only shows its summary.
      if (el instanceof HTMLDetailsElement && !el.open && node.tagName !== 'SUMMARY') return;
      // A skill shows only its emoji and stars; its name is in the tooltip.
      if (node.matches('.psc-skills > [title]')) { flush(); add(node, `${node.title}: ${node.textContent}`); return; }
      if (display.startsWith('inline')) { run += ' '; node.childNodes.forEach(visit); run += ' '; return; }
      flush();
      walk(node);
    };
    el.childNodes.forEach(visit);
    flush();
  };
  walk(card);
  return lines;
}

/** The part of the card to light up while a line is read: its whole row or paragraph, not one word of it. */
const rowOf = (el: HTMLElement, card: HTMLElement): HTMLElement | null => {
  const row = el.closest<HTMLElement>('li, p, h2, h3, h4, .gz-side, .card, .skill-row');
  if (row && row !== card && card.contains(row)) return row;
  return el === card ? null : el;
};

interface Reading { btn: HTMLElement; card: HTMLElement; lines: Line[]; at: number; lit: HTMLElement | null; timer: number; voice: SpeechSynthesisVoice; said: SpeechSynthesisUtterance | null }
let reading: Reading | null = null;

/** The button being read has gone: its card was redrawn, or the pop-up it is in has closed. */
const gone = (r: Reading): boolean => !r.btn.isConnected || !!r.btn.closest('dialog:not([open])');

/** Stop reading, and bring the music back. Safe to call at any time. */
export function stopReading(): void {
  const r = reading;
  if (!r) return;
  reading = null;
  window.clearTimeout(r.timer);
  r.lit?.classList.remove('is-read');
  r.btn.innerHTML = LISTEN;
  r.btn.setAttribute('aria-pressed', 'false');
  window.speechSynthesis.cancel();
  if (!document.body.classList.contains('in-match')) music.setQuiet(false);
}

function next(r: Reading): void {
  if (reading !== r) return; // stopped, or another card is being read
  window.clearTimeout(r.timer);
  r.lit?.classList.remove('is-read');
  const line = r.lines[r.at++];
  if (!line || gone(r)) { stopReading(); return; }
  r.lit = rowOf(line.el, r.card);
  r.lit?.classList.add('is-read');
  const u = new SpeechSynthesisUtterance(line.text);
  u.voice = r.voice;
  u.lang = r.voice.lang.replace('_', '-');
  u.rate = RATE;
  u.volume = Math.max(0.3, getSettings().voiceVolume);
  u.onstart = () => window.clearTimeout(r.timer);
  u.onend = () => next(r);
  u.onerror = () => { if (reading === r) stopReading(); };
  // Kept on the reading: Chrome can throw away an utterance nobody holds, and its onend with it.
  r.said = u;
  r.timer = window.setTimeout(() => { if (reading === r) stopReading(); }, START_WAIT);
  window.speechSynthesis.speak(u);
}

function start(btn: HTMLElement): void {
  stopReading();
  const card = btn.closest<HTMLElement>('[data-read]');
  const voice = pickVoice(window.speechSynthesis.getVoices());
  if (!card || !voice) return;
  const lines = linesIn(card);
  if (!lines.length) return;
  reading = { btn, card, lines, at: 0, lit: null, timer: 0, voice, said: null };
  btn.innerHTML = STOP;
  btn.setAttribute('aria-pressed', 'true');
  music.setQuiet(true);
  next(reading);
}

/** Show the buttons once the device has a voice for them, and listen for taps. Call once, when the game starts. */
export function initReadAloud(): void {
  if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') return;
  const synth = window.speechSynthesis;
  const ready = () => document.body.classList.toggle('can-listen', !!pickVoice(synth.getVoices()));
  ready();
  // Most browsers load their list of voices a moment later.
  synth.addEventListener?.('voiceschanged', ready);
  document.addEventListener('click', (e) => {
    const btn = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-listen]') : null;
    if (btn) { if (reading?.btn === btn) stopReading(); else start(btn); return; }
    // Any other tap may have redrawn the card.
    window.setTimeout(() => { if (reading && gone(reading)) stopReading(); }, 0);
  });
  // A pop-up closed with Esc or the Back button ("close" does not bubble, so it is caught on the way down).
  document.addEventListener('close', () => { if (reading && gone(reading)) stopReading(); }, true);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopReading(); });
  window.addEventListener('pagehide', stopReading);
}
