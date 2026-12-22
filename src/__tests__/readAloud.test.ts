import { describe, expect, it } from 'vitest';
import { listenButton, pickVoice, sayForm, speakable } from '../ui/readAloud';

const voice = (lang: string, localService = true, isDefault = false) => ({ lang, localService, default: isDefault });

describe('the Listen buttons', () => {
  it('say scores, shirt numbers and stars as words', () => {
    expect(speakable('Foxes beat Owls 3–0.')).toBe('Foxes beat Owls 3, nil.');
    expect(speakable('10–2')).toBe('10, 2');
    expect(speakable('⭐ Watch: Mia #9')).toBe('Watch: Mia number 9');
    expect(speakable('Speed ★★★☆☆')).toBe('Speed 3 stars');
    expect(speakable('★☆☆')).toBe('1 star');
    expect(speakable('Score 5 goals 2/5')).toBe('Score 5 goals 2 of 5');
    expect(speakable("Leo #7 (og) 3'")).toBe('Leo number 7 own goal minute 3');
    expect(speakable('Tier 3 · U7 Autumn')).toBe('Tier 3, Under 7s Autumn');
    expect(speakable('Foxes v Owls')).toBe('Foxes versus Owls');
    expect(speakable('Clean sweep! (+1 point)')).toBe('Clean sweep! plus 1 point');
  });

  it('leave out emoji, joined and flagged ones too, and keep the words round them', () => {
    expect(speakable('🔥 Rival day! Foxes take on Owls!')).toBe('Rival day! Foxes take on Owls!');
    expect(speakable('🎟️ Up 👨‍👩‍👧 we 👋🏽 go 🇬🇧')).toBe('Up we go');
    expect(speakable('🏆')).toBe('');
    expect(speakable("It's Zoë's well-earned rest")).toBe("It's Zoë's well-earned rest");
  });

  it('say form in words', () => {
    expect(sayForm('WDL')).toBe('Last 3 results: won, drew, lost');
    expect(sayForm('W')).toBe('Last result: won');
    expect(sayForm('')).toBe('');
  });

  it('only use a voice that lives on the device, British first', () => {
    const gb = voice('en-GB'), us = voice('en-US', true, true);
    expect(pickVoice([us, gb])).toBe(gb);
    expect(pickVoice([us, voice('en-GB', false)])).toBe(us);
    const android = voice('en_GB');
    expect(pickVoice([us, android])).toBe(android);
    expect(pickVoice([voice('en-GB', false, true), voice('fr-FR')])).toBeNull();
    expect(pickVoice([])).toBeNull();
  });

  it('escape what the button says it reads', () => {
    expect(listenButton('"><b>')).not.toContain('<b>');
  });
});
