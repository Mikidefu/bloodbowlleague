// Girone all'italiana "completabile": parte dalle partite di campionato già presenti
// (generate o inserite a mano) e distribuisce SOLO gli accoppiamenti mancanti nelle giornate
// successive, senza doppioni e con al massimo una partita per squadra a giornata.

export interface ScheduledMatch {
    home: string;
    away: string;
    round: number;
}

export type CompletionResult =
    | { ok: true; fixtures: ScheduledMatch[] }
    | { ok: false; reason: 'complete' }
    | { ok: false; reason: 'unsolvable' };

export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

// PRNG deterministico: stessi dati in ingresso → stesso calendario
function mulberry32(seed: number) {
    return () => {
        seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function shuffled<T>(items: T[], rand: () => number): T[] {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

class BudgetExceeded extends Error {}

// Algoritmo di Berger: con squadre dispari si aggiunge un riposo fittizio
function bergerRounds(teamIds: string[]): [string, string][][] {
    const ids: (string | null)[] = [...teamIds];
    if (ids.length % 2 !== 0) ids.push(null);
    const n = ids.length;
    const rounds: [string, string][][] = [];
    for (let r = 0; r < n - 1; r++) {
        const matching: [string, string][] = [];
        for (let i = 0; i < n / 2; i++) {
            const a = ids[i], b = ids[n - 1 - i];
            if (a !== null && b !== null) matching.push([a, b]);
        }
        rounds.push(matching);
        ids.splice(1, 0, ids.pop()!);
    }
    return rounds;
}

/**
 * Divide gli accoppiamenti rimasti in `roundCount` giornate (ogni squadra gioca al massimo
 * una volta per giornata, nessuna giornata vuota). Backtracking giornata per giornata:
 * le squadre con più avversari ancora da affrontare vengono sistemate per prime e possono
 * riposare solo se hanno margine.
 */
function splitIntoRounds(order: string[], remaining: Map<string, Set<string>>, roundCount: number, budget: number): [string, string][][] | null {
    let steps = 0;
    const rounds: [string, string][][] = [];
    const degree = (v: string) => remaining.get(v)!.size;
    let edgesLeft = [...remaining.values()].reduce((sum, s) => sum + s.size, 0) / 2;

    const solveRound = (roundIdx: number): boolean => {
        if (edgesLeft === 0) return true;
        const roundsLeft = roundCount - roundIdx;
        if (roundsLeft <= 0) return false;
        // Chi ha più partite da giocare delle giornate rimaste non ce la può fare
        if (order.some(v => degree(v) > roundsLeft)) return false;

        // Prima le squadre più vincolate
        const sorted = [...order].filter(v => degree(v) > 0).sort((a, b) => degree(b) - degree(a));
        const used = new Set<string>();
        const matching: [string, string][] = [];

        const fill = (i: number): boolean => {
            if (++steps > budget) throw new BudgetExceeded();
            while (i < sorted.length && used.has(sorted[i])) i++;
            if (i >= sorted.length) {
                if (matching.length === 0) return false;
                // Giornata chiusa: si applica e si passa alla prossima
                for (const [a, b] of matching) { remaining.get(a)!.delete(b); remaining.get(b)!.delete(a); }
                edgesLeft -= matching.length;
                rounds.push([...matching]);
                if (solveRound(roundIdx + 1)) return true;
                rounds.pop();
                edgesLeft += matching.length;
                for (const [a, b] of matching) { remaining.get(a)!.add(b); remaining.get(b)!.add(a); }
                return false;
            }
            const v = sorted[i];
            used.add(v);
            for (const u of sorted) {
                if (used.has(u) || !remaining.get(v)!.has(u)) continue;
                used.add(u);
                matching.push([v, u]);
                if (fill(i + 1)) return true;
                matching.pop();
                used.delete(u);
            }
            // Riposo: consentito solo se dopo questa giornata ci sono ancora abbastanza giornate
            if (degree(v) <= roundsLeft - 1 && fill(i + 1)) return true;
            used.delete(v);
            return false;
        };
        return fill(0);
    };

    return solveRound(0) ? rounds : null;
}

/**
 * Completa il girone all'italiana tra `teamIds` tenendo conto delle partite già in calendario.
 * Le nuove giornate partono da `startRound`. Casa/trasferta bilanciate sullo storico.
 */
export function completeRoundRobin(teamIds: string[], existing: ScheduledMatch[], startRound: number): CompletionResult {
    const teams = new Set(teamIds);
    const relevant = existing.filter(m => teams.has(m.home) && teams.has(m.away));
    const played = new Set(relevant.map(m => pairKey(m.home, m.away)));

    const remaining = new Map(teamIds.map(id => [id, new Set<string>()]));
    for (let i = 0; i < teamIds.length; i++) {
        for (let j = i + 1; j < teamIds.length; j++) {
            const [a, b] = [teamIds[i], teamIds[j]];
            if (played.has(pairKey(a, b))) continue;
            remaining.get(a)!.add(b);
            remaining.get(b)!.add(a);
        }
    }
    const maxDegree = Math.max(...[...remaining.values()].map(s => s.size));
    if (maxDegree === 0) return { ok: false, reason: 'complete' };

    // Nessuna partita in calendario: tabellone di Berger classico, sempre risolvibile
    let rounds: [string, string][][] | null = relevant.length === 0 ? bergerRounds(teamIds) : null;

    // Minimo di giornate: il massimo di partite mancanti a una squadra, e abbastanza giornate
    // da contenere tutte le partite (con N squadre al massimo N/2 partite a giornata)
    const edges = [...remaining.values()].reduce((sum, s) => sum + s.size, 0) / 2;
    const active = [...remaining.values()].filter(s => s.size > 0).length;
    const minRounds = Math.max(maxDegree, Math.ceil(edges / Math.floor(active / 2)));
    const seed = teamIds.join(',').split('').reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7);
    search:
    for (let roundCount = minRounds; !rounds && roundCount <= minRounds + 2; roundCount++) {
        const rand = mulberry32(seed + roundCount);
        for (let attempt = 0; attempt < 30; attempt++) {
            const order = attempt === 0 ? [...teamIds] : shuffled(teamIds, rand);
            const copy = new Map([...remaining].map(([k, v]) => [k, new Set(v)]));
            try {
                rounds = splitIntoRounds(order, copy, roundCount, 200_000);
                if (rounds) break search;
                break; // ricerca esaurita senza soluzione: servono più giornate
            } catch (e) {
                if (!(e instanceof BudgetExceeded)) throw e;
            }
        }
    }
    if (!rounds) return { ok: false, reason: 'unsolvable' };

    // Casa/trasferta: in casa chi ha giocato meno in casa finora; a parità, chi era fuori l'ultima volta
    const balance = new Map(teamIds.map(id => [id, 0])); // casa - trasferta
    const lastWasHome = new Map<string, boolean>();
    for (const m of [...relevant].sort((a, b) => a.round - b.round)) {
        balance.set(m.home, balance.get(m.home)! + 1);
        balance.set(m.away, balance.get(m.away)! - 1);
        lastWasHome.set(m.home, true);
        lastWasHome.set(m.away, false);
    }
    const rank = new Map(teamIds.map((id, i) => [id, i]));

    const fixtures: ScheduledMatch[] = [];
    rounds.forEach((matching, idx) => {
        const round = startRound + idx;
        const ordered = [...matching].sort((x, y) => Math.min(rank.get(x[0])!, rank.get(x[1])!) - Math.min(rank.get(y[0])!, rank.get(y[1])!));
        for (const [a, b] of ordered) {
            const ba = balance.get(a)!, bb = balance.get(b)!;
            let aHome: boolean;
            if (ba !== bb) aHome = ba < bb;
            else if (lastWasHome.get(a) !== lastWasHome.get(b)) aHome = lastWasHome.get(a) === false || lastWasHome.get(b) === true;
            else aHome = (round + rank.get(a)! + rank.get(b)!) % 2 === 0;
            const [home, away] = aHome ? [a, b] : [b, a];
            fixtures.push({ home, away, round });
            balance.set(home, balance.get(home)! + 1);
            balance.set(away, balance.get(away)! - 1);
            lastWasHome.set(home, true);
            lastWasHome.set(away, false);
        }
    });
    return { ok: true, fixtures };
}
