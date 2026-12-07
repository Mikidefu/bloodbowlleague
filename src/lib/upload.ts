import { del, put } from '@vercel/blob';
import { MAX_PHOTO_BYTES, PHOTO_TYPES } from './playerPhoto';

// SVG escluso di proposito: può contenere script
const ALLOWED_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};
const MAX_LOGO_SIZE = 2 * 1024 * 1024; // 2 MB

export class UploadError extends Error {}

export async function uploadTeamLogo(file: File) {
  const extension = ALLOWED_TYPES[file.type];
  if (!extension) {
    throw new UploadError('Logo must be a PNG, JPEG, WEBP or GIF image');
  }
  if (file.size > MAX_LOGO_SIZE) {
    throw new UploadError('Logo must be smaller than 2 MB');
  }

  // Il nome del file è generato dal server, non preso dall'utente
  const blob = await put(`logos/logo.${extension}`, file, {
    access: 'public',
    addRandomSuffix: true,
    contentType: file.type,
  });
  return blob.url;
}

// Foto dei giocatori (src/lib/playerPhoto.ts): composizione finale o figura scontornata
export async function uploadPlayerPhoto(file: File, kind: 'photo' | 'cutout') {
  const extension = PHOTO_TYPES[file.type];
  if (!extension) {
    throw new UploadError('Player photo must be a WEBP, PNG or JPEG image');
  }
  if (file.size > MAX_PHOTO_BYTES) {
    throw new UploadError('Player photo must be smaller than 3 MB');
  }
  const blob = await put(`players/${kind}.${extension}`, file, {
    access: 'public',
    addRandomSuffix: true,
    contentType: file.type,
  });
  return blob.url;
}

// Cancella file non più usati; un errore qui non deve far fallire la richiesta
export async function deleteUploads(urls: (string | null | undefined)[]) {
  const targets = urls.filter((url): url is string => !!url && url.includes('.blob.vercel-storage.com/'));
  if (!targets.length) return;
  try {
    await del(targets);
  } catch (error) {
    console.warn('Cancellazione file non riuscita:', error);
  }
}
