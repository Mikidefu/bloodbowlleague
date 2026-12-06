// Classifiche giocatori della pagina statistiche, su database temporaneo (mai quello di produzione): npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { closeTestDb } from '@/lib/live/testFixtures'; // prima di '@/lib/db': imposta il DB temporaneo

const { default: db } = await import('@/lib/db');
const { GET } = await import('./route');

before(async () => {
    await db.executeMultiple(readFileSync(new URL('../../../lib/schema.sql', import.meta.url), 'utf8'));
    await db.batch([
        `INSERT INTO seasons (id, number, name, status) VALUES ('s1', 1, 'Stagione 1', 'active')`,
        `INSERT INTO seasons (id, number, name, status) VALUES ('s0', 0, 'Stagione vecchia', 'completed')`,
        `INSERT INTO teams (id, name, race, primary_color) VALUES ('ta', 'Elfi', 'Elf Union', '#123456')`,
        `INSERT INTO teams (id, name, race) VALUES ('tb', 'Orchi', 'Orc')`,
        `INSERT INTO players (id, team_id, name, role, value) VALUES ('pa', 'ta', 'Lanciatore', 'Thrower', 75000)`,
        `INSERT INTO players (id, team_id, name, role, value) VALUES ('pb', 'ta', 'Ricevitore', 'Catcher', 75000)`,
        `INSERT INTO players (id, team_id, name, role, value) VALUES ('pc', 'tb', 'Mani Lunghe', 'Blitzer', 80000)`,
        `INSERT INTO matches (id, round, home_team_id, away_team_id, season_id, match_type, is_played) VALUES ('m1', 1, 'ta', 'tb', 's1', 'League', 1)`,
        `INSERT INTO matches (id, round, home_team_id, away_team_id, season_id, match_type, is_played) VALUES ('m2', 2, 'tb', 'ta', 's1', 'League', 1)`,
        `INSERT INTO matches (id, round, home_team_id, away_team_id, season_id, match_type, is_played) VALUES ('m0', 1, 'ta', 'tb', 's0', 'League', 1)`,
        `INSERT INTO player_stats (id, match_id, player_id, completions, interceptions) VALUES ('s1', 'm1', 'pa', 3, 0)`,
        `INSERT INTO player_stats (id, match_id, player_id, completions, interceptions) VALUES ('s2', 'm2', 'pa', 2, 0)`,
        `INSERT INTO player_stats (id, match_id, player_id, completions, interceptions) VALUES ('s3', 'm1', 'pb', 1, 0)`,
        `INSERT INTO player_stats (id, match_id, player_id, completions, interceptions) VALUES ('s4', 'm1', 'pc', 0, 1)`,
        `INSERT INTO player_stats (id, match_id, player_id, completions, interceptions) VALUES ('s5', 'm2', 'pc', 0, 1)`,
        // Stagione diversa: non deve contare
        `INSERT INTO player_stats (id, match_id, player_id, completions, interceptions) VALUES ('s6', 'm0', 'pb', 9, 9)`,
    ], 'write');
});
after(() => closeTestDb(db));

describe('GET /api/stats: passatori e intercettatori', () => {
    test('classifiche della stagione, ordinate, senza chi ha zero', async () => {
        const res = await GET(new Request('http://localhost/api/stats'));
        assert.equal(res.status, 200);
        const { playerStats } = await res.json();
        assert.deepEqual(playerStats.passers.map((p: { name: string; total_cmp: number }) => [p.name, p.total_cmp]), [['Lanciatore', 5], ['Ricevitore', 1]]);
        assert.deepEqual(playerStats.interceptors.map((p: { name: string; total_int: number }) => [p.name, p.total_int]), [['Mani Lunghe', 2]]);
        assert.equal(playerStats.passers[0].team_name, 'Elfi');
        assert.equal(playerStats.passers[0].primary_color, '#123456');
    });

    test('stagione chiesta con ?season', async () => {
        const res = await GET(new Request('http://localhost/api/stats?season=s0'));
        const { playerStats } = await res.json();
        assert.deepEqual(playerStats.passers.map((p: { name: string }) => p.name), ['Ricevitore']);
        assert.equal(playerStats.interceptors[0].total_int, 9);
    });
});
