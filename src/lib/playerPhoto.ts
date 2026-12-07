// Foto dei giocatori: regole di composizione condivise da client e server.
//
// Pipeline (tutta nel browser dell'admin, vedi playerPhotoClient.ts):
//   1. foto caricata -> scontorno con BiRefNet lite (licenza MIT) via transformers.js
//   2. la figura viene ritagliata sui pixel visibili
//   3. composizione su uno sfondo di stadio vuoto, sempre con la stessa inquadratura:
//      stessa altezza della figura, piedi alla stessa quota, ombra a terra, vignettatura
//   4. upload della foto composta e della figura scontornata (POST /api/players/[id]/photo)
// Gli sfondi sono generati con Midjourney (docs/MIDJOURNEY.md) e preparati con `npm run art`.

export const PHOTO_TERRAINS = ['grass', 'snow', 'desert', 'swamp', 'cavern'] as const;
export type PhotoTerrain = (typeof PHOTO_TERRAINS)[number];
export const DEFAULT_TERRAIN: PhotoTerrain = 'grass';

export const isPhotoTerrain = (value: unknown): value is PhotoTerrain =>
  typeof value === 'string' && (PHOTO_TERRAINS as readonly string[]).includes(value);

export const terrainBackground = (terrain: PhotoTerrain) => `/art/pitch-${terrain}.jpg`;

// Formato della foto finale (4:5, come le illustrazioni delle testate)
export const PHOTO_WIDTH = 1080;
export const PHOTO_HEIGHT = 1350;

// Inquadratura fissa: è ciò che rende coerenti foto diverse
export const FRAME = {
  maxFigureHeight: 0.8,   // altezza massima della figura, in frazione dell'altezza della foto
  maxFigureWidth: 0.86,   // larghezza massima, per le pose larghe
  groundLine: 0.93,       // quota dei piedi (fondo della figura)
  shadowWidth: 0.6,       // larghezza dell'ombra, in frazione della larghezza della figura
  shadowHeight: 0.07,     // altezza dell'ombra, in frazione della larghezza della figura
} as const;

// Pixel con alfa sotto questa soglia non contano per il ritaglio (aloni dello scontorno)
export const ALPHA_THRESHOLD = 24;

export type Box = { x: number; y: number; width: number; height: number };

// Riquadro dei pixel visibili di un'immagine RGBA; null se è tutta trasparente
export function alphaBounds(data: Uint8ClampedArray | Uint8Array, width: number, height: number, threshold = ALPHA_THRESHOLD): Box | null {
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (data[row + x * 4 + 3] >= threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

// Dove disegnare la figura (già ritagliata) nella foto finale
export function figureLayout(figureWidth: number, figureHeight: number, photoWidth = PHOTO_WIDTH, photoHeight = PHOTO_HEIGHT) {
  const scale = Math.min(
    (photoHeight * FRAME.maxFigureHeight) / figureHeight,
    (photoWidth * FRAME.maxFigureWidth) / figureWidth,
  );
  const width = figureWidth * scale;
  const height = figureHeight * scale;
  const bottom = photoHeight * FRAME.groundLine;
  const figure: Box = { x: (photoWidth - width) / 2, y: bottom - height, width, height };
  const shadow = {
    cx: photoWidth / 2,
    cy: bottom - width * FRAME.shadowHeight * 0.25,
    rx: (width * FRAME.shadowWidth) / 2,
    ry: (width * FRAME.shadowHeight) / 2,
  };
  return { figure, shadow, scale };
}

// Ritaglio "cover" dello sfondo: riempie la foto senza deformare, centrato in orizzontale e
// ancorato in basso, così il terreno in primo piano resta sempre sotto i piedi
export function coverCrop(sourceWidth: number, sourceHeight: number, photoWidth = PHOTO_WIDTH, photoHeight = PHOTO_HEIGHT): Box {
  const scale = Math.max(photoWidth / sourceWidth, photoHeight / sourceHeight);
  const width = photoWidth / scale;
  const height = photoHeight / scale;
  return { x: (sourceWidth - width) / 2, y: sourceHeight - height, width, height };
}

// Limiti dei file accettati dall'API
export const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
export const PHOTO_TYPES: Record<string, string> = { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' };
