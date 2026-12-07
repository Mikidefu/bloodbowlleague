'use client';
import { useEffect, useRef, useState } from 'react';
import { Camera, Trash2, X } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { fill } from '@/lib/i18n/translations';
import { useConfirm } from '@/components/ConfirmDialog';
import { DEFAULT_TERRAIN, PHOTO_TERRAINS, isPhotoTerrain, type PhotoTerrain } from '@/lib/playerPhoto';
import type { PipelineStep } from '@/lib/playerPhotoClient';
import type { Player } from '@/lib/types';
import styles from './PlayerPhoto.module.css';

type Props = {
  player: Player;
  isAdmin: boolean;
  onClose: () => void;
  onSaved: () => void;
};

// La pipeline (transformers.js, ~1 MB di codice più il modello) si carica solo quando serve
const pipelineModule = () => import('@/lib/playerPhotoClient');

// Foto del giocatore: per tutti la foto grande, per l'admin anche caricamento, terreno e rimozione.
export default function PlayerPhotoModal({ player, isAdmin, onClose, onSaved }: Props) {
  const { t } = useLanguage();
  const confirm = useConfirm();
  const fileInput = useRef<HTMLInputElement>(null);

  const savedTerrain = isPhotoTerrain(player.photo_terrain) ? player.photo_terrain : DEFAULT_TERRAIN;
  const [terrain, setTerrain] = useState<PhotoTerrain>(savedTerrain);
  // Figura su cui si lavora: nuova (da caricare anche lei) o quella già salvata
  const [figure, setFigure] = useState<{ canvas: HTMLCanvasElement; isNew: boolean } | null>(null);
  const [preview, setPreview] = useState<{ url: string; blob: Blob } | null>(null);
  const [step, setStep] = useState<PipelineStep | 'save' | null>(null);
  const [progress, setProgress] = useState<number | undefined>();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !step) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, step]);

  const fail = (err: unknown) => {
    console.error(err);
    setError(fill(t.photo.error, { message: err instanceof Error ? err.message : String(err) }));
    setStep(null);
  };

  const compose = async (canvas: HTMLCanvasElement, nextTerrain: PhotoTerrain) => {
    const { composePhoto, photoBlob } = await pipelineModule();
    setStep('compose');
    const blob = await photoBlob(await composePhoto(canvas, nextTerrain));
    setPreview({ url: URL.createObjectURL(blob), blob });
    setStep(null);
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setPreview(null);
    try {
      const { cutOutFigure } = await pipelineModule();
      const canvas = await cutOutFigure(file, (s, fraction) => { setStep(s); setProgress(fraction); });
      setFigure({ canvas, isNew: true });
      await compose(canvas, terrain);
    } catch (err) {
      fail(err);
    }
  };

  const handleTerrain = async (next: PhotoTerrain) => {
    setTerrain(next);
    setError(null);
    try {
      let current = figure;
      if (!current) {
        if (!player.photo_cutout_url) return;
        const { loadFigure } = await pipelineModule();
        setStep('compose');
        current = { canvas: await loadFigure(player.photo_cutout_url), isNew: false };
        setFigure(current);
      }
      await compose(current.canvas, next);
    } catch (err) {
      fail(err);
    }
  };

  const handleSave = async () => {
    if (!preview || !figure) return;
    setStep('save');
    setError(null);
    try {
      const body = new FormData();
      body.append('photo', new File([preview.blob], 'photo.webp', { type: 'image/webp' }));
      body.append('terrain', terrain);
      if (figure.isNew) {
        const { figureBlob } = await pipelineModule();
        body.append('cutout', new File([await figureBlob(figure.canvas)], 'cutout.webp', { type: 'image/webp' }));
      }
      const res = await fetch(`/api/players/${player.id}/photo`, { method: 'POST', body });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? res.statusText);
      onSaved();
      onClose();
    } catch (err) {
      fail(err);
    }
  };

  const handleRemove = async () => {
    if (!await confirm({ message: fill(t.photo.removeConfirm, { name: player.name }), danger: true })) return;
    setStep('save');
    try {
      const res = await fetch(`/api/players/${player.id}/photo`, { method: 'DELETE' });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? res.statusText);
      onSaved();
      onClose();
    } catch (err) {
      fail(err);
    }
  };

  const shown = preview?.url ?? player.photo_url;
  const busy = step !== null;
  const stepLabel = step === 'model' ? t.photo.stepModel
    : step === 'cutout' ? t.photo.stepCutout
    : step === 'compose' ? t.photo.stepCompose
    : step === 'save' ? t.photo.saving : null;

  return (
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-label={fill(t.photo.title, { name: player.name })}
         onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className={`card chamfer ${styles.modal}`}>
        <div className={styles.header}>
          <div>
            <span className={styles.micro}>{t.photo.micro}</span>
            <h3 className={`subhead ${styles.title}`}>{fill(t.photo.title, { name: player.name })}</h3>
          </div>
          <button type="button" className={styles.close} onClick={onClose} disabled={busy} aria-label={t.photo.close}><X size={22} /></button>
        </div>

        <div className={styles.frame}>
          {shown
            ? <img src={shown} alt={player.name} className={styles.photo} />
            : <p className={styles.empty}>{t.photo.none}</p>}
          {busy && (
            <div className={styles.busy} role="status">
              <span className={styles.spinner} aria-hidden="true" />
              <span>{stepLabel}</span>
              {step === 'model' && progress !== undefined && (
                <span className={styles.progress}><i style={{ width: `${Math.round(progress * 100)}%` }} /></span>
              )}
            </div>
          )}
        </div>

        {error && <p className={styles.error} role="alert">{error}</p>}

        {isAdmin && (
          <div className={styles.controls}>
            <fieldset className={styles.terrains} disabled={busy || (!figure && !player.photo_cutout_url)}>
              <legend>{t.photo.terrain}</legend>
              {PHOTO_TERRAINS.map(key => (
                <label key={key} className={`${styles.terrain} ${terrain === key ? styles.terrainActive : ''}`}>
                  <input type="radio" name="terrain" value={key} checked={terrain === key} onChange={() => handleTerrain(key)} />
                  <span className={styles.swatch} style={{ backgroundImage: `url(/art/pitch-${key}.jpg)` }} aria-hidden="true" />
                  {t.photo.terrains[key]}
                </label>
              ))}
            </fieldset>

            <p className={styles.hint}>{t.photo.hint}</p>

            <div className={styles.actions}>
              <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" hidden
                     onChange={e => { handleFile(e.target.files?.[0]); e.target.value = ''; }} />
              <button type="button" className="btn" onClick={() => fileInput.current?.click()} disabled={busy}>
                <Camera size={18} aria-hidden="true" /><span>{player.photo_url || figure ? t.photo.replace : t.photo.choose}</span>
              </button>
              {player.photo_url && (
                <button type="button" className={`btn ${styles.danger}`} onClick={handleRemove} disabled={busy}>
                  <Trash2 size={18} aria-hidden="true" /><span>{t.photo.remove}</span>
                </button>
              )}
              <button type="button" className="btn btn-primary" onClick={handleSave} disabled={busy || !preview}>
                <span>{step === 'save' ? t.photo.saving : t.photo.save}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
