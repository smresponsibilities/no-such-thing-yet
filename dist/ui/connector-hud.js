// 5-tool contraption HUD state + DOM toolbar (desktop + touch).
// Tools: Weld, Axle, Rope, Spring, Wire. Two-click or drag connects two bodies.
export const CONNECTOR_TOOLS = [
    { id: 'weld', label: 'Weld', hotkey: '1', hint: 'Rivet two bodies into one', rest: 0 },
    { id: 'pin-axle', label: 'Axle', hotkey: '2', hint: 'Hinge at the current spacing', rest: 0.5 },
    { id: 'rope', label: 'Rope', hotkey: '3', hint: 'Taut rope, slack when close', rest: 0.8 },
    { id: 'spring', label: 'Spring', hotkey: '4', hint: 'Bouncy coil spring', rest: 0.6 },
    { id: 'wire', label: 'Wire', hotkey: '5', hint: 'Conducts electricity, no force', rest: 0 },
];
/** Pick the nearest body within the magnet radius (world metres). Deterministic. */
export function snapToBody(bodies, x, y, magnet = 0.45) {
    let best = null;
    let bestD = Infinity;
    for (const b of bodies) {
        const dx = x - b.x;
        const dy = y - b.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d <= Math.max(b.radius, 0.05) + magnet && d < bestD) {
            bestD = d;
            best = { bodyId: b.id, snap: Math.max(0, Math.min(1, 1 - Math.max(0, d - b.radius) / magnet)) };
        }
    }
    return best;
}
/**
 * Pure two-click / drag connector draft state machine.
 * - `select(tool)` arms a tool (clicking the armed tool again disarms it).
 * - `click(hit)` sets the first anchor, the next `click(hit)` on a different body completes.
 * - `dragStart(hit)` / `dragEnd(hit)` support drag-to-connect with the same rules.
 */
export class ConnectorDraft {
    tool = null;
    first = null;
    toolMap = new Map(CONNECTOR_TOOLS.map((t) => [t.id, t]));
    select(tool) {
        if (tool === this.tool) {
            this.tool = null;
            this.first = null;
            return;
        }
        this.tool = tool;
        this.first = null;
    }
    selectByHotkey(key) {
        const t = CONNECTOR_TOOLS.find((x) => x.hotkey === key);
        if (!t)
            return false;
        this.select(t.id);
        return true;
    }
    cancel() {
        this.first = null;
    }
    dragStart(hit) {
        if (!this.tool)
            return;
        this.first = hit;
    }
    dragEnd(hit) {
        return this.click(hit);
    }
    click(hit) {
        if (!this.tool)
            return null;
        if (!this.first) {
            this.first = hit;
            return null;
        }
        if (this.first.id === hit.id) {
            // Clicking the same body again cancels the pending anchor.
            this.first = null;
            return null;
        }
        const tool = this.toolMap.get(this.tool);
        const connector = { kind: tool.id, a: this.first.id, b: hit.id, rest: tool.rest };
        this.first = null;
        return connector;
    }
    get armedLabel() {
        if (!this.tool)
            return 'Select a tool';
        const t = this.toolMap.get(this.tool);
        return this.first ? `${t.label}: pick second body` : `${t.label}: pick first body`;
    }
}
/** Mount a compact desktop + touch toolbar into `root`. Buttons are >= 44px tall. */
export function mountConnectorHud(root, opts) {
    const draft = new ConnectorDraft();
    root.innerHTML = '';
    root.setAttribute('role', 'toolbar');
    root.setAttribute('aria-label', 'Contraption connector tools');
    root.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:6px 8px;';
    const label = document.createElement('span');
    label.dataset.role = 'hud-status';
    label.style.cssText = 'font:12px/1.2 system-ui,sans-serif;opacity:.85;min-width:150px;';
    label.textContent = draft.armedLabel;
    const refresh = () => {
        label.textContent = draft.armedLabel;
        for (const btn of Array.from(root.querySelectorAll('button[data-tool]'))) {
            const b = btn;
            b.setAttribute('aria-pressed', String(b.dataset.tool === draft.tool));
            b.style.background = b.dataset.tool === draft.tool ? '#e9c46a' : '#23262f';
            b.style.color = b.dataset.tool === draft.tool ? '#15171c' : '#f4f4f4';
        }
    };
    for (const tool of CONNECTOR_TOOLS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.tool = tool.id;
        btn.textContent = `${tool.label} (${tool.hotkey})`;
        btn.title = tool.hint;
        btn.setAttribute('aria-pressed', 'false');
        btn.style.cssText = 'min-height:44px;min-width:64px;padding:0 12px;border-radius:10px;border:1px solid #3a3f4b;font:600 13px/1 system-ui,sans-serif;cursor:pointer;touch-action:manipulation;';
        btn.addEventListener('click', () => {
            draft.select(tool.id);
            refresh();
        });
        root.appendChild(btn);
    }
    const status = document.createElement('span');
    root.appendChild(status);
    status.appendChild(label);
    const onKey = (e) => {
        const target = e.target;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'))
            return;
        if (e.key === 'Escape') {
            draft.select(null);
            refresh();
            return;
        }
        if (draft.selectByHotkey(e.key))
            refresh();
    };
    window.addEventListener('keydown', onKey);
    const handlePointer = (e) => {
        if (!draft.tool || !opts.bodiesAt || !opts.toWorld)
            return;
        const w = opts.toWorld(e.clientX, e.clientY);
        const hit = snapToBody(opts.bodiesAt(w.x, w.y), w.x, w.y);
        if (!hit) {
            draft.cancel();
            refresh();
            opts.onError?.('No body under the pointer');
            return;
        }
        const bodies = opts.bodiesAt(w.x, w.y);
        const body = bodies.find((b) => b.id === hit.bodyId);
        if (!body)
            return;
        const placed = draft.click(body);
        refresh();
        if (placed)
            opts.onPlaced(placed);
    };
    const canvas = document.getElementById('stage') ?? document.querySelector('canvas');
    if (canvas) {
        canvas.addEventListener('pointerdown', handlePointer);
        canvas.style.touchAction = 'none';
    }
    refresh();
    return {
        draft,
        destroy: () => {
            window.removeEventListener('keydown', onKey);
            if (canvas)
                canvas.removeEventListener('pointerdown', handlePointer);
            root.innerHTML = '';
        },
    };
}
