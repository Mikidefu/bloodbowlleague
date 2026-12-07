import { NextResponse } from 'next/server';
import db from '@/lib/db';
import { isPhotoTerrain } from '@/lib/playerPhoto';
import { UploadError, deleteUploads, uploadPlayerPhoto } from '@/lib/upload';

// Foto del giocatore (vedi src/lib/playerPhoto.ts). Scontorno e composizione avvengono nel browser
// dell'admin; qui arrivano i file già pronti. Solo admin (src/proxy.ts).

// Il database di prova (npm run db:dev) è una copia della produzione e usa lo stesso spazio Blob:
// i file vecchi si cancellano solo dalla produzione, così una prova in locale non tocca le foto vere.
const canDeleteUploads = process.env.VERCEL_ENV === 'production';

async function currentPhoto(id: string) {
  const { rows: [row] } = await db.execute({
    sql: 'SELECT photo_url, photo_cutout_url FROM players WHERE id = ?',
    args: [id],
  });
  if (!row) return undefined;
  const text = (value: unknown) => (value ? String(value) : null);
  return { photo_url: text(row.photo_url), photo_cutout_url: text(row.photo_cutout_url) };
}

// FormData: photo (composizione finale, obbligatoria), cutout (figura scontornata; assente se si
// cambia solo il terreno), terrain
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const existing = await currentPhoto(id);
    if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const formData = await request.formData();
    const photo = formData.get('photo');
    const cutout = formData.get('cutout');
    const terrain = formData.get('terrain');
    if (!(photo instanceof File) || photo.size === 0) {
      return NextResponse.json({ error: 'Missing photo' }, { status: 400 });
    }
    if (!isPhotoTerrain(terrain)) {
      return NextResponse.json({ error: 'Unknown terrain' }, { status: 400 });
    }
    const hasCutout = cutout instanceof File && cutout.size > 0;
    if (!hasCutout && !existing.photo_cutout_url) {
      return NextResponse.json({ error: 'Missing cutout' }, { status: 400 });
    }

    const photoUrl = await uploadPlayerPhoto(photo, 'photo');
    const cutoutUrl = hasCutout ? await uploadPlayerPhoto(cutout, 'cutout') : existing.photo_cutout_url;

    await db.execute({
      sql: 'UPDATE players SET photo_url = ?, photo_cutout_url = ?, photo_terrain = ? WHERE id = ?',
      args: [photoUrl, cutoutUrl, terrain, id],
    });

    if (canDeleteUploads) {
      await deleteUploads([existing.photo_url, hasCutout ? existing.photo_cutout_url : null]);
    }
    return NextResponse.json({ photo_url: photoUrl, photo_cutout_url: cutoutUrl, photo_terrain: terrain });
  } catch (error) {
    if (error instanceof UploadError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error('Error saving player photo:', error);
    return NextResponse.json({ error: 'Failed to save player photo' }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const existing = await currentPhoto(id);
    if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    await db.execute({
      sql: 'UPDATE players SET photo_url = NULL, photo_cutout_url = NULL, photo_terrain = NULL WHERE id = ?',
      args: [id],
    });
    if (canDeleteUploads) await deleteUploads([existing.photo_url, existing.photo_cutout_url]);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting player photo:', error);
    return NextResponse.json({ error: 'Failed to delete player photo' }, { status: 500 });
  }
}
