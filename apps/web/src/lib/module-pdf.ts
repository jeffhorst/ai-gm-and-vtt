import type { ModuleAsset } from '@aigm/domain';
import { GlobalWorkerOptions, OPS, type PDFPageProxy, getDocument } from 'pdfjs-dist';
import { detectSquareGridFromImageData } from './grid-detect.js';
import { extractText, pageText } from './module-text.js';

GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).href;

function surface(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas unavailable.');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  return ctx;
}

function candidate(
  ctx: CanvasRenderingContext2D,
  source: string,
  page: number,
  title: string,
): ModuleAsset {
  const { width, height } = ctx.canvas;
  const { cellSizePx, offsetX, offsetY } = detectSquareGridFromImageData(
    ctx.getImageData(0, 0, width, height).data,
    width,
    height,
  );
  return {
    kind: 'map',
    source,
    page,
    title,
    text: '',
    map: {
      width,
      height,
      checked: false,
      jpeg: ctx.canvas.toDataURL('image/jpeg', 0.92).slice('data:image/jpeg;base64,'.length),
      grid: {
        cellSizePx,
        offsetX,
        offsetY,
        type: 'square',
        feetPerCell: 5,
        diagonalRule: '5-10-5',
        opacity: 0.25,
        color: '#ffffff',
        visible: true,
      },
    },
  };
}

// Image XObjects omit separate GM key text and vector overlays. Baked-in labels still need review.
async function images(page: PDFPageProxy, source: string, seen: Set<string>) {
  const list = await page.getOperatorList();
  const found: ModuleAsset[] = [];
  for (const [i, op] of list.fnArray.entries()) {
    if (op !== OPS.paintImageXObject) continue;
    const [id, w, h] = list.argsArray[i] as [string, number, number];
    if (Math.min(w, h) < 300 || seen.has(id)) continue;
    const objects = id.startsWith('g_') ? page.commonObjs : page.objs;
    const image = await new Promise<{
      bitmap?: ImageBitmap;
      data?: Uint8Array;
      width: number;
      height: number;
    } | null>((resolve) => objects.get(id, resolve));
    if (!image) continue;
    const { width, height } = image;
    const scale = Math.min(1, 2800 / Math.max(width, height));
    const ctx = surface(Math.round(width * scale), Math.round(height * scale));
    if (image.bitmap) ctx.drawImage(image.bitmap, 0, 0, ctx.canvas.width, ctx.canvas.height);
    else if (image.data) {
      const channels = image.data.length / (width * height);
      if (channels !== 3 && channels !== 4) continue;
      const raw = surface(width, height);
      const pixels = raw.createImageData(width, height);
      for (let j = 0, k = 0; j < pixels.data.length; j += 4, k += channels) {
        pixels.data[j] = image.data[k] ?? 0;
        pixels.data[j + 1] = image.data[k + 1] ?? 0;
        pixels.data[j + 2] = image.data[k + 2] ?? 0;
        pixels.data[j + 3] = channels === 4 ? (image.data[k + 3] ?? 0) : 255;
      }
      raw.putImageData(pixels, 0, 0);
      ctx.drawImage(raw.canvas, 0, 0, ctx.canvas.width, ctx.canvas.height);
    } else continue;
    seen.add(id);
    found.push(
      candidate(ctx, source, page.pageNumber, `Image ${page.pageNumber}.${found.length + 1}`),
    );
  }
  return found;
}

export async function readPdf(
  file: File,
  progress: (message: string) => void,
  renderPage?: number,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  if (file.size > 256 * 1024 * 1024) throw new Error('PDF exceeds the 256 MiB input limit.');
  const data = await file.arrayBuffer();
  signal?.throwIfAborted();
  const task = getDocument({
    data,
    isEvalSupported: false,
    maxImageSize: 32000000,
  });
  let destroying: Promise<void> | undefined;
  const destroy = () => {
    destroying ??= task.destroy();
    return destroying;
  };
  const cancel = () => {
    void destroy().catch(() => {});
  };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const doc = await task.promise;
    signal?.throwIfAborted();
    const pages: string[] = [];
    const maps: ModuleAsset[] = [];
    const seen = new Set<string>();
    if (renderPage !== undefined) {
      const page = await doc.getPage(renderPage);
      try {
        const size = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({
          scale: Math.min(3, 2800 / Math.max(size.width, size.height)),
        });
        const ctx = surface(Math.ceil(viewport.width), Math.ceil(viewport.height));
        await page.render({ canvas: ctx.canvas, viewport }).promise;
        signal?.throwIfAborted();
        return [candidate(ctx, file.name, renderPage, `Page ${renderPage}`)];
      } finally {
        page.cleanup();
      }
    }
    for (let n = 1; n <= doc.numPages; n++) {
      signal?.throwIfAborted();
      progress(`${file.name} · page ${n} of ${doc.numPages}`);
      const page = await doc.getPage(n);
      try {
        const content = await page.getTextContent();
        pages.push(pageText(content.items.filter((item) => 'str' in item)));
        maps.push(...(await images(page, file.name, seen)));
      } finally {
        page.cleanup();
      }
    }
    const rows = extractText(file.name, pages);
    if (!rows.length && !maps.length)
      rows.push({ source: file.name, page: 1, title: 'No text detected', text: '', kind: 'notes' });
    return [...rows, ...maps].sort((a, b) => a.page - b.page);
  } finally {
    signal?.removeEventListener('abort', cancel);
    await destroy();
  }
}
