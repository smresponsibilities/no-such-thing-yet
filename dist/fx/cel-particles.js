// Pure presentation cel-shaded impact dust, splash, spark particles & micro-shake.
// Driven by simulation events and part state flags; never touches simulation RNG or physics.
import { STATE_FLAGS } from '../worker/protocol.js';
export const MAX_CEL_PARTICLES = 160;
const PARTICLE_FLAG = STATE_FLAGS.PARTICLE;
export class CelFxSystem {
    particles = [];
    rngState = 0x9e3779b9;
    shakeMag = 0;
    shakeStep = 0;
    lastTick = 0;
    rand() {
        this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0;
        return this.rngState / 4294967296;
    }
    reset() {
        this.particles.length = 0;
        this.shakeMag = 0;
        this.shakeStep = 0;
        this.lastTick = 0;
    }
    spawnBurst(x, y, count, tint, speed, gravity, size, life) {
        for (let i = 0; i < count; i++) {
            if (this.particles.length >= MAX_CEL_PARTICLES)
                this.particles.shift();
            const ang = -Math.PI * (0.1 + this.rand() * 0.8);
            const spd = speed * (0.45 + this.rand() * 0.75);
            this.particles.push({
                x: x + (this.rand() - 0.5) * 0.14,
                y: y + (this.rand() - 0.5) * 0.10,
                vx: Math.cos(ang) * spd + (this.rand() - 0.5) * 0.4,
                vy: Math.sin(ang) * spd,
                size: size * (0.75 + this.rand() * 0.5),
                life,
                maxLife: life,
                gravity,
                tint,
            });
        }
    }
    addShake(amount) {
        if (!Number.isFinite(amount) || amount <= 0)
            return;
        this.shakeMag = Math.min(0.055, Math.max(this.shakeMag, amount));
    }
    stepFromSim(tick, events, parts) {
        const dtTicks = tick >= this.lastTick ? Math.min(6, Math.max(1, tick - this.lastTick)) : 1;
        if (tick < this.lastTick)
            this.reset();
        this.lastTick = tick;
        for (const ev of events) {
            if (ev.kind === 'collision') {
                const imp = typeof ev.impulse === 'number' ? ev.impulse : 0;
                if (imp > 0.6) {
                    const anchor = parts.length ? parts[(ev.seq ?? 0) % parts.length] : null;
                    const ax = anchor ? anchor.x : 4.0;
                    const ay = anchor ? anchor.y + (anchor.sy * 0.35) : 3.8;
                    const wet = ev.material_a === 'liquid' || ev.material_b === 'liquid';
                    const tint = wet ? 0x4ea8deff : 0xd9b382ff;
                    const count = Math.min(8, 2 + Math.floor(imp * 0.4));
                    this.spawnBurst(ax, ay, count, tint, 1.8 + Math.min(2.2, imp * 0.15), wet ? 4.8 : 2.2, 0.11, 18);
                    if (imp >= 3.0)
                        this.addShake(Math.min(0.05, imp * 0.0028));
                }
            }
            else if (ev.kind === 'ignition') {
                const anchor = parts.find((p) => (p.flags & STATE_FLAGS.FLAMING) !== 0) ?? parts[0];
                if (anchor)
                    this.spawnBurst(anchor.x, anchor.y, 6, 0xffd166ff, 2.2, -1.6, 0.12, 20);
            }
            else if (ev.kind === 'extinguish' || ev.kind === 'melt') {
                const anchor = parts.find((p) => (p.flags & STATE_FLAGS.WET) !== 0) ?? parts[0];
                if (anchor)
                    this.spawnBurst(anchor.x, anchor.y, 5, 0xd6f5f2ff, 1.6, -1.2, 0.12, 22);
            }
        }
        // Ambient cel sparks/splashes from active element flags (capped cheaply).
        if (parts.length > 0 && tick % 3 === 0) {
            let emitted = 0;
            for (let i = 0; i < parts.length && emitted < 3; i += Math.max(1, Math.floor(parts.length / 8))) {
                const p = parts[i];
                if ((p.flags & STATE_FLAGS.FLAMING) !== 0) {
                    this.spawnBurst(p.x, p.y - p.sy * 0.25, 1, 0xffd166ff, 1.2, -2.4, 0.09, 14);
                    emitted++;
                }
                else if ((p.flags & STATE_FLAGS.ELECTRIFIED) !== 0) {
                    this.spawnBurst(p.x, p.y, 1, 0x3da5d9ff, 2.4, 0.2, 0.08, 10);
                    emitted++;
                }
                else if ((p.flags & STATE_FLAGS.WET) !== 0 && p.y > 3.6) {
                    this.spawnBurst(p.x, p.y, 1, 0x4ea8deff, 1.1, 3.8, 0.08, 12);
                    emitted++;
                }
            }
        }
        const dt = (1 / 60) * dtTicks;
        for (let i = this.particles.length - 1; i >= 0; i--) {
            const p = this.particles[i];
            p.life -= dtTicks;
            if (p.life <= 0) {
                this.particles.splice(i, 1);
                continue;
            }
            p.vy += p.gravity * dt;
            p.vx *= 0.94;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
        }
        if (this.shakeMag > 0.0005) {
            this.shakeStep += dtTicks;
            this.shakeMag *= Math.pow(0.80, dtTicks);
            if (this.shakeMag <= 0.0005)
                this.shakeMag = 0;
        }
        else {
            this.shakeMag = 0;
        }
    }
    get shake() {
        if (this.shakeMag <= 0)
            return [0, 0];
        return [
            Math.sin(this.shakeStep * 2.7) * this.shakeMag,
            Math.cos(this.shakeStep * 3.5) * this.shakeMag * 0.75,
        ];
    }
    get count() {
        return this.particles.length;
    }
    toInstances() {
        if (!this.particles.length)
            return [];
        const out = new Array(this.particles.length);
        for (let i = 0; i < this.particles.length; i++) {
            const p = this.particles[i];
            const s = Math.max(0.02, p.size * (0.35 + 0.65 * (p.life / p.maxLife)));
            out[i] = {
                x: p.x,
                y: p.y,
                rot: 0,
                sx: s,
                sy: s,
                u0: 0,
                v0: 0,
                u1: 1,
                v1: 1,
                tint: p.tint,
                flags: PARTICLE_FLAG,
                z: 9,
            };
        }
        return out;
    }
}
