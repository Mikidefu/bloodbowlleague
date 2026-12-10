'use client';
import { useState, useEffect } from 'react';
import type { ReactNode } from 'react';
import { Hand, Send, Skull, Star, Trophy, Target } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import PageHeader from '@/components/brand/PageHeader';
import SectionTitle from '@/components/brand/SectionTitle';
import Shards from '@/components/brand/Shards';
import { useSeason } from '@/lib/SeasonContext';
import { ART } from '@/lib/art';
import { useArt } from '@/lib/useArt';
import styles from './Stats.module.css';
import type { PlayerLeader } from '@/lib/types';
import FitName from '@/components/FitName';

type PlayerStatsBoard = {
    scorers: PlayerLeader[];
    killers: PlayerLeader[];
    mvps: PlayerLeader[];
    spp: PlayerLeader[];
    passers?: PlayerLeader[];
    interceptors?: PlayerLeader[];
};

type SortKey = 'td' | 'cas' | 'mvp' | 'spp' | 'cmp' | 'int';

const STAT_COLUMNS: { key: SortKey; label: string; value: (p: PlayerLeader) => number }[] = [
    { key: 'td', label: 'TD', value: p => p.total_td ?? 0 },
    { key: 'cas', label: 'CAS', value: p => p.total_cas ?? 0 },
    { key: 'mvp', label: 'MVP', value: p => p.total_mvp ?? 0 },
    { key: 'spp', label: 'SPP', value: p => p.total_spp ?? 0 },
    { key: 'cmp', label: 'CMP', value: p => p.total_cmp ?? 0 },
    { key: 'int', label: 'INT', value: p => p.total_int ?? 0 },
];

const pad = (n: number) => String(n).padStart(2, '0');

// Inquadratura della figura del capoclassifica: ogni classifica ha la sua "posa"
// (figura intera, piano americano o primo piano), così le fasce non si ripetono
type Shot = 'full' | 'mid' | 'close';
const SHOTS: Record<SortKey, Shot> = {
    td: 'full',
    cas: 'close',
    mvp: 'mid',
    spp: 'close',
    cmp: 'full',
    int: 'mid',
};

type FeatureProps = {
    player: PlayerLeader;
    value: number;
    label: string;
    icon: ReactNode;
    code: string;
    shot: Shot;
    mirror?: boolean;
    // Posizione in classifica: il primo ha la card grande, secondo e terzo quella piccola
    rank?: number;
};

// Card del podio: la foto del giocatore sul suo stadio fa da sfondo, sfocata e scurita,
// con la figura scontornata davanti; il numero del posto grande a contorno, il nome enorme
// con lo stemma della squadra dietro in trasparenza, il valore in oro.
function FeatureCard({ player, value, label, icon, code, shot, mirror, rank = 1 }: FeatureProps) {
    const figure = player.photo_cutout_url || null;
    const logo = player.team_logo_url;
    return (
        <div className={`offset-frame ${styles.featureFrame} ${rank > 1 ? styles.featureSmall : ''}`}>
            <div
                className={['chamfer', styles.feature, figure ? styles.cinematic : ''].filter(Boolean).join(' ')}
                style={{ ['--team' as string]: player.primary_color || 'var(--bb-mustard)' }}
            >
                {figure && (
                    <div
                        className={`${styles.cine} ${styles[`shot_${shot}`]} ${mirror ? styles.cineMirror : ''}`}
                        aria-hidden="true"
                    >
                        {player.photo_url && <img src={player.photo_url} alt="" className={styles.cineBackdrop} />}
                        <span className={styles.cineRays} />
                        <img src={figure} alt="" className={styles.cineFigure} />
                        <span className={styles.cineGrade} />
                        <span className={styles.cineGrain} />
                    </div>
                )}
                <span className={styles.featureNumeral} aria-hidden="true">{pad(rank)}</span>
                <span className={styles.featureIcon} aria-hidden="true">{icon}</span>

                <span className={styles.featureMicro}>
                    <i className={styles.microBar} aria-hidden="true" />
                    {rank === 1 ? `#1 // ${code} // Leader` : `#${rank} // ${code}`}
                </span>

                <div className={styles.featureBody}>
                    {/* Stemma in alto a sinistra, in trasparenza: il nome lo copre appena (5%) */}
                    <div className={styles.featureHead}>
                        {logo && <img src={logo} alt="" className={styles.featureLogo} aria-hidden="true" />}
                        <span className={styles.featureTeam}>
                            <span className={styles.teamSwatch} aria-hidden="true" />
                            {player.team_name}
                        </span>
                    </div>
                    <h3 className={styles.featureName}>
                        <FitName comfy={rank > 1 ? 6 : 8} min={0.5}>{player.name}</FitName>
                    </h3>
                </div>

                <div className={styles.featureValue}>
                    <strong>{value}</strong>
                    <span>{label}</span>
                </div>
            </div>
        </div>
    );
}

type BoardConfig = {
    players: PlayerLeader[];
    sortKey: SortKey;
    title: string;
    icon: ReactNode;
    index: string;
    code: string;
    ghost: string;
    tone: 'light' | 'dark';
    flip?: boolean;
    withArt?: boolean;
};

export default function StatsPage() {
    const { t } = useLanguage();
    const { seasonQuery, seasonsLoading, selectedSeason } = useSeason();
    const [stats, setStats] = useState<PlayerStatsBoard | null>(null);
    const [loading, setLoading] = useState(true);
    const hasStarArt = useArt(ART.starPlayer);

    // Statistiche della stagione consultata
    useEffect(() => {
        if (seasonsLoading) return;
        let cancelled = false;
        fetch(`/api/stats${seasonQuery}`)
            .then(res => res.json())
            .then(data => {
                if (cancelled) return;
                setStats(data.playerStats ?? null);
                setLoading(false);
            })
            .catch(err => {
                console.error(err);
                if (!cancelled) setLoading(false);
            });
        return () => { cancelled = true; };
    }, [seasonQuery, seasonsLoading]);

    if (loading) return <div className="loading-state">Scouting player stats...</div>;

    const seasonCode = `S${pad(selectedSeason?.number ?? 1)}`;

    // Sezione numerata della Hall of Fame: capoclassifica in grande + inseguitori in righe smussate
    const renderBoard = ({ players, sortKey, title, icon, index, code, ghost, tone, flip, withArt }: BoardConfig) => {
        const sortColumn = STAT_COLUMNS.find(c => c.key === sortKey)!;
        const leader = players[0];
        // Secondo e terzo hanno la loro card con la foto, più piccola; dal quarto in giù le righe
        const podium = players.slice(1, 3);
        const chasers = players.slice(3);
        const isLight = tone === 'light';
        const leaderFigure = leader?.photo_cutout_url || null;
        // Se il capoclassifica ha la sua figura, è lui il protagonista: niente illustrazione generica
        const showArt = withArt && hasStarArt && !leaderFigure;
        const shot = SHOTS[sortKey];

        return (
            <section
                key={sortKey}
                className={[
                    'bleed',
                    styles.band,
                    isLight ? styles.bandLight : styles.bandDark,
                    flip ? styles.flip : '',
                    showArt ? styles.withArt : '',
                ].filter(Boolean).join(' ')}
            >
                <div className={styles.bandBg} aria-hidden="true">
                    {!isLight && <Shards variant="band" className={styles.bandShards} />}
                    <span className={`ghost-text ${isLight ? 'on-light' : ''} ${styles.ghost}`}>{ghost}</span>
                </div>

                <div className={styles.inner}>
                    <SectionTitle
                        index={index}
                        on={tone}
                        align={flip ? 'right' : 'left'}
                        micro={`${seasonCode} // ${code}`}
                        title={title}
                        action={<span className={`tag ${isLight ? 'tag-red' : ''} ${styles.boardTag}`}>{sortColumn.label}</span>}
                    />

                    <div className={styles.boardGrid}>
                        {showArt && (
                            <div className={styles.artCol} aria-hidden="true">
                                <img src={ART.starPlayer} alt="" className={styles.starArt} />
                            </div>
                        )}

                        <div className={styles.featureCol}>
                            {leader ? (
                                <FeatureCard
                                    player={leader}
                                    value={sortColumn.value(leader)}
                                    label={sortColumn.label}
                                    icon={icon}
                                    code={code}
                                    shot={shot}
                                    mirror={flip}
                                />
                            ) : (
                                <p className={styles.noData}>NO DATA</p>
                            )}
                        </div>

                        <div className={styles.rowsCol}>
                            {podium.length > 0 && (
                                <div className={styles.podium}>
                                    {podium.map((p, idx) => (
                                        <FeatureCard
                                            key={p.id}
                                            player={p}
                                            value={sortColumn.value(p)}
                                            label={sortColumn.label}
                                            icon={icon}
                                            code={code}
                                            shot={shot}
                                            mirror={flip}
                                            rank={idx + 2}
                                        />
                                    ))}
                                </div>
                            )}
                            {chasers.length > 0 && (
                                <div className={styles.rowsHead} aria-hidden="true">
                                    <span>#</span>
                                    <span>{t.stats.thPlayer}</span>
                                    <span>{sortColumn.label}</span>
                                </div>
                            )}
                            {chasers.length > 0 ? (
                                <ol className={styles.rows} start={4}>
                                    {chasers.map((p, idx) => (
                                        <li
                                            key={p.id}
                                            className={`chamfer ${styles.row}`}
                                            style={{ ['--team' as string]: p.primary_color || 'var(--bb-slate-500)' }}
                                        >
                                            <span className={styles.rowPos}>{pad(idx + 4)}</span>
                                            <span className={styles.rowText}>
                                                <span className={styles.rowName}>{p.name}</span>
                                                <span className={styles.rowTeam}>{p.team_name}</span>
                                            </span>
                                            <span className={styles.rowValue}>{sortColumn.value(p)}</span>
                                        </li>
                                    ))}
                                </ol>
                            ) : podium.length === 0 && (
                                <p className={styles.noData}>NO DATA</p>
                            )}
                        </div>
                    </div>
                </div>
            </section>
        );
    };

    return (
        <div className={styles.page}>
            <PageHeader title={t.stats.title} kicker={selectedSeason?.name} icon={<Target size={44} />} tone="slate" />

            {!stats || ![stats.scorers, stats.killers, stats.mvps, stats.spp, stats.passers ?? [], stats.interceptors ?? []].some(list => list.length) ? (
                <div className={`card ${styles.emptyCard}`}>
                    <p className={styles.emptyText}>{t.stats.noStats}</p>
                </div>
            ) : (
                <div className={styles.bands}>
                    {renderBoard({
                        players: stats.scorers, sortKey: 'td', title: t.stats.topScorers, icon: <Star size={30} />,
                        index: '01', code: 'Touchdowns', ghost: 'Scorers', tone: 'light', withArt: true,
                    })}
                    {renderBoard({
                        players: stats.killers, sortKey: 'cas', title: t.stats.topKillers, icon: <Skull size={30} />,
                        index: '02', code: 'Casualties', ghost: 'Killers', tone: 'dark', flip: true,
                    })}
                    {renderBoard({
                        players: stats.mvps, sortKey: 'mvp', title: t.stats.mostMvps, icon: <Trophy size={30} />,
                        index: '03', code: 'Most valuable', ghost: 'MVP', tone: 'light',
                    })}
                    {renderBoard({
                        players: stats.spp, sortKey: 'spp', title: t.stats.topExperience, icon: <Star size={30} />,
                        index: '04', code: 'Star player points', ghost: 'Legends', tone: 'dark', flip: true,
                    })}
                    {renderBoard({
                        players: stats.passers ?? [], sortKey: 'cmp', title: t.stats.topPassers, icon: <Send size={30} />,
                        index: '05', code: 'Completions', ghost: 'Passers', tone: 'light',
                    })}
                    {renderBoard({
                        players: stats.interceptors ?? [], sortKey: 'int', title: t.stats.topInterceptors, icon: <Hand size={30} />,
                        index: '06', code: 'Interceptions', ghost: 'Thieves', tone: 'dark', flip: true,
                    })}
                </div>
            )}
        </div>
    );
}
