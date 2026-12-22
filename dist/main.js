import { World, OBJECTS } from './core.js';
const canvas = document.getElementById('game'), ctx = canvas.getContext('2d');
const input = document.getElementById('prompt'), status = document.getElementById('status');
let world = new World(42), drag = null, last = performance.now(), acc = 0;
window.__nsty = { get world() { return world; }, step(n) { for (let i = 0; i < n; i++)
        world.step(); } };
function spawn() { const v = input.value.trim(); if (!v)
    return; world.requestSpawn(v); status.textContent = 'Queued ' + v; input.value = ''; }
document.getElementById('spawn').addEventListener('click', spawn);
input.addEventListener('keydown', e => { if (e.key === 'Enter')
    spawn(); });
document.getElementById('clear').addEventListener('click', () => { world = new World(42); status.textContent = 'Cleared'; });
function pos(e) { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * canvas.width / r.width, y: (e.clientY - r.top) * canvas.height / r.height }; }
canvas.addEventListener('pointerdown', e => { const p = pos(e); drag = [...world.objs].reverse().find(o => Math.hypot(o.x - p.x, o.y - p.y) < o.r + 8); if (drag)
    canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', e => { if (!drag)
    return; const p = pos(e); drag.vx = (p.x - drag.x) * 8; drag.vy = (p.y - drag.y) * 8; drag.x = p.x; drag.y = p.y; drag.moved = true; });
canvas.addEventListener('pointerup', () => drag = null);
function frame(now) {
    acc += Math.min(100, now - last);
    last = now;
    while (acc >= 1000 / 60) {
        world.step();
        acc -= 1000 / 60;
    }
    ctx.clearRect(0, 0, 800, 450);
    ctx.fillStyle = '#bfe3ff';
    ctx.fillRect(0, 390, 800, 60);
    for (const o of world.objs) {
        ctx.beginPath();
        ctx.arc(o.x, o.y, o.r, 0, 7);
        ctx.fillStyle = o.burning > 0 ? '#ffb347' : o.unknown ? '#d8b4fe' : '#fff';
        ctx.fill();
        ctx.strokeStyle = '#333';
        ctx.stroke();
        ctx.font = `${Math.max(18, o.r)}px serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(OBJECTS[o.wordId]?.emoji ?? '❓', o.x, o.y);
        ctx.font = '11px sans-serif';
        ctx.fillStyle = '#222';
        ctx.fillText(o.label, o.x, o.y + o.r + 10);
    }
    requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
