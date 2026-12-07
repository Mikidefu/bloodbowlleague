'use client';
// Pipeline della foto giocatore nel browser (vedi src/lib/playerPhoto.ts per le regole).
// Lo scontorno gira nel browser con transformers.js (Apache-2.0), con due modelli:
//  - WebGPU: BiRefNet lite fp16 (licenza MIT, circa 115 MB), solo sulle schede video adatte;
//  - WASM (CPU): RMBG-1.4 di BRIA quantizzato q8 (circa 44 MB). ATTENZIONE: licenza solo per uso
//    non commerciale (bria-rmbg-1.4); va bene per un sito di lega amatoriale, non per un uso a pagamento.
// I modelli si scaricano da Hugging Face solo la prima volta, poi restano nella cache del browser.
// Nessun server e nessun servizio esterno a pagamento.

import { PHOTO_HEIGHT, PHOTO_WIDTH, alphaBounds, coverCrop, figureLayout, terrainBackground, type PhotoTerrain } from './playerPhoto';

const WEBGPU_MODEL = 'onnx-community/BiRefNet_lite-ONNX';
const WASM_MODEL = 'briaai/RMBG-1.4';
const MAX_INPUT_SIDE = 2048;   // le foto del telefono vengono ridotte prima dello scontorno
const CUTOUT_MAX_HEIGHT = 1400;

export type PipelineStep = 'model' | 'cutout' | 'compose';
export type ProgressHandler = (step: PipelineStep, fraction?: number) => void;

type Device = 'webgpu' | 'wasm';
// Restituisce la maschera (un canale, 0-255) della stessa dimensione del canvas
type Segmenter = (canvas: HTMLCanvasElement) => Promise<Uint8Array | Uint8ClampedArray>;
const segmenters = new Map<Device, Promise<Segmenter>>();

// WebGPU è molto più veloce di WASM, ma BiRefNet chiede alla scheda video almeno 17 storage buffer
// per shader e i pesi fp16: con schede più limitate ONNX Runtime avvia la sessione e poi fallisce
// all'esecuzione ("Too many storage buffers"). Una volta scelto WebGPU, nella stessa pagina non si
// torna indietro, quindi si controlla prima; se fallisce lo stesso, il browser se lo ricorda.
const NO_WEBGPU_KEY = 'bb-photo-no-webgpu';
const MIN_STORAGE_BUFFERS = 17;
type GpuAdapter = { limits: { maxStorageBuffersPerShaderStage: number }; features: { has: (name: string) => boolean } };

async function pickDevice(): Promise<Device> {
  try {
    if (localStorage.getItem(NO_WEBGPU_KEY)) return 'wasm';
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<GpuAdapter | null> } }).gpu;
    const adapter = await gpu?.requestAdapter();
    if (adapter && adapter.limits.maxStorageBuffersPerShaderStage >= MIN_STORAGE_BUFFERS && adapter.features.has('shader-f16')) {
      return 'webgpu';
    }
  } catch {
    // WebGPU assente o bloccato: si usa WASM
  }
  return 'wasm';
}

function loadSegmenter(device: Device, onProgress?: ProgressHandler): Promise<Segmenter> {
  let promise = segmenters.get(device);
  if (!promise) {
    promise = (async () => {
      const { AutoModel, AutoProcessor, RawImage } = await import('@huggingface/transformers');
      // Somma l'avanzamento di tutti i file del modello
      const files = new Map<string, { loaded: number; total: number }>();
      const progress_callback = (event: { status?: string; file?: string; loaded?: number; total?: number }) => {
        if (event.status !== 'progress' || !event.file || !event.total) return;
        files.set(event.file, { loaded: event.loaded ?? 0, total: event.total });
        let loaded = 0, total = 0;
        for (const f of files.values()) { loaded += f.loaded; total += f.total; }
        onProgress?.('model', total ? loaded / total : undefined);
      };
      if (device === 'wasm') {
        // BiRefNet su WASM esaurisce la memoria di WebAssembly (std::bad_alloc, anche in fp16):
        // sulla CPU si usa RMBG-1.4, più leggero. Il repository non dichiara l'architettura,
        // quindi tipo di modello e preprocessing si passano a mano (normalizzazione 0.5 / 1).
        const model = await AutoModel.from_pretrained(WASM_MODEL, { device, dtype: 'q8', progress_callback, config: { model_type: 'custom' } as never });
        const processor = await AutoProcessor.from_pretrained(WASM_MODEL, { config: {
          do_normalize: true, do_pad: false, do_rescale: true, do_resize: true, image_mean: [0.5, 0.5, 0.5],
          feature_extractor_type: 'ImageFeatureExtractor', image_std: [1, 1, 1], resample: 2,
          rescale_factor: 0.00392156862745098, size: { width: 1024, height: 1024 },
        } } as never);
        return async (canvas: HTMLCanvasElement) => {
          const image = RawImage.fromCanvas(canvas);
          const { pixel_values } = await processor(image);
          const { output } = await model({ input: pixel_values });
          const mask = await RawImage.fromTensor(output[0].mul(255).to('uint8')).resize(image.width, image.height);
          return mask.data as Uint8Array;
        };
      }
      const model = await AutoModel.from_pretrained(WEBGPU_MODEL, { device, dtype: 'fp16', progress_callback });
      const processor = await AutoProcessor.from_pretrained(WEBGPU_MODEL, {});

      return async (canvas: HTMLCanvasElement) => {
        const image = RawImage.fromCanvas(canvas);
        const { pixel_values } = await processor(image);
        const { output_image } = await model({ input_image: pixel_values });
        const mask = await RawImage.fromTensor(output_image[0].sigmoid().mul(255).to('uint8')).resize(image.width, image.height);
        return mask.data as Uint8Array;
      };
    })();
    promise.catch(() => segmenters.delete(device));
    segmenters.set(device, promise);
  }
  return promise;
}

export class WebGpuFallbackError extends Error {}

async function segment(canvas: HTMLCanvasElement, onProgress?: ProgressHandler) {
  const device = await pickDevice();
  const run = await loadSegmenter(device, onProgress);
  onProgress?.('cutout');
  try {
    return await run(canvas);
  } catch (error) {
    if (device !== 'webgpu') throw error;
    localStorage.setItem(NO_WEBGPU_KEY, '1');
    console.warn('Scontorno con WebGPU non riuscito: dalla prossima volta si usa WASM', error);
    throw new WebGpuFallbackError('WebGPU not supported by this graphics card. Reload the page and try again: the compatible mode will be used.');
  }
}

const loadImage = (src: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const img = new Image();
  img.crossOrigin = 'anonymous';   // la figura salvata su Vercel Blob va letta dal canvas
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error(`Immagine non caricata: ${src}`));
  img.src = src;
});

const canvasToBlob = (canvas: HTMLCanvasElement, type: string, quality: number) => new Promise<Blob>((resolve, reject) => {
  canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Conversione immagine non riuscita')), type, quality);
});

function makeCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas non disponibile');
  return { canvas, ctx };
}

// Foto originale ridotta a una dimensione gestibile, come canvas
async function fileToCanvas(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const scale = Math.min(1, MAX_INPUT_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const { canvas, ctx } = makeCanvas(img.naturalWidth * scale, img.naturalHeight * scale);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Ritaglia la figura sui pixel visibili e la riduce all'altezza di archivio
function trimFigure(source: HTMLCanvasElement) {
  const ctx = source.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas non disponibile');
  const { data } = ctx.getImageData(0, 0, source.width, source.height);
  const box = alphaBounds(data, source.width, source.height);
  if (!box) throw new Error('Nessuna figura trovata nella foto');
  const scale = Math.min(1, CUTOUT_MAX_HEIGHT / box.height);
  const { canvas, ctx: out } = makeCanvas(box.width * scale, box.height * scale);
  out.imageSmoothingQuality = 'high';
  out.drawImage(source, box.x, box.y, box.width, box.height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// 1-2. Scontorno e ritaglio: restituisce la figura su sfondo trasparente
export async function cutOutFigure(file: File, onProgress?: ProgressHandler): Promise<HTMLCanvasElement> {
  onProgress?.('model');
  const canvas = await fileToCanvas(file);
  const mask = await segment(canvas, onProgress);
  // La maschera diventa il canale alfa della foto
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas non disponibile');
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < mask.length; i++) pixels.data[i * 4 + 3] = mask[i];
  ctx.putImageData(pixels, 0, 0);
  return trimFigure(canvas);
}

// La figura già salvata (per cambiare terreno senza rifare lo scontorno)
export async function loadFigure(url: string): Promise<HTMLCanvasElement> {
  const img = await loadImage(url);
  const { canvas, ctx } = makeCanvas(img.naturalWidth, img.naturalHeight);
  ctx.drawImage(img, 0, 0);
  return canvas;
}

// 3. Composizione sullo sfondo del terreno, sempre con la stessa inquadratura
export async function composePhoto(figure: HTMLCanvasElement, terrain: PhotoTerrain): Promise<HTMLCanvasElement> {
  const background = await loadImage(terrainBackground(terrain));
  const { canvas, ctx } = makeCanvas(PHOTO_WIDTH, PHOTO_HEIGHT);
  ctx.imageSmoothingQuality = 'high';

  const crop = coverCrop(background.naturalWidth, background.naturalHeight);
  ctx.drawImage(background, crop.x, crop.y, crop.width, crop.height, 0, 0, PHOTO_WIDTH, PHOTO_HEIGHT);

  const { figure: box, shadow } = figureLayout(figure.width, figure.height);

  // Ombra a terra: ellisse sfumata sotto i piedi
  ctx.save();
  ctx.translate(shadow.cx, shadow.cy);
  ctx.scale(1, shadow.ry / shadow.rx);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, shadow.rx);
  gradient.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
  gradient.addColorStop(0.6, 'rgba(0, 0, 0, 0.25)');
  gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(0, 0, shadow.rx, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Figura, con un leggero alone scuro che la stacca dallo sfondo
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 18;
  ctx.drawImage(figure, box.x, box.y, box.width, box.height);
  ctx.restore();

  // Vignettatura: unifica sfondi diversi e porta l'occhio sul giocatore
  const vignette = ctx.createRadialGradient(PHOTO_WIDTH / 2, PHOTO_HEIGHT * 0.55, PHOTO_HEIGHT * 0.35, PHOTO_WIDTH / 2, PHOTO_HEIGHT * 0.55, PHOTO_HEIGHT * 0.8);
  vignette.addColorStop(0, 'rgba(10, 12, 16, 0)');
  vignette.addColorStop(1, 'rgba(10, 12, 16, 0.5)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, PHOTO_WIDTH, PHOTO_HEIGHT);

  return canvas;
}

export const photoBlob = (canvas: HTMLCanvasElement) => canvasToBlob(canvas, 'image/webp', 0.86);
export const figureBlob = (canvas: HTMLCanvasElement) => canvasToBlob(canvas, 'image/webp', 0.92);
