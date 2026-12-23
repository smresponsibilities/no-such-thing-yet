// NSTY-106: procedural WebAudio foley synth (<15 KB, zero audio files).
// Maps collision events (materialA, materialB, impulse) to filtered noise bursts
// and pitch-bent oscillators. 80 ms per-entity cooldown, impulse floor, 12-voice cap,
// iOS Safari first-tap resume.
const MATERIAL_SOUND = {
    wood: { noise: 900, q: 1.2, tone: 180 },
    iron: { noise: 2400, q: 3.0, tone: 520 },
    steel: { noise: 2800, q: 3.2, tone: 640 },
    stone: { noise: 600, q: 0.9, tone: 110 },
    rubber: { noise: 420, q: 1.6, tone: 150 },
    organic: { noise: 700, q: 1.0, tone: 210 },
    fabric: { noise: 1200, q: 0.7, tone: 260 },
    glass: { noise: 4200, q: 5.0, tone: 1500 },
    liquid: { noise: 1800, q: 0.8, tone: 320 },
};
export function synthParamsFor(ev) {
    const a = MATERIAL_SOUND[ev.material_a ?? 'wood'] ?? MATERIAL_SOUND.wood;
    const b = MATERIAL_SOUND[ev.material_b ?? 'wood'] ?? MATERIAL_SOUND.wood;
    const impulse = Math.max(0, ev.impulse ?? 0);
    const energy = Math.max(0.2, Math.min(1, impulse / 40));
    return {
        noiseHz: Math.round((a.noise + b.noise) / 2),
        q: (a.q + b.q) / 2,
        toneHz: Math.round((a.tone + b.tone) / 2),
        durationMs: Math.round(45 + energy * 90),
        gain: Math.round((0.06 + energy * 0.24) * 1000) / 1000,
        pitchBendHz: Math.round(-((a.tone + b.tone) / 2) * 0.35),
    };
}
export class FoleySynth {
    maxVoices;
    cooldownMs;
    minImpulse;
    maxVoiceAgeMs;
    ctx = null;
    ctxFactory;
    voices = [];
    lastEntityAt = new Map();
    noiseCache = null;
    triggered = 0;
    skippedCooldown = 0;
    skippedFloor = 0;
    skippedVoices = 0;
    unlocked = false;
    nowFn;
    constructor(opts = {}, nowFn) {
        this.maxVoices = opts.maxVoices ?? 12;
        this.cooldownMs = opts.cooldownMs ?? 80;
        this.minImpulse = opts.minImpulse ?? 0.15;
        this.maxVoiceAgeMs = opts.maxVoiceAgeMs ?? 400;
        this.ctxFactory = opts.createContext;
        this.nowFn = nowFn ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    }
    /** Must be called from a user gesture on iOS Safari to unlock audio. */
    async unlock() {
        if (!this.ctx) {
            try {
                this.ctx = this.ctxFactory ? this.ctxFactory() : null;
            }
            catch {
                this.ctx = null;
            }
        }
        if (!this.ctx)
            return false;
        if (this.ctx.state === 'suspended' && this.ctx.resume) {
            try {
                await this.ctx.resume();
            }
            catch { /* ignored */ }
        }
        this.unlocked = true;
        return true;
    }
    attachContext(ctx) {
        this.ctx = ctx;
    }
    activeVoices(now) {
        this.voices = this.voices.filter((v) => now - v.startedAt < this.maxVoiceAgeMs);
        return this.voices;
    }
    noiseBuffer(ctx) {
        if (this.noiseCache)
            return this.noiseCache;
        const len = Math.floor((ctx.sampleRate ?? 44100) * 0.4);
        const buf = ctx.createBuffer(1, len, ctx.sampleRate ?? 44100);
        const data = buf.getChannelData(0);
        let seed = 0x1234567;
        for (let i = 0; i < len; i++) {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            data[i] = (seed / 2147483648 - 1) * 0.6;
        }
        this.noiseCache = data;
        return data;
    }
    /** Process a discrete collision event. Returns true when a voice was started. */
    handleEvent(ev, now = this.nowFn()) {
        if (ev.kind !== 'collision')
            return false;
        const impulse = ev.impulse ?? 0;
        if (impulse < this.minImpulse) {
            this.skippedFloor++;
            return false;
        }
        const a = ev.body_a ?? 0, b = ev.body_b ?? 0;
        const key = a <= b ? a * 100003 + b : b * 100003 + a;
        const last = this.lastEntityAt.get(key);
        if (last !== undefined && now - last < this.cooldownMs) {
            this.skippedCooldown++;
            return false;
        }
        const active = this.activeVoices(now);
        if (active.length >= this.maxVoices) {
            this.skippedVoices++;
            return false;
        }
        this.lastEntityAt.set(key, now);
        active.push({ startedAt: now, entity: key });
        this.voices = active;
        this.triggered++;
        if (this.ctx)
            this.synthesize(this.ctx, synthParamsFor(ev));
        return true;
    }
    handleEvents(events, now = this.nowFn()) {
        let n = 0;
        for (const e of events)
            if (this.handleEvent(e, now))
                n++;
        return n;
    }
    synthesize(ctx, p) {
        try {
            const t = ctx.currentTime;
            const dur = p.durationMs / 1000;
            // Filtered noise burst.
            const src = ctx.createBufferSource();
            const data = this.noiseBuffer(ctx);
            const buf = ctx.createBuffer(1, data.length, ctx.sampleRate ?? 44100);
            buf.getChannelData(0).set(data);
            src.buffer = buf;
            const filter = ctx.createBiquadFilter();
            filter.type = 'bandpass';
            filter.frequency.setValueAtTime(p.noiseHz, t);
            filter.Q.setValueAtTime(p.q, t);
            const gain = ctx.createGain();
            gain.gain.setValueAtTime(p.gain, t);
            gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
            src.connect(filter);
            filter.connect(gain);
            gain.connect(ctx.destination);
            src.start(t);
            src.stop(t + dur);
            // Pitch-bent tone for material identity.
            const osc = ctx.createOscillator();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(p.toneHz, t);
            osc.frequency.linearRampToValueAtTime(Math.max(40, p.toneHz + p.pitchBendHz), t + dur * 0.8);
            const og = ctx.createGain();
            og.gain.setValueAtTime(p.gain * 0.55, t);
            og.gain.exponentialRampToValueAtTime(0.0001, t + dur);
            osc.connect(og);
            og.connect(ctx.destination);
            osc.start(t);
            osc.stop(t + dur);
        }
        catch {
            // Audio must never break simulation/render.
        }
    }
    get activeVoiceCount() {
        return this.activeVoices(this.nowFn()).length;
    }
    get stats() {
        return {
            triggered: this.triggered,
            skippedCooldown: this.skippedCooldown,
            skippedFloor: this.skippedFloor,
            skippedVoices: this.skippedVoices,
            activeVoices: this.activeVoiceCount,
        };
    }
}
