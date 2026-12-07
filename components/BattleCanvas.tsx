import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArmyStack } from '../types';
import { useGameStore } from '../store/gameStore';
import { PLAYBACK_STEP_MS } from '../store/battleStore';
import { BATTLE_QUALITY } from '../lib/battleQuality';
import { BattleParticle, Engagement, Team } from '../lib/battle/types';
import { BattlePerfFrame, BattlePerfTracker, drawPerfOverlay } from '../lib/battle/perf';
import { effectCount, updateAndDrawEffects } from '../lib/battle/effects';
import { dim32 } from '../lib/battle/color';
import { PixelLayer } from '../lib/battle/pixelLayer';
import { BattleSim } from '../lib/battle/battleSim';
import { computeLayouts, makeLayoutContext } from '../lib/battle/spawn';
import { CorpseLayer } from '../lib/battle/corpseLayer';
import { dotSize, drawBanners, drawDeployment, drawUnitSprites2d, plotParticles } from '../lib/battle/renderCanvas2d';
import { ClashHeat } from '../lib/battle/clashHeat';

interface BattleCanvasProps {
    playerArmy: ArmyStack[];
    enemyArmy: ArmyStack[];
    width: number;
    height: number;
    isPaused: boolean;
    playerColor: string;
    enemyColor: string;
    phase: 'DEPLOYMENT' | 'COMBAT' | 'RESULTS';
    deploymentPositions: Record<string, {x: number, y: number}>;
    onUpdatePosition: (uid: string, x: number, y: number) => void;
    engagements: Engagement[];
    /** 1/2/4/8 — regiments march and effects play at the same speed as the fight. */
    playbackSpeed: number;
    /** Side that broke and is fleeing (only after a ROUTED ending). */
    routingTeam: Team | null;
    selectedUid: string | null;
    onSelectStack: (uid: string | null) => void;
    /** Per-frame timing, for the stress page. Costs nothing when omitted. */
    onFrame?: (frame: BattlePerfFrame) => void;
    /** Run frames back to back instead of on the display's refresh. Stress page only: measures headroom even in a background window. */
    uncapped?: boolean;
}

const TIME_BASE_SPEED = 0.3;
const CORPSE_DIM = 0.32;
const MIN_HIT = 30;

export const BattleCanvas = ({
    playerArmy, enemyArmy, width, height, isPaused, playerColor, enemyColor, phase,
    deploymentPositions, onUpdatePosition, engagements, playbackSpeed, routingTeam, selectedUid, onSelectStack, onFrame, uncapped = false,
}: BattleCanvasProps) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const quality = useGameStore(s => s.settings.graphics);
    const qualityConfig = BATTLE_QUALITY[quality];
    const showPerf = quality === 'BENCHMARK';
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    // Battle state lives in refs: mutated every frame, never triggers React renders
    const simRef = useRef(new BattleSim());
    const corpseLayerRef = useRef(new CorpseLayer());
    const perfTrackerRef = useRef(new BattlePerfTracker());
    const dotLayerRef = useRef(new PixelLayer());
    const heatRef = useRef(new ClashHeat());
    const countsRef = useRef(new Map<string, number>());
    const animationFrameRef = useRef(0);
    const lastTimeRef = useRef(0);
    /** Draw every n-th dot when the machine cannot keep up. 1 = everything. */
    const strideRef = useRef(1);
    const loadRef = useRef({ ema: 0, over: 0, under: 0 });
    const sizeRef = useRef({ width, height });

    // Live props for the rAF loop, so it doesn't restart on every playback step
    const livePlayerArmy = useRef(playerArmy);
    const liveEnemyArmy = useRef(enemyArmy);
    const livePositions = useRef(deploymentPositions);
    const livePaused = useRef(isPaused);
    const liveSpeed = useRef(playbackSpeed);
    const liveRouting = useRef(routingTeam);
    livePlayerArmy.current = playerArmy;
    liveEnemyArmy.current = enemyArmy;
    livePositions.current = deploymentPositions;
    livePaused.current = isPaused;
    liveSpeed.current = playbackSpeed;
    liveRouting.current = routingTeam;
    const liveOnFrame = useRef(onFrame);
    liveOnFrame.current = onFrame;

    const [draggingId, setDraggingId] = useState<string | null>(null);
    const dragOffset = useRef({ x: 0, y: 0 });

    // --- INPUT (deployment): hit-test the real block footprint ---
    const layouts = useMemo(() => {
        const layoutCtx = makeLayoutContext(playerArmy, enemyArmy, { width, height, dpr, maxPerSide: qualityConfig.maxVisiblePerSide, quality });
        return { PLAYER: computeLayouts(playerArmy, 'PLAYER', layoutCtx), ENEMY: computeLayouts(enemyArmy, 'ENEMY', layoutCtx) };
    }, [playerArmy, enemyArmy, width, height, dpr, quality]);
    const liveLayouts = useRef(layouts);
    liveLayouts.current = layouts;

    const hitStack = (army: ArmyStack[], team: Team, x: number, y: number) => {
        return army.find(stack => {
            const pos = livePositions.current[stack.uid];
            const layout = liveLayouts.current[team][stack.uid];
            if (!pos || !layout) return false;
            return Math.abs(x - pos.x * width) < Math.max(MIN_HIT, layout.width) / 2
                && Math.abs(y - pos.y * height) < Math.max(MIN_HIT, layout.depth) / 2;
        });
    };

    const handlePointerDown = (e: React.PointerEvent) => {
        if (phase !== 'DEPLOYMENT') return;
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect) return;
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;

        const own = hitStack(livePlayerArmy.current, 'PLAYER', x, y);
        if (own) {
            const pos = livePositions.current[own.uid];
            setDraggingId(own.uid);
            onSelectStack(own.uid);
            dragOffset.current = { x: x - pos.x * width, y: y - pos.y * height };
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            return;
        }
        const foe = hitStack(liveEnemyArmy.current, 'ENEMY', x, y);
        onSelectStack(foe ? foe.uid : null);
    };

    const handlePointerMove = (e: React.PointerEvent) => {
        if (phase !== 'DEPLOYMENT' || !draggingId) return;
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect) return;
        // A wide block stops at the edge of the field instead of hanging over it.
        const halfWidth = Math.min(0.5, (liveLayouts.current.PLAYER[draggingId]?.width ?? 0) / 2 / width);
        const minX = Math.max(0.05, halfWidth);
        const newX = Math.max(minX, Math.min(1 - minX, (e.clientX - rect.left - dragOffset.current.x) / width));
        const newY = Math.max(0.55, Math.min(0.95, (e.clientY - rect.top - dragOffset.current.y) / height));
        onUpdatePosition(draggingId, newX, newY);
    };

    const handlePointerUp = (e: React.PointerEvent) => {
        if (!draggingId) return;
        setDraggingId(null);
        (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    };

    // --- RESIZE: rescale the running battle instead of respawning it ---
    useEffect(() => {
        const prev = sizeRef.current;
        sizeRef.current = { width, height };
        const corpses = corpseLayerRef.current;
        corpses.resize(width, height, dpr);
        dotLayerRef.current.resize(width, height, dpr);
        heatRef.current.resize(width, height);
        const sim = simRef.current;
        if (!prev.width || !prev.height || sim.particles.length === 0) return;
        const sx = width / prev.width;
        const sy = height / prev.height;
        for (const f of sim.formations) {
            f.x *= sx; f.y *= sy;
            f.speed *= sy; f.range *= sy;
        }
        for (const p of sim.particles) {
            p.x *= sx; p.y *= sy;
            if (p.dead) corpses.stamp(p.x, p.y, dotSize(p.radius, dpr), dim32(p.color32, CORPSE_DIM));
        }
    }, [width, height, dpr]);

    // --- SPAWN when combat begins or quality changes ---
    useEffect(() => {
        if (phase !== 'COMBAT') return;
        simRef.current.spawn({
            playerArmy: livePlayerArmy.current,
            enemyArmy: liveEnemyArmy.current,
            positions: livePositions.current,
            width: sizeRef.current.width,
            height: sizeRef.current.height,
            maxPerSide: qualityConfig.maxVisiblePerSide,
            quality,
            dpr,
            playerColor,
            enemyColor,
        }, qualityConfig.maxEffects);
        corpseLayerRef.current.clear();
        heatRef.current.clear();
        strideRef.current = 1;
        loadRef.current = { ema: 0, over: 0, under: 0 };
        lastTimeRef.current = 0;
    }, [phase, quality, playerColor, enemyColor]);

    // --- LOSSES: each playback step's counts top up the kill queue ---
    useEffect(() => {
        if (phase === 'DEPLOYMENT') return;
        simRef.current.queueLosses(playerArmy, enemyArmy);
    }, [playerArmy, enemyArmy, phase]);

    // --- RESULTS: no dot outlives the result. Whatever is still owed falls now. ---
    useEffect(() => {
        if (phase !== 'RESULTS') return;
        const sim = simRef.current;
        sim.flushKills(victim => {
            corpseLayerRef.current.stamp(victim.x, victim.y, dotSize(victim.radius, dpr), dim32(victim.color32, CORPSE_DIM));
        });
    }, [phase, dpr]);

    // --- ENGAGEMENTS: which regiment marches on which, and who is taking melee hits ---
    useEffect(() => {
        simRef.current.setEngagements(engagements);
    }, [engagements, phase]);

    // --- MAIN LOOP ---
    useEffect(() => {
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d');
        if (!canvas || !ctx) return;

        let stopped = false;
        const channel = uncapped ? new MessageChannel() : null;
        const schedule = () => {
            if (channel) channel.port2.postMessage(0);
            else animationFrameRef.current = requestAnimationFrame(loop);
        };

        // Dots are only a picture of the real armies: if drawing them blows the frame budget for a
        // couple of seconds, draw fewer; if there is plenty of room again, bring them back.
        const budget = 1000 / qualityConfig.targetFps;
        const adaptDetail = (workMs: number) => {
            const load = loadRef.current;
            load.ema = load.ema * 0.9 + workMs * 0.1;
            if (load.ema > budget * 0.85) { load.over++; load.under = 0; } else if (load.ema < budget * 0.35) { load.under++; load.over = 0; } else { load.over = 0; load.under = 0; }
            if (load.over > 120 && strideRef.current < 4) { strideRef.current++; load.over = 0; }
            if (load.under > 300 && strideRef.current > 1) { strideRef.current--; load.under = 0; }
        };

        const onDeath = (victim: BattleParticle) => {
            const sim = simRef.current;
            corpseLayerRef.current.stamp(victim.x, victim.y, dotSize(victim.radius, dpr), dim32(victim.color32, CORPSE_DIM));
            heatRef.current.add(victim.x, victim.y);
            for (let g = 0; g < 3; g++) {
                sim.fx.gore.add(victim.x, victim.y, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3, victim.color32);
            }
        };

        const loop = (timestamp: number) => {
            if (stopped) return;
            const frameStart = performance.now();
            if (!lastTimeRef.current) lastTimeRef.current = timestamp;
            const rawDt = timestamp - lastTimeRef.current;
            lastTimeRef.current = timestamp;
            const paused = livePaused.current;
            const speed = liveSpeed.current;
            const battleMs = paused ? 0 : Math.min(rawDt, 64) * speed;
            const dt = Math.min(rawDt, 64) / 16.66;
            const timeScale = paused ? 0 : TIME_BASE_SPEED * dt * speed;

            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.fillStyle = '#050505';
            ctx.fillRect(0, 0, width, height);

            if (phase === 'DEPLOYMENT') {
                drawDeployment(ctx, {
                    width, height,
                    playerArmy: livePlayerArmy.current,
                    enemyArmy: liveEnemyArmy.current,
                    positions: livePositions.current,
                    playerColor, enemyColor, draggingId, selectedUid,
                    layouts: liveLayouts.current,
                });
                schedule();
                return;
            }

            const sim = simRef.current;
            const particles = sim.particles;
            const fx = sim.fx;
            const corpses = corpseLayerRef.current;
            const dots = dotLayerRef.current;
            const simStart = performance.now();

            if (!paused) {
                // Show each step's deaths within the ~100 ms they happened in. A one-tick slaughter looks like one.
                const share = Math.min(1, rawDt / (PLAYBACK_STEP_MS * 0.8));
                sim.step(battleMs, share, liveRouting.current, onDeath);
            }
            const simMs = performance.now() - simStart;

            ctx.save();
            if (fx.shake > 0) {
                ctx.translate((Math.random() - 0.5) * fx.shake, (Math.random() - 0.5) * fx.shake);
                if (!paused) {
                    fx.shake *= Math.pow(0.9, dt);
                    if (fx.shake < 0.5) fx.shake = 0;
                }
            }

            heatRef.current.step(battleMs);
            heatRef.current.draw(ctx, width, height);
            const useSprites2d = particles.length <= 4500 && strideRef.current === 1;
            if (!useSprites2d) corpses.drawTo(ctx, width, height);
            dots.clear();
            fx.gore.updateAndPlot(dots, timeScale);
            if (!useSprites2d) plotParticles(dots, particles, dpr, strideRef.current);
            dots.flush();
            dots.drawTo(ctx, width, height);
            if (useSprites2d) drawUnitSprites2d(ctx, particles, sim.formations, timestamp * 0.001);

            const effectsStart = performance.now();
            updateAndDrawEffects(ctx, fx, timeScale, qualityConfig.maxEffects);
            const effectsMs = performance.now() - effectsStart;
            ctx.restore();

            const counts = countsRef.current;
            counts.clear();
            for (const st of livePlayerArmy.current) counts.set(st.uid, st.count);
            for (const st of liveEnemyArmy.current) counts.set(st.uid, st.count);
            drawBanners(ctx, { formations: sim.formations, visuals: sim.visuals, counts, playerColor, enemyColor, width, height });

            if (showPerf || liveOnFrame.current) {
                const alive = sim.aliveCount();
                const frameMs = performance.now() - frameStart;
                const frame: BattlePerfFrame = {
                    frameMs, simMs, effectsMs,
                    renderMs: Math.max(0, frameMs - simMs - effectsMs),
                    activeParticles: alive,
                    deadParticles: particles.length - alive,
                    effects: effectCount(fx),
                    intervalMs: rawDt,
                };
                liveOnFrame.current?.(frame);
                if (showPerf) {
                    perfTrackerRef.current.push(frame);
                    drawPerfOverlay(ctx, perfTrackerRef.current.average());
                }
            }

            if (!uncapped && !paused) adaptDetail(performance.now() - frameStart);
            if (strideRef.current > 1) {
                ctx.fillStyle = 'rgba(0,0,0,0.6)';
                ctx.fillRect(width - 128, 8, 120, 18);
                ctx.fillStyle = '#d1d5db';
                ctx.font = '11px monospace';
                ctx.textAlign = 'left';
                ctx.textBaseline = 'alphabetic';
                ctx.fillText('reduced detail', width - 120, 21);
            }

            schedule();
        };

        if (channel) channel.port1.onmessage = () => loop(performance.now());
        schedule();
        return () => {
            stopped = true;
            cancelAnimationFrame(animationFrameRef.current);
            channel?.port1.close();
        };
    }, [width, height, dpr, phase, quality, playerColor, enemyColor, draggingId, selectedUid, showPerf, uncapped]);

    return (
        <canvas
            ref={canvasRef}
            width={Math.round(width * dpr)}
            height={Math.round(height * dpr)}
            style={{ width, height }}
            className="bg-black touch-none"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={handlePointerUp}
        />
    );
};
