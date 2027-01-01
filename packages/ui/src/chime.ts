/** A sound, and on phones that can, a vibration, when something new needs somebody. Only while the page is open. */
import { useEffect, useRef } from 'react';

let audio: AudioContext | null = null;

/** Browsers stay silent until somebody has touched the page, and an iPhone needs this done in the touch itself. */
function wake() {
  if (typeof AudioContext === 'undefined') return;
  audio ??= new AudioContext();
  if (audio.state !== 'running') void audio.resume().catch(() => {});
}

export function chime(): void {
  try {
    // An iPhone does not have this for web pages.
    navigator.vibrate?.([200, 100, 200]);
  } catch {
    // Not allowed here.
  }
  if (audio?.state !== 'running') return;
  const from = audio.currentTime;
  [660, 880].forEach((pitch, i) => {
    if (!audio) return;
    const [tone, loud] = [audio.createOscillator(), audio.createGain()];
    const at = from + i * 0.18;
    tone.frequency.value = pitch;
    loud.gain.setValueAtTime(0.0001, at);
    loud.gain.exponentialRampToValueAtTime(0.25, at + 0.02);
    loud.gain.exponentialRampToValueAtTime(0.0001, at + 0.35);
    tone.connect(loud).connect(audio.destination);
    tone.start(at);
    tone.stop(at + 0.4);
  });
}

/** `calls` names what is waiting, or is `null` until that is known. What was there from the start makes no sound. */
export function useChime(calls: string[] | null, on: boolean): void {
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!on) return;
    document.addEventListener('pointerdown', wake);
    return () => document.removeEventListener('pointerdown', wake);
  }, [on]);
  const all = calls && JSON.stringify(calls);
  useEffect(() => {
    if (all === null) return;
    const now = JSON.parse(all) as string[];
    const before = known.current;
    known.current = new Set(now);
    if (on && before && now.some((c) => !before.has(c))) chime();
  }, [all, on]);
}
