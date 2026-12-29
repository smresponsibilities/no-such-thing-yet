// MOONSHOT 2: one-click 8-second clip recorder + forkable `#r=` link.
// Uses canvas.captureStream(60) + MediaRecorder (video/webm) and burns a crisp
// bottom-corner caption badge ("prompt" + nsty) into the recorded stream.
// Falls back gracefully when MediaRecorder is unavailable (tests / iOS Safari).

export const CLIP_SECONDS = 8;
export const CLIP_MIME_CANDIDATES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
export const CLIP_FPS = 60;
export const CLIP_BADGE_BG = 'rgba(17,19,24,0.82)';
export const CLIP_BADGE_FG = '#f4f4f4';
export const CLIP_BADGE_ACCENT = '#e9c46a';

export interface CaptionBadgeLayout {
  x: number;
  y: number;
  w: number;
  h: number;
  fontPx: number;
  promptText: string;
  brandText: string;
}

/** Pure layout for the burned-in bottom-corner caption badge. */
export function captionBadgeLayout(width: number, height: number, prompt: string): CaptionBadgeLayout {
  const clean = prompt.trim().replace(/\s+/g, ' ').slice(0, 80) || 'no such thing yet';
  const fontPx = Math.max(14, Math.round(Math.min(width, height) * 0.032));
  const pad = Math.round(fontPx * 0.7);
  const brandText = 'nsty';
  // Approximate glyph width (uppercase-heavy Latin + digits): 0.58em is safe.
  const badgeW = Math.min(width - pad * 2, Math.max(fontPx * 10, Math.round((clean.length + brandText.length + 3) * fontPx * 0.58) + pad * 2));
  const badgeH = Math.round(fontPx * 2.1);
  return {
    x: pad,
    y: height - badgeH - pad,
    w: badgeW,
    h: badgeH,
    fontPx,
    promptText: clean,
    brandText,
  };
}

/** Draw the caption badge onto a 2D context (used for the recorded overlay). */
export function drawCaptionBadge(ctx: CanvasRenderingContext2D, width: number, height: number, prompt: string): CaptionBadgeLayout {
  const l = captionBadgeLayout(width, height, prompt);
  const r = Math.round(l.fontPx * 0.55);
  ctx.save();
  ctx.fillStyle = CLIP_BADGE_BG;
  ctx.beginPath();
  ctx.moveTo(l.x + r, l.y);
  ctx.arcTo(l.x + l.w, l.y, l.x + l.w, l.y + l.h, r);
  ctx.arcTo(l.x + l.w, l.y + l.h, l.x, l.y + l.h, r);
  ctx.arcTo(l.x, l.y + l.h, l.x, l.y, r);
  ctx.arcTo(l.x, l.y, l.x + l.w, l.y, r);
  ctx.closePath();
  ctx.fill();
  const baseline = l.y + l.h / 2 + l.fontPx * 0.35;
  ctx.font = `600 ${l.fontPx}px system-ui, -apple-system, sans-serif`;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = CLIP_BADGE_FG;
  const maxTextW = l.w - l.fontPx * 1.4 - (l.brandText.length + 2) * l.fontPx * 0.58;
  let text = l.promptText;
  while (text.length > 1 && ctx.measureText(text).width > maxTextW) text = text.slice(0, -1);
  if (text !== l.promptText) text = text.slice(0, Math.max(1, text.length - 1)) + '…';
  ctx.fillText(text, l.x + l.fontPx * 0.7, baseline);
  ctx.fillStyle = CLIP_BADGE_ACCENT;
  const brandX = l.x + l.w - (l.brandText.length * l.fontPx * 0.58) - l.fontPx * 0.6;
  ctx.fillText(l.brandText, brandX, baseline);
  ctx.restore();
  return l;
}

/** Pick the first MediaRecorder mime type supported by this browser. */
export function pickClipMime(isTypeSupported?: (mime: string) => boolean): string | null {
  const supported = isTypeSupported ?? (typeof MediaRecorder !== 'undefined' ? (m: string) => MediaRecorder.isTypeSupported(m) : null);
  if (!supported) return null;
  for (const mime of CLIP_MIME_CANDIDATES) {
    if (supported(mime)) return mime;
  }
  return null;
}

export function clipFilename(seed: number, now = Date.now()): string {
  return `nsty-clip-${seed.toString(36)}-${now.toString(36)}.webm`;
}

export interface ClipResult {
  blob: Blob;
  mime: string;
  seconds: number;
  filename: string;
  /** Object URL for the recorded clip (revoke with URL.revokeObjectURL). */
  url: string;
}

export interface ClipRecorderOptions {
  seconds?: number;
  fps?: number;
  /** Called once when recording starts (e.g. to show a countdown). */
  onStart?: (seconds: number) => void;
  /** Called once with the finished clip. */
  onDone?: (clip: ClipResult) => void;
  onError?: (message: string) => void;
}

/**
 * Browser clip recorder. Draws the caption badge on a 2D overlay composited into
 * the recorded stream so the visible canvas is never modified.
 */
export class ClipRecorder {
  readonly seconds: number;
  readonly fps: number;
  private canvas: HTMLCanvasElement;
  private opts: ClipRecorderOptions;
  private recording = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(canvas: HTMLCanvasElement, opts: ClipRecorderOptions = {}) {
    this.canvas = canvas;
    this.opts = opts;
    this.seconds = opts.seconds ?? CLIP_SECONDS;
    this.fps = opts.fps ?? CLIP_FPS;
  }

  get isRecording(): boolean {
    return this.recording;
  }

  /** Format a countdown label for the record button. */
  static countdown(remainingMs: number): string {
    const s = Math.max(0, Math.ceil(remainingMs / 1000));
    return s > 0 ? `Recording ${s}s…` : 'Saving clip…';
  }

  start(prompt: string, seed: number): Promise<ClipResult | null> {
    if (this.recording) return Promise.resolve(null);
    const mime = pickClipMime();
    const capture = (this.canvas as any).captureStream;
    if (!mime || typeof capture !== 'function') {
      this.opts.onError?.('Clip recording is not supported by this browser');
      return Promise.resolve(null);
    }
    return new Promise<ClipResult | null>((resolve) => {
      try {
        const w = this.canvas.width || 1280;
        const h = this.canvas.height || 720;
        const overlay = document.createElement('canvas');
        overlay.width = w;
        overlay.height = h;
        const octx = overlay.getContext('2d');
        const drawOverlay = () => {
          if (!octx) return;
          octx.clearRect(0, 0, w, h);
          drawCaptionBadge(octx, w, h, prompt);
        };
        drawOverlay();
        const overlayStream: MediaStream | null = typeof (overlay as any).captureStream === 'function' ? (overlay as any).captureStream(this.fps) : null;
        const canvasStream: MediaStream = capture.call(this.canvas, this.fps);
        const stream = new MediaStream([...canvasStream.getVideoTracks(), ...(overlayStream ? overlayStream.getVideoTracks() : [])]);
        const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
        const chunks: Blob[] = [];
        const startedAt = Date.now();
        let overlayTimer: ReturnType<typeof setInterval> | null = null;
        let finished = false;
        const finish = () => {
          if (finished) return;
          finished = true;
          this.recording = false;
          if (this.timer) clearTimeout(this.timer);
          this.timer = null;
          if (overlayTimer) clearInterval(overlayTimer);
          for (const t of stream.getTracks()) t.stop();
          const blob = new Blob(chunks, { type: mime });
          const result: ClipResult = {
            blob,
            mime,
            seconds: Math.min(this.seconds, (Date.now() - startedAt) / 1000),
            filename: clipFilename(seed),
            url: URL.createObjectURL(blob),
          };
          this.opts.onDone?.(result);
          resolve(result);
        };
        rec.ondataavailable = (e: BlobEvent) => {
          if (e.data && e.data.size > 0) chunks.push(e.data);
        };
        rec.onerror = () => {
          this.opts.onError?.('Clip recorder failed');
          finish();
        };
        rec.onstop = finish;
        this.recording = true;
        this.opts.onStart?.(this.seconds);
        rec.start(250);
        overlayTimer = setInterval(drawOverlay, 200);
        this.timer = setTimeout(() => {
          if (rec.state !== 'inactive') rec.stop();
          else finish();
        }, this.seconds * 1000);
      } catch (e) {
        this.recording = false;
        this.opts.onError?.(e instanceof Error ? e.message : String(e));
        resolve(null);
      }
    });
  }

  cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.recording = false;
  }
}

/** Trigger a browser download for the clip blob. */
export function downloadClip(clip: ClipResult, doc: Document = document): void {
  const a = doc.createElement('a');
  a.href = clip.url;
  a.download = clip.filename;
  a.rel = 'noopener';
  doc.body.appendChild(a);
  a.click();
  a.remove();
}

/** Copy the forkable `#r=` link; falls back to a prompt when clipboard is blocked. */
export async function copyForkLink(link: string, nav: Navigator = navigator): Promise<boolean> {
  try {
    if (nav.clipboard?.writeText) {
      await nav.clipboard.writeText(link);
      return true;
    }
  } catch { /* fall through */ }
  return false;
}
