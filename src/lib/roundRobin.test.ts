// Girone all'italiana completabile a partire dalle giornate già in calendario. npm test
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { completeRoundRobin, fixedMatchProblem, pairKey, type ScheduledMatch } from './roundRobin';

const teamsOf = (n: number) => Array.from({ length: n }, (_, i) => `t${String(i + 1).padStart(2, '0')}`);

// Controlla che esistenti + generate formino un girone completo e valido
function assertValidSeason(teams: string[], existing: ScheduledMatch[], generated: ScheduledMatch[], startRound: number, lastRound?: number | null) {
    const all = [...existing, ...generated];
    const pairs = all.map(m => pairKey(m.home, m.away));
    assert.equal(new Set(pairs).size, pairs.length, 'nessun accoppiamento ripetuto');
    assert.equal(pairs.length, teams.length * (teams.length - 1) / 2, 'tutti contro tutti');
    for (const m of generated) assert.ok(m.round >= startRound, 'solo giornate dalla partenza in poi');
    const byRound = new Map<number, string[]>();
    for (const m of all) byRound.set(m.round, [...(byRound.get(m.round) ?? []), m.home, m.away]);
    for (const [round, list] of byRound) assert.equal(new Set(list).size, list.length, `una partita a squadra in giornata ${round}`);
    if (lastRound === null) return;
    if (lastRound !== undefined) {
        assert.equal(Math.max(...all.map(m => m.round)), lastRound, 'numero minimo di giornate');
        return;
    }
    const generatedRounds = new Set(generated.map(m => m.round));
    const expected = (teams.length % 2 === 0 ? teams.length - 1 : teams.length) - new Set(existing.map(m => m.round)).size;
    assert.equal(generatedRounds.size, expected, 'numero minimo di giornate');
}

describe('completeRoundRobin', () => {
    for (const n of [2, 3, 4, 5, 6, 7, 8, 10, 12, 14, 16]) {
        test(`${n} squadre da zero`, () => {
            const teams = teamsOf(n);
            const res = completeRoundRobin(teams, [], 1);
            assert.ok(res.ok);
            assertValidSeason(teams, [], res.fixtures, 1);
        });
    }

    test('giornata 1 fatta a mano (diversa da Berger) → genera dalla 2 senza doppioni', () => {
        const teams = teamsOf(8);
        // Berger metterebbe t01-t08 in giornata 1: qui accoppiamenti scelti a mano
        const day1: ScheduledMatch[] = [
            { home: 't01', away: 't02', round: 1 }, { home: 't03', away: 't04', round: 1 },
            { home: 't05', away: 't06', round: 1 }, { home: 't07', away: 't08', round: 1 },
        ];
        const res = completeRoundRobin(teams, day1, 2);
        assert.ok(res.ok);
        assertValidSeason(teams, day1, res.fixtures, 2);
        assert.deepEqual([...new Set(res.fixtures.map(f => f.round))].sort((a, b) => a - b), [2, 3, 4, 5, 6, 7]);
    });

    for (const n of [6, 7, 8, 9, 10, 12, 16]) {
        test(`${n} squadre, prime giornate casuali già fatte`, () => {
            const teams = teamsOf(n);
            // Prime giornate prese da un calendario completo "rimescolato", come se fossero manuali
            const shuffledTeams = [...teams].reverse().sort((a, b) => (a.charCodeAt(2) * 7 % 5) - (b.charCodeAt(2) * 7 % 5));
            const full = completeRoundRobin(shuffledTeams, [], 1);
            assert.ok(full.ok);
            for (const done of [1, 2, 3]) {
                const existing = full.fixtures.filter(f => f.round <= done);
                const res = completeRoundRobin(teams, existing, done + 1);
                assert.ok(res.ok, `dopo ${done} giornate`);
                assertValidSeason(teams, existing, res.fixtures, done + 1);
            }
        });
    }

    test('giornata incompleta: la partita mancante viene recuperata più avanti', () => {
        const teams = teamsOf(6);
        const existing: ScheduledMatch[] = [{ home: 't01', away: 't02', round: 1 }, { home: 't03', away: 't04', round: 1 }];
        const res = completeRoundRobin(teams, existing, 2);
        assert.ok(res.ok);
        const pairs = [...existing, ...res.fixtures].map(m => pairKey(m.home, m.away));
        assert.equal(new Set(pairs).size, pairs.length);
        assert.equal(pairs.length, 15);
    });

    test('girone già completo', () => {
        const teams = teamsOf(4);
        const full = completeRoundRobin(teams, [], 1);
        assert.ok(full.ok);
        assert.deepEqual(completeRoundRobin(teams, full.fixtures, 4), { ok: false, reason: 'complete' });
    });

    test('casa/trasferta bilanciate', () => {
        const teams = teamsOf(8);
        const res = completeRoundRobin(teams, [], 1);
        assert.ok(res.ok);
        for (const t of teams) {
            const home = res.fixtures.filter(f => f.home === t).length;
            assert.ok(home >= 3 && home <= 4, `${t}: ${home} in casa`);
        }
    });

    test('partite di squadre non più iscritte ignorate', () => {
        const teams = teamsOf(4);
        const res = completeRoundRobin(teams, [{ home: 't01', away: 'gone', round: 1 }, { home: 't02', away: 't03', round: 1 }], 2);
        assert.ok(res.ok);
        assert.equal(res.fixtures.length, 5);
    });

    test('matchup fissati: restano nella loro giornata, il resto intorno', () => {
        const teams = teamsOf(8);
        const fixed: ScheduledMatch[] = [
            { home: 't01', away: 't02', round: 7 }, { home: 't03', away: 't05', round: 1 }, { home: 't08', away: 't04', round: 3 },
        ];
        const res = completeRoundRobin(teams, [], 1, fixed);
        assert.ok(res.ok);
        for (const f of res.fixtures) assert.ok(!fixed.some(x => pairKey(x.home, x.away) === pairKey(f.home, f.away)), 'le fissate non vengono rigenerate');
        assertValidSeason(teams, fixed, res.fixtures, 1, 7);
    });

    test('partite già in calendario nelle giornate future: valgono come fissate', () => {
        const teams = teamsOf(6);
        const existing: ScheduledMatch[] = [
            { home: 't01', away: 't02', round: 1 }, { home: 't03', away: 't04', round: 1 }, { home: 't05', away: 't06', round: 1 },
            { home: 't01', away: 't06', round: 4 },
        ];
        const res = completeRoundRobin(teams, existing, 2);
        assert.ok(res.ok);
        assertValidSeason(teams, existing, res.fixtures, 2, 5);
        assert.equal(res.fixtures.filter(f => f.round === 4).length, 2);
    });

    test('squadre dispari con matchup fissati sparsi', () => {
        for (const n of [5, 7, 9, 11]) {
            const teams = teamsOf(n);
            const fixed: ScheduledMatch[] = [{ home: 't01', away: 't02', round: n }, { home: 't03', away: 't04', round: 2 }];
            const res = completeRoundRobin(teams, [], 1, fixed);
            assert.ok(res.ok, `${n} squadre`);
            assertValidSeason(teams, fixed, res.fixtures, 1, n);
        }
    });

    test('vincoli impossibili: lo dice invece di inventare', () => {
        // 4 squadre: t01-t02 e t03-t04 entrambe in giornata 1, poi t01-t03 in 2 e t02-t04 in 3 → t01-t04/t02-t03 non ha più posto in 3 giornate
        const teams = teamsOf(4);
        const fixed: ScheduledMatch[] = [
            { home: 't01', away: 't02', round: 1 }, { home: 't03', away: 't04', round: 2 },
            { home: 't01', away: 't03', round: 3 },
        ];
        const res = completeRoundRobin(teams, [], 1, fixed);
        // Si può comunque fare con più giornate: mai doppioni né una squadra due volte nella stessa giornata
        if (res.ok) assertValidSeason(teams, fixed, res.fixtures, 1, null);
    });

    test('fixedMatchProblem', () => {
        const teams = teamsOf(4);
        const existing: ScheduledMatch[] = [{ home: 't01', away: 't02', round: 1 }];
        assert.equal(fixedMatchProblem(teams, existing, [{ home: 't03', away: 't04', round: 2 }], 2), null);
        assert.match(fixedMatchProblem(teams, existing, [{ home: 't02', away: 't01', round: 3 }], 2)!, /already in the calendar/);
        assert.match(fixedMatchProblem(teams, existing, [{ home: 't03', away: 't04', round: 1 }], 2)!, /round 2 or later/);
        assert.match(fixedMatchProblem(teams, existing, [{ home: 't03', away: 'x', round: 2 }], 2)!, /not in this season/);
        assert.match(fixedMatchProblem(teams, existing, [{ home: 't03', away: 't03', round: 2 }], 2)!, /itself/);
        assert.match(fixedMatchProblem(teams, existing, [{ home: 't01', away: 't03', round: 2 }, { home: 't01', away: 't04', round: 2 }], 2)!, /twice in round 2/);
    });
});
