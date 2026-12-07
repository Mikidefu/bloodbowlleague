// Migrazione delle foto dei giocatori (src/lib/playerPhoto.ts):
//   players.photo_url          foto composta sullo sfondo dello stadio
//   players.photo_cutout_url   figura scontornata (per cambiare terreno senza ricaricare la foto)
//   players.photo_terrain      terreno dello sfondo (grass, snow, desert, swamp, cavern)
//
// Uso (dalla cartella blood-bowl-app):
//   node --env-file=.env.local scripts/migrate-player-photos.mjs          -> anteprima, nessuna modifica
//   node --env-file=.env.local scripts/migrate-player-photos.mjs --apply  -> applica
// Per il database di prova: TURSO_DATABASE_URL=file:dev.db node scripts/migrate-player-photos.mjs --apply
//
// Solo additiva e idempotente: colonne nuove senza default, nessun dato esistente toccato. Si può rilanciare.
// Va eseguita PRIMA del deploy: la pagina squadra legge queste colonne. Le definizioni sono quelle di src/lib/schema.sql.

import { createClient } from '@libsql/client';

const APPLY = process.argv.includes('--apply');
const db = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });

const COLUMNS = [
  ['players', 'photo_url', 'TEXT'],
  ['players', 'photo_cutout_url', 'TEXT'],
  ['players', 'photo_terrain', 'TEXT'],
];

const columnsOf = async table => new Set((await db.execute(`PRAGMA table_info(${table})`)).rows.map(r => String(r.name)));

console.log(`Database: ${String(process.env.TURSO_DATABASE_URL).startsWith('file:') ? process.env.TURSO_DATABASE_URL : 'Turso (produzione)'}`);
const missing = [];
for (const [table, column, type] of COLUMNS) {
  if (!(await columnsOf(table)).has(column)) missing.push([table, column, type]);
}
console.log(`Colonne mancanti: ${missing.length ? missing.map(([t, c]) => `${t}.${c}`).join(', ') : 'nessuna'}`);

if (!APPLY) {
  console.log('\nAnteprima: nessuna modifica. Aggiungi --apply per applicare.');
} else if (!missing.length) {
  console.log('Niente da applicare.');
} else {
  await db.batch(missing.map(([table, column, type]) => `ALTER TABLE ${table} ADD COLUMN ${column} ${type}`), 'write');
  let ok = true;
  for (const [table, column] of COLUMNS) ok &&= (await columnsOf(table)).has(column);
  console.log(`Migrazione completata: ${ok ? 'colonne presenti' : 'ATTENZIONE, colonne mancanti'}`);
}
db.close();
