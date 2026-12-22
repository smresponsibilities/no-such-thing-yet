export const DEFAULT_WORLD = { gravity: 900, temperatureC: 20, wind: 0, airDensity: 1, oxygen: 1 };
export const OBJECTS = {
    wood: { emoji: '🪵', mass: 2, flammable: true }, crate: { emoji: '📦', mass: 2, flammable: true }, stone: { emoji: '🪨', mass: 5 },
    'rubber ball': { emoji: '🔴', mass: 1, buoyant: true }, anvil: { emoji: '⚒️', mass: 12, magnetic: true }, 'iron ball': { emoji: '⚫', mass: 9, magnetic: true },
    balloon: { emoji: '🎈', mass: .2, buoyant: true, flammable: true }, rope: { emoji: '🪢', mass: .5, flammable: true }, ladder: { emoji: '🪜', mass: 3, flammable: true },
    'bridge plank': { emoji: '🟫', mass: 4, flammable: true }, magnet: { emoji: '🧲', mass: 4 }, fire: { emoji: '🔥', mass: .1, heat: 1 },
    water: { emoji: '💧', mass: 1, liquid: true, buoyant: true }, ice: { emoji: '🧊', mass: 2, buoyant: true }, rain: { emoji: '🌧️', mass: .5, liquid: true },
    chai: { emoji: '☕', mass: 1, liquid: true }, tree: { emoji: '🌳', mass: 6, flammable: true }, fan: { emoji: '🌀', mass: 3 },
    cat: { emoji: '🐱', mass: 3 }, duck: { emoji: '🦆', mass: 2, buoyant: true }
};
export const ADJECTIVES = {
    giant: t => { t.size *= 2; t.mass *= 3; }, tiny: t => { t.size *= .5; t.mass *= .4; }, flaming: t => { t.heat = 1; t.flammable = true; },
    heavy: t => { t.mass *= 4; t.buoyant = false; }, flying: t => { t.buoyant = true; t.mass *= .3; }
};
export function hash(s) { let h = 2166136261; for (const c of s)
    h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; return h; }
export function rng(seed) { let a = seed >>> 0; return () => ((a = Math.imul(a, 1664525) + 1013904223) >>> 0) / 4294967296; }
export class World {
    objs = [];
    queue = [];
    next = 1;
    rand;
    W = 800;
    H = 450;
    waterY = 390;
    static CAP = 300;
    config;
    constructor(seed = 42, config = DEFAULT_WORLD) { this.rand = rng(seed); this.config = config; }
    requestSpawn(prompt) { if (this.queue.length < 600)
        this.queue.push(prompt); }
    spawn(prompt, x, y) {
        if (this.objs.length >= World.CAP) {
            const old = this.objs.find(o => Math.abs(o.vx) + Math.abs(o.vy) < 1) ?? this.objs[0];
            this.objs = this.objs.filter(o => o !== old);
        }
        const words = prompt.toLowerCase().trim().split(/\s+/).filter(Boolean);
        const adjs = words.filter(w => w in ADJECTIVES);
        const rest = words.filter(w => !(w in ADJECTIVES));
        let key = rest.join(' ');
        if (!(key in OBJECTS))
            key = rest.find(w => w in OBJECTS) ?? key;
        const known = key in OBJECTS;
        const base = OBJECTS[key];
        const h = hash(key || 'thing');
        const traits = { mass: base?.mass ?? 1 + (h % 5), size: 1, flammable: !!base?.flammable, magnetic: !!base?.magnetic, buoyant: !!base?.buoyant, liquid: !!base?.liquid, heat: base?.heat ?? 0 };
        adjs.forEach(a => ADJECTIVES[a](traits));
        traits.mass = Math.max(.05, Math.min(100, traits.mass));
        traits.size = Math.max(.25, Math.min(4, traits.size));
        const o = { id: this.next++, word: key, label: (known ? key : key + ' (unknown)'), x: x ?? 100 + this.rand() * 600, y: y ?? 60 + this.rand() * 80, vx: 0, vy: 0, r: 22 * traits.size, traits, burning: traits.heat > 0 ? 999 : 0, unknown: !known };
        this.objs.push(o);
        return o;
    }
    step(dt = 1 / 60) {
        for (let i = 0; i < 6 && this.queue.length; i++)
            this.spawn(this.queue.shift());
        this.objs = this.objs.filter(o => Number.isFinite(o.x + o.y + o.vx + o.vy));
        for (const o of this.objs) {
            o.vx = Math.max(-1200, Math.min(1200, o.vx));
            o.vy = Math.max(-1200, Math.min(1200, o.vy));
        }
        for (const o of this.objs) {
            o.vy += this.config.gravity * dt * (this.config.airDensity) * (o.traits.buoyant && o.y > this.waterY ? -0.6 : 1);
            if (o.traits.buoyant && o.word === 'balloon')
                o.vy -= 500 * dt;
            o.vx += this.config.wind * dt;
            if (o.word === 'fan')
                for (const p of this.objs)
                    if (p !== o)
                        p.vx += 120 * dt;
            for (const p of this.objs) {
                if (p === o)
                    continue;
                if (o.word === 'magnet' && p.traits.magnetic) {
                    const dx = o.x - p.x, dy = o.y - p.y, d = Math.max(40, Math.hypot(dx, dy));
                    p.vx += dx / d * 300 * dt;
                    p.vy += dy / d * 300 * dt;
                }
                const dx = p.x - o.x, dy = p.y - o.y, d = Math.hypot(dx, dy), min = o.r + p.r;
                if (d > 0 && d < min) {
                    const push = (min - d) / 2, nx = dx / d, ny = dy / d;
                    o.x -= nx * push;
                    o.y -= ny * push;
                    p.x += nx * push;
                    p.y += ny * push;
                    if (o.burning > 0 && p.traits.flammable && this.config.oxygen > 0.2)
                        p.burning = Math.max(p.burning, 180);
                    if ((o.traits.liquid || o.word === 'water' || o.word === 'rain') && p.burning > 0 && p.word !== 'fire')
                        p.burning = 0;
                }
            }
            o.vx = Math.max(-1200, Math.min(1200, o.vx));
            o.vy = Math.max(-1200, Math.min(1200, o.vy));
            if (!Number.isFinite(o.x + o.y + o.vx + o.vy))
                continue;
            o.x += o.vx * dt;
            o.y += o.vy * dt;
            o.vx *= .99;
            if (o.y > this.H - o.r) {
                o.y = this.H - o.r;
                o.vy *= -.35;
                o.vx *= .8;
            }
            if (o.x < o.r) {
                o.x = o.r;
                o.vx *= -.5;
            }
            if (o.x > this.W - o.r) {
                o.x = this.W - o.r;
                o.vx *= -.5;
            }
            if (o.y < o.r) {
                o.y = o.r;
                o.vy *= -.3;
            }
            if (o.burning > 0 && o.burning < 900)
                o.burning--;
        }
        this.objs = this.objs.filter(o => !(o.burning === 0 && o.traits.flammable && o.word !== 'fire' && o.traits.heat === 0 && false));
    }
}
