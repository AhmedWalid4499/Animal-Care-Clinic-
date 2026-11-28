// Ring tones and the new-message sound, made with Web Audio (no sound files to ship or load).
let ctx: AudioContext | null = null;
function ac(): AudioContext | null {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}
function tone(freqs: number[], at: number, dur: number, gain = 0.06) {
  const c = ac();
  if (!c) return;
  const g = c.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(gain, at + 0.02);
  g.gain.setValueAtTime(gain, at + Math.max(0.03, dur - 0.06));
  g.gain.linearRampToValueAtTime(0, at + dur);
  g.connect(c.destination);
  for (const f of freqs) {
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.value = f;
    o.connect(g);
    o.start(at);
    o.stop(at + dur + 0.02);
  }
}

let loop: ReturnType<typeof setInterval> | null = null;
export function stopTones() {
  if (loop) clearInterval(loop);
  loop = null;
}
/** Someone is calling me: a soft rising three-note chime every 2 s. */
export function ringtone() {
  stopTones();
  const play = () => {
    const c = ac();
    if (!c) return;
    const t = c.currentTime + 0.02;
    tone([659.3], t, 0.16, 0.07);
    tone([830.6], t + 0.18, 0.16, 0.07);
    tone([987.8], t + 0.36, 0.34, 0.07);
  };
  play();
  loop = setInterval(play, 2000);
}
/** I am calling: the ringing tone (425 Hz, as on Egyptian phone lines) while the other side rings. */
export function ringback() {
  stopTones();
  const play = () => {
    const c = ac();
    if (c) tone([425], c.currentTime + 0.02, 1, 0.035);
  };
  play();
  loop = setInterval(play, 4000);
}
/** A new chat message. */
export function messageSound() {
  const c = ac();
  if (!c) return;
  const t = c.currentTime + 0.01;
  tone([880], t, 0.08, 0.04);
  tone([1318.5], t + 0.07, 0.12, 0.035);
}
/** The call ended. */
export function hangupSound() {
  const c = ac();
  if (!c) return;
  const t = c.currentTime + 0.01;
  tone([480], t, 0.14, 0.04);
  tone([360], t + 0.16, 0.2, 0.04);
}
