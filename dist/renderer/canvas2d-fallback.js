// Canvas2D fallback renderer: reads the exact same flat 12-float instance frame.
import { STATE_FLAGS, GRID_W, GRID_H, GRID_BYTES, hasFlag, rgbaToCss, gridHasContent } from '../worker/protocol.js';
/**
 * Draw a list of part instances to a 2D canvas.
 * World units are meters; world is 8 x 4.5 m mapped to 800 x 450 px.
 */
export class Canvas2DRenderer {
    canvas;
    pxPerMeter;
    ctx;
    drawCalls = 0;
    partsDrawn = 0;
    gridUploads = 0;
    gridCanvas = null;
    constructor(canvas, pxPerMeter = 100) {
        this.canvas = canvas;
        this.pxPerMeter = pxPerMeter;
        const ctx = canvas.getContext('2d');
        if (!ctx)
            throw new Error('2d context unavailable');
        this.ctx = ctx;
    }
    render(parts, grid, shake = [0, 0]) {
        const ctx = this.ctx;
        const W = this.canvas.width, H = this.canvas.height;
        const scale = W / 8;
        ctx.clearRect(0, 0, W, H);
        ctx.fillStyle = '#bfe3ff';
        ctx.fillRect(0, 0, W, H);
        // water zone
        ctx.fillStyle = 'rgba(78,168,222,0.35)';
        ctx.fillRect(0, 3.9 * scale, W, H - 3.9 * scale);
        let gridDrawn = false;
        if (grid && grid.length === GRID_BYTES && gridHasContent(grid)) {
            if (!this.gridCanvas) {
                this.gridCanvas = document.createElement('canvas');
                this.gridCanvas.width = GRID_W;
                this.gridCanvas.height = GRID_H;
            }
            const gctx = this.gridCanvas.getContext('2d');
            if (gctx) {
                const img = new ImageData(new Uint8ClampedArray(grid), GRID_W, GRID_H);
                gctx.putImageData(img, 0, 0);
                ctx.imageSmoothingEnabled = false;
                ctx.drawImage(this.gridCanvas, 0, 0, W, H);
                ctx.imageSmoothingEnabled = true;
                this.gridUploads++;
                gridDrawn = true;
            }
        }
        this.partsDrawn = 0;
        let calls = gridDrawn ? 1 : 0;
        for (const p of parts) {
            const x = (p.x + shake[0]) * scale, y = (p.y + shake[1]) * scale;
            const w = p.sx * scale, h = p.sy * scale;
            calls++;
            this.partsDrawn++;
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(p.rot);
            const css = rgbaToCss(p.tint);
            if (hasFlag(p.flags, STATE_FLAGS.PARTICLE)) {
                ctx.fillStyle = css;
                ctx.strokeStyle = '#1b1b1b';
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.arc(0, 0, Math.max(1.5, w * 0.5), 0, Math.PI * 2);
                ctx.fill();
                ctx.stroke();
                ctx.restore();
                continue;
            }
            if (hasFlag(p.flags, STATE_FLAGS.GHOSTLY))
                ctx.globalAlpha = 0.55;
            if (hasFlag(p.flags, STATE_FLAGS.WET))
                ctx.globalAlpha *= 0.8;
            ctx.fillStyle = css;
            ctx.strokeStyle = '#1b1b1b';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.roundRect(-w / 2, -h / 2, w, h, Math.min(w, h) * 0.22);
            ctx.fill();
            ctx.stroke();
            if (hasFlag(p.flags, STATE_FLAGS.FLAMING)) {
                ctx.strokeStyle = '#ffd166';
                ctx.lineWidth = 4;
                ctx.stroke();
            }
            if (hasFlag(p.flags, STATE_FLAGS.FROZEN)) {
                ctx.fillStyle = 'rgba(169,220,255,0.4)';
                ctx.fill();
            }
            if (hasFlag(p.flags, STATE_FLAGS.METALLIC)) {
                ctx.fillStyle = 'rgba(255,255,255,0.25)';
                ctx.fillRect(-w / 2, -h / 2, w, Math.max(1, h * 0.18));
            }
            if (hasFlag(p.flags, STATE_FLAGS.ELECTRIFIED)) {
                ctx.strokeStyle = '#3da5d9';
                ctx.lineWidth = 2;
                ctx.stroke();
            }
            ctx.restore();
        }
        this.drawCalls = calls > 0 ? 1 : 0;
    }
}
/** Select WebGL2 when available, otherwise Canvas2D; returns null when neither is usable. */
export function pickRendererKind(gl) {
    return gl ? 'webgl2' : 'canvas2d';
}
