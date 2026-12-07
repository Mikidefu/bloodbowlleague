import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FRAME, PHOTO_HEIGHT, PHOTO_WIDTH, alphaBounds, coverCrop, figureLayout, isPhotoTerrain } from './playerPhoto';

test('alphaBounds trova solo i pixel visibili', () => {
  const w = 6, h = 5;
  const data = new Uint8ClampedArray(w * h * 4);
  const setAlpha = (x: number, y: number, a: number) => { data[(y * w + x) * 4 + 3] = a; };
  setAlpha(2, 1, 255);
  setAlpha(4, 3, 200);
  setAlpha(0, 4, 10); // alone sotto soglia: ignorato
  assert.deepEqual(alphaBounds(data, w, h), { x: 2, y: 1, width: 3, height: 3 });
});

test('alphaBounds di un\'immagine trasparente è null', () => {
  assert.equal(alphaBounds(new Uint8ClampedArray(4 * 4 * 4), 4, 4), null);
});

test('una figura alta occupa la stessa altezza e poggia sulla linea del terreno', () => {
  const { figure } = figureLayout(400, 1000);
  assert.ok(Math.abs(figure.height - PHOTO_HEIGHT * FRAME.maxFigureHeight) < 1e-6);
  assert.ok(Math.abs(figure.y + figure.height - PHOTO_HEIGHT * FRAME.groundLine) < 1e-6);
  assert.ok(Math.abs(figure.x + figure.width / 2 - PHOTO_WIDTH / 2) < 1e-6);
});

test('una figura larga è limitata dalla larghezza, sempre con i piedi a terra', () => {
  const { figure } = figureLayout(2000, 800);
  assert.ok(Math.abs(figure.width - PHOTO_WIDTH * FRAME.maxFigureWidth) < 1e-6);
  assert.ok(figure.height < PHOTO_HEIGHT * FRAME.maxFigureHeight);
  assert.ok(Math.abs(figure.y + figure.height - PHOTO_HEIGHT * FRAME.groundLine) < 1e-6);
});

test('coverCrop riempie il formato 4:5 ancorato in basso', () => {
  const crop = coverCrop(1200, 1200); // sfondo quadrato: si taglia ai lati
  assert.ok(Math.abs(crop.width / crop.height - PHOTO_WIDTH / PHOTO_HEIGHT) < 1e-6);
  assert.equal(crop.y + crop.height, 1200);
  assert.ok(Math.abs(crop.x - (1200 - crop.width) / 2) < 1e-6);
});

test('solo i terreni previsti sono validi', () => {
  assert.equal(isPhotoTerrain('snow'), true);
  assert.equal(isPhotoTerrain('lava'), false);
  assert.equal(isPhotoTerrain(undefined), false);
});
