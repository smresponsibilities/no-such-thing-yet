// NSTY-503: lazy-loaded 8-second watermarked clip recorder with WebM/MP4/PNG fallback.
// Imported dynamically from main.ts on button click so it never contributes to the boot payload.

export const RECORDER_DURATION_MS = 8000;
export const RECORDER_FPS = 30;
export const WATERMARK_TEXT = 'No Such Thing Yet';
export const MIME_CANDIDATES = [
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
  'video/mp4',
] as const;

export type ClipKind = 'video' | 'image';

export interface ClipResult {
  kind: ClipKind;
  blob: Blob;
  filename: string;
  mimeType: string;
  bytes: number;
  frames: number;
  durationMs: number;
  avgFrameMs: number;
  tracksActive: number;
  tracksReleased: boolean;
  watermark: string;
  fallbackReason?: string;
}

export interface RecordClipOptions {
  durationMs?: number;
  fps?: number;
  watermark?: string;
}

/** Pick the first supported MediaRecorder container in priority order. */
export function pickMimeType(isSupported: (mime: string) => boolean): string | null {
  for (const mime of MIME_CANDIDATES) {
    try {
      if (isSupported(mime)) return mime;
    } catch {
      /* keep probing */
    }
  }
  return null;
}

/** File extension for a chosen recorder MIME type. */
export function clipExtension(mimeType: string): 'webm' | 'mp4' {
  return mimeType.toLowerCase().includes('mp4') ? 'mp4' : 'webm';
}

/** Draw the bottom-corner `No Such Thing Yet` watermark onto a 2D canvas context. */
export function drawWatermark(ctx: CanvasRenderingContext2D, width: number, height: number, text = WATERMARK_TEXT): void {
  const fontSize = Math.max(14, Math.round(height * 0.038));
  const padX = Math.round(fontSize * 0.6);
  const padY = Math.round(fontSize * 0.35);
  const margin = Math.round(Math.min(width, height) * 0.025);
  ctx.save();
  ctx.font = `600 ${fontSize}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.textBaseline = 'middle';
  const textW = ctx.measureText(text).width;
  const boxW = textW + padX * 2;
  const boxH = fontSize + padY * 2;
  const x = width - boxW - margin;
  const y = height - boxH - margin;
  const r = Math.round(boxH * 0.28);
  ctx.fillStyle = 'rgba(10,14,20,0.72)';
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + boxW - r, y);
  ctx.quadraticCurveTo(x + boxW, y, x + boxW, y + r);
  ctx.lineTo(x + boxW, y + boxH - r);
  ctx.quadraticCurveTo(x + boxW, y + boxH, x + boxW - r, y + boxH);
  ctx.lineTo(x + r, y + boxH);
  ctx.quadraticCurveTo(x, y + boxH, x, y + boxH - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, x + padX, y + boxH / 2);
  ctx.restore();
}

function makeComposite(source: HTMLCanvasElement): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  const width = Math.max(1, source.width || 800);
  const height = Math.max(1, source.height || 450);
  const composite = document.createElement('canvas');
  composite.width = width;
  composite.height = height;
  const ctx = composite.getContext('2d');
  if (!ctx) return null;
  return { canvas: composite, ctx };
}

async function snapshotPng(
  source: HTMLCanvasElement,
  watermark: string,
  fallbackReason?: string,
  startedAt = performance.now(),
): Promise<ClipResult> {
  const comp = makeComposite(source);
  if (!comp) throw new Error('2D canvas unavailable for PNG fallback');
  const { ctx } = comp;
  ctx.drawImage(source, 0, 0, comp.canvas.width, comp.canvas.height);
  drawWatermark(ctx, comp.canvas.width, comp.canvas.height, watermark);
  const blob = await new Promise<Blob | null>((resolve) => {
    try {
      comp.canvas.toBlob((b) => resolve(b), 'image/png');
    } catch {
      resolve(null);
    }
  });
  if (!blob || blob.size === 0) throw new Error('PNG snapshot fallback failed');
  return {
    kind: 'image',
    blob,
    filename: 'no-such-thing-yet-clip.png',
    mimeType: 'image/png',
    bytes: blob.size,
    frames: 1,
    durationMs: Math.round(performance.now() - startedAt),
    avgFrameMs: 0,
    tracksActive: 0,
    tracksReleased: true,
    watermark,
    ...(fallbackReason ? { fallbackReason } : {}),
  };
}

/**
 * Record up to `durationMs` (default 8000 ms) of the game canvas with the brand watermark.
 * Auto-stops, releases every stream track, and falls back to a watermarked PNG when
 * captureStream / MediaRecorder / the selected container is unavailable or fails.
 */
export async function recordClip(source: HTMLCanvasElement, options: RecordClipOptions = {}): Promise<ClipResult> {
  const durationMs = Math.max(100, Math.round(options.durationMs ?? RECORDER_DURATION_MS));
  const fps = Math.max(1, Math.min(60, Math.round(options.fps ?? RECORDER_FPS)));
  const watermark = options.watermark ?? WATERMARK_TEXT;
  const startedAt = performance.now();
  const comp = makeComposite(source);
  const captureStreamFn = (comp?.canvas as any)?.captureStream;
  const hasRecorder = typeof (globalThis as any).MediaRecorder === 'function';
  const RecorderCtor = (globalThis as any).MediaRecorder as typeof MediaRecorder | undefined;
  const mimeType = hasRecorder && comp
    ? pickMimeType((m) => RecorderCtor!.isTypeSupported(m))
    : null;
  if (!comp || typeof captureStreamFn !== 'function' || !hasRecorder || !mimeType) {
    const reason = !comp
      ? 'canvas 2d unavailable'
      : typeof captureStreamFn !== 'function'
        ? 'captureStream unavailable'
        : !hasRecorder
          ? 'MediaRecorder unavailable'
          : 'no supported media container';
    return snapshotPng(source, watermark, reason, startedAt);
  }

  const { ctx, canvas: composite } = comp;
  let drawMs = 0;
  let frames = 0;
  const drawFrame = () => {
    const t0 = performance.now();
    ctx.drawImage(source, 0, 0, composite.width, composite.height);
    drawWatermark(ctx, composite.width, composite.height, watermark);
    drawMs += performance.now() - t0;
    frames++;
  };

  let stream: MediaStream | null = null;
  try {
    drawFrame();
    stream = captureStreamFn.call(composite, fps) as MediaStream;
    const recorder = new RecorderCtor!(stream, { mimeType, videoBitsPerSecond: 2_500_000 });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (ev: BlobEvent) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
      recorder.onerror = () => resolve();
    });
    recorder.start(100);
    const drawTimer = setInterval(drawFrame, 1000 / fps);
    const elapsed = performance.now() - startedAt;
    const stopAfter = Math.max(0, durationMs - elapsed);
    await new Promise<void>((resolve) => {
      setTimeout(() => {
        clearInterval(drawTimer);
        drawFrame();
        try {
          if (recorder.state !== 'inactive') recorder.stop();
        } catch {
          /* onstop may already have fired */
        }
        resolve();
      }, stopAfter);
    });
    await stopped;
    const blob = new Blob(chunks, { type: mimeType });
    const tracks = stream.getTracks();
    for (const t of tracks) {
      try { t.stop(); } catch { /* already ended */ }
    }
    const tracksActive = tracks.filter((t) => t.readyState === 'live').length;
    const duration = Math.round(performance.now() - startedAt);
    if (!blob.size) {
      return snapshotPng(source, watermark, 'empty MediaRecorder output', startedAt);
    }
    return {
      kind: 'video',
      blob,
      filename: `no-such-thing-yet-clip.${clipExtension(mimeType)}`,
      mimeType,
      bytes: blob.size,
      frames,
      durationMs: duration,
      avgFrameMs: frames ? Math.round((drawMs / frames) * 1000) / 1000 : 0,
      tracksActive,
      tracksReleased: tracksActive === 0,
      watermark,
    };
  } catch (e) {
    if (stream) {
      for (const t of stream.getTracks()) {
        try { t.stop(); } catch { /* ignore */ }
      }
    }
    return snapshotPng(source, watermark, e instanceof Error ? e.message : String(e), startedAt);
  }
}

/** Trigger a browser download for a recorded blob. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
