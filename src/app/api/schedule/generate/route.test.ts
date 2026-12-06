// Generazione del calendario su database temporaneo (mai quello di produzione): npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { closeTestDb } from '@/lib/live/testFixtures'; // prima di '@/lib/db': imposta il DB temporaneo
import { pairKey } from '@/lib/roundRobin';

const { default: db } = await import('@/lib/db');
const { POST } = await import('./route');

const TEAMS = ['ta', 'tb', 'tc', 'td', 'te', 'tf'];

const generate = async (start_round: number, fixed?: unknown) => {
    const res = await POST(new Request('http://localhost/api/schedule/generate', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ start_round, fixed }),
    }));
    return { status: res.status, json: await res.json() };
};

const leagueMatches = async () => (await db.execute(
    `SELECT home_team_id AS home, away_team_id AS away, round FROM matches WHERE season_id = 's1' ORDER BY round`
)).rows.map(r => ({ home: String(r.home), away: String(r.away), round: Number(r.round) }));

before(async () => {
    await db.executeMultiple(readFileSync(new URL('../../../../lib/schema.sql', import.meta.url), 'utf8'));
    await db.batch([
        `INSERT INTO seasons (id, number, name, status) VALUES ('s1', 1, 'Stagione 1', 'active')`,
        ...TEAMS.flatMap((id, i) => [
            `INSERT INTO teams (id, name, race, created_at) VALUES ('${id}', 'Squadra ${id}', 'Human', '2026-01-0${i + 1}')`,
            `INSERT INTO season_teams (season_id, team_id) VALUES ('s1', '${id}')`,
        ]),
        // Giornata 1 inserita a mano, con accoppiamenti diversi da quelli di Berger (ta-tf, tb-te, tc-td)
        `INSERT INTO matches (id, round, home_team_id, away_team_id, season_id, match_type) VALUES ('m1', 1, 'ta', 'tb', 's1', 'League')`,
        `INSERT INTO matches (id, round, home_team_id, away_team_id, season_id, match_type) VALUES ('m2', 1, 'tc', 'td', 's1', 'League')`,
        `INSERT INTO matches (id, round, home_team_id, away_team_id, season_id, match_type) VALUES ('m3', 1, 'te', 'tf', 's1', 'League')`,
    ], 'write');
});
after(() => closeTestDb(db));

describe('POST /api/schedule/generate', () => {
    test('matchup fissato non valido: rifiuta senza scrivere nulla', async () => {
        const res = await generate(2, [{ home_team_id: 'ta', away_team_id: 'tb', round: 3 }]);
        assert.equal(res.status, 400);
        assert.match(res.json.error, /already in the calendar/);
        assert.equal((await leagueMatches()).length, 3);
    });

    test('dalla giornata 2 con un matchup fissato in giornata 5', async () => {
        const res = await generate(2, [{ home_team_id: 'tf', away_team_id: 'ta', round: 5 }]);
        assert.equal(res.status, 200, JSON.stringify(res.json));
        assert.equal(res.json.fixed, 1);
        assert.equal(res.json.matches_created, 12, 'la fissata più le 11 generate');
        const pinned = (await leagueMatches()).find(m => pairKey(m.home, m.away) === pairKey('ta', 'tf'));
        assert.deepEqual(pinned, { home: 'tf', away: 'ta', round: 5 });
    });

    test('il girone è completo: giornata 1 fatta a mano tenuta, nessun doppione', async () => {
        const all = await leagueMatches();
        const pairs = all.map(m => pairKey(m.home, m.away));
        assert.equal(new Set(pairs).size, 15, 'tutti contro tutti, nessun doppione');
        assert.deepEqual([...new Set(all.map(m => m.round))], [1, 2, 3, 4, 5]);
        for (const round of [2, 3, 4, 5]) {
            const teams = all.filter(m => m.round === round).flatMap(m => [m.home, m.away]);
            assert.equal(new Set(teams).size, 6, `tutte e sei in campo in giornata ${round}`);
        }
    });

    test('girone già completo: nessuna partita in più', async () => {
        const res = await generate(6);
        assert.equal(res.status, 409);
        assert.match(res.json.error, /nothing to generate/);
        assert.equal((await leagueMatches()).length, 15);
    });

    test('giornate successive già piene: niente da aggiungere', async () => {
        const res = await generate(3);
        assert.equal(res.status, 409);
        assert.match(res.json.error, /nothing to generate/);
    });
});
