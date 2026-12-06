import { NextResponse } from 'next/server';
import db from '@/lib/db';
import crypto from 'crypto';
import { LEAGUE_MATCH_TYPES, MATCH_TYPES, sqlIn } from '@/lib/matchTypes';
import { getActiveSeason, seasonReadOnly } from '@/lib/seasons';
import { completeRoundRobin, fixedMatchProblem } from '@/lib/roundRobin';

// Genera il girone all'italiana della stagione attiva, tra le squadre iscritte
export async function POST(request: Request) {
    try {
        const body = await request.json().catch(() => ({}));
        // Di default parte dal round 1, ma si può chiedere di generare solo i round da X in poi
        const startRound = Number(body.start_round ?? 1);
        if (!Number.isInteger(startRound) || startRound < 1) {
            return NextResponse.json({ error: 'Start round must be a positive integer' }, { status: 400 });
        }

        const season = await getActiveSeason();
        if (!season) return seasonReadOnly(null);

        // Ordine stabile: generando in due momenti diversi si ottiene lo stesso tabellone
        const { rows: teams } = await db.execute({
            sql: `SELECT t.id, t.name FROM season_teams st JOIN teams t ON t.id = st.team_id
                  WHERE st.season_id = ? ORDER BY t.created_at ASC, t.id ASC`,
            args: [season.id]
        });
        if (teams.length < 2) {
            return NextResponse.json({ error: `Not enough teams in ${season.name} to generate a schedule` }, { status: 400 });
        }

        const { rows: existingLeague } = await db.execute({
            sql: `SELECT home_team_id, away_team_id, round FROM matches
                  WHERE season_id = ? AND match_type IN ${sqlIn(LEAGUE_MATCH_TYPES)}`,
            args: [season.id]
        });

        const teamIds = teams.map(t => String(t.id));
        const existing = existingLeague.map(m => ({ home: String(m.home_team_id), away: String(m.away_team_id), round: Number(m.round) }));

        // 1. Matchup fissati a mano nella finestra di generazione: restano nella giornata scelta.
        //    Le partite di campionato già in calendario dalla giornata di partenza in poi valgono allo stesso modo.
        const rawFixed: unknown[] = Array.isArray(body.fixed) ? body.fixed : [];
        const fixed = rawFixed.map(f => {
            const m = (f ?? {}) as Record<string, unknown>;
            return { home: String(m.home_team_id ?? ''), away: String(m.away_team_id ?? ''), round: Number(m.round) };
        });
        const problem = fixedMatchProblem(teamIds, existing, fixed, startRound);
        if (problem) return NextResponse.json({ error: problem }, { status: 400 });

        // 2. Completa il girone partendo dagli accoppiamenti già in calendario (generati o inseriti
        //    a mano) e da quelli fissati: si generano solo le partite mancanti, senza doppioni
        const result = completeRoundRobin(teamIds, existing, startRound, fixed);
        if (!result.ok || result.fixtures.length + fixed.length === 0) {
            return NextResponse.json({
                error: result.ok || result.reason === 'complete'
                    ? `Every team in ${season.name} has already been scheduled against every other team: nothing to generate.`
                    : `Could not fit the remaining fixtures around the matches already set. Move or remove a fixed matchup, or add the remaining matches manually.`
            }, { status: 409 });
        }
        const fixtures = [...fixed, ...result.fixtures];

        if (fixtures.length > 0) {
            await db.batch(fixtures.map(f => ({
                sql: 'INSERT INTO matches (id, season_id, home_team_id, away_team_id, round, match_type, is_played) VALUES (?, ?, ?, ?, ?, ?, 0)',
                args: [crypto.randomUUID(), season.id, f.home, f.away, f.round, MATCH_TYPES.league]
            })), 'write');
        }

        return NextResponse.json({ success: true, matches_created: fixtures.length, fixed: fixed.length });
    } catch (error) {
        console.error('Error generating schedule:', error);
        return NextResponse.json({ error: 'Failed to generate schedule' }, { status: 500 });
    }
}
