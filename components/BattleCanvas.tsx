import React, { useEffect, useRef, useState } from 'react';
import { ArmyStack } from '../types';
import { useGameStore } from '../store/gameStore';
import { PLAYBACK_STEP_MS } from '../store/battleStore';
import { BATTLE_QUALITY } from '../lib/battleQuality';
import { BattleParticle, Engagement, Team } from '../lib/battle/types';
import { BattlePerfFrame, BattlePerfTracker, drawPerfOverlay } from '../lib/battle/perf';
import { updateAndDrawEffects } from '../lib/battle/effects';
import { DotSpriteCache } from '../lib/battle/dotSprites';
import { BattleSim } from '../lib/battle/battleSim';
import { globalVisualScale, stackLayout } from '../lib/battle/spawn';
import { CorpseLayer } from '../lib/battle/corpseLayer';
import { drawDeployment, drawParticles } from '../lib/battle/renderCanvas2d';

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
const CORPSE_COLOR = '#1a0505';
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
    const dotSpritesRef = useRef(new DotSpriteCache());
    const animationFrameRef = useRef(0);
    const lastTimeRef = useRef(0);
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
    const hitStack = (army: ArmyStack[], x: number, y: number) => {
        const scale = globalVisualScale(livePlayerArmy.current, liveEnemyArmy.current, qualityConfig.maxVisiblePerSide);
        return army.find(stack => {
            const pos = livePositions.current[stack.uid];
            if (!pos) return false;
            const layout = stackLayout(stack, army, scale, quality);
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

        const own = hitStack(livePlayerArmy.current, x, y);
        if (own) {
            const pos = livePositions.current[own.uid];
            setDraggingId(own.uid);
            onSelectStack(own.uid);
            dragOffset.current = { x: x - pos.x * width, y: y - pos.y * height };
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            return;
        }
        const foe = hitStack(liveEnemyArmy.current, x, y);
        onSelectStack(foe ? foe.uid : null);
    };

    const handlePointerMove = (e: React.PointerEvent) => {
        if (phase !== 'DEPLOYMENT' || !draggingId) return;
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect) return;
        const newX = Math.max(0.05, Math.min(0.95, (e.clientX - rect.left - dragOffset.current.x) / width));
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
            if (p.dead) corpses.stamp(dotSpritesRef.current.get(CORPSE_COLOR, p.radius), p.x, p.y);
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
            playerColor,
            enemyColor,
        });
        corpseLayerRef.current.clear();
        lastTimeRef.current = 0;
    }, [phase, quality, playerColor, enemyColor]);

    // --- LOSSES: each playback step's counts top up the kill queue ---
    useEffect(() => {
        if (phase === 'DEPLOYMENT') return;
        simRef.current.queueLosses(playerArmy, enemyArmy);
    }, [playerArmy, enemyArmy, phase]);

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
                    maxPerSide: qualityConfig.maxVisiblePerSide,
                    quality,
                });
                schedule();
                return;
            }

            const sim = simRef.current;
            const particles = sim.particles;
            const fx = sim.fx;
            const sprites = dotSpritesRef.current;
            const simStart = performance.now();

            if (!paused) {
                // Show each step's deaths within the ~100 ms they happened in. A one-tick slaughter looks like one.
                const share = Math.min(1, rawDt / (PLAYBACK_STEP_MS * 0.8));
                sim.step(battleMs, share, liveRouting.current, victim => {
                    corpseLayerRef.current.stamp(sprites.get(CORPSE_COLOR, victim.radius), victim.x, victim.y);
                    for (let g = 0; g < 3; g++) {
                        fx.gore.push({ x: victim.x, y: victim.y, vx: (Math.random() - 0.5) * 3, vy: (Math.random() - 0.5) * 3, life: 1.0, color: victim.color });
                    }
                });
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

            ctx.drawImage(corpseLayerRef.current.canvas, 0, 0, width, height);
            drawParticles(ctx, particles, sprites);

            const effectsStart = performance.now();
            updateAndDrawEffects(ctx, fx, timeScale, qualityConfig.maxEffects);
            const effectsMs = performance.now() - effectsStart;
            ctx.restore();

            if (showPerf || liveOnFrame.current) {
                let alive = 0;
                for (let i = 0; i < particles.length; i++) if (!particles[i].dead) alive++;
                const frameMs = performance.now() - frameStart;
                const frame: BattlePerfFrame = {
                    frameMs, simMs, effectsMs,
                    renderMs: Math.max(0, frameMs - simMs - effectsMs),
                    activeParticles: alive,
                    deadParticles: particles.length - alive,
                    effects: fx.gore.length + fx.projectiles.length + fx.beams.length + fx.explosions.length + fx.breath.length,
                    intervalMs: rawDt,
                };
                liveOnFrame.current?.(frame);
                if (showPerf) {
                    perfTrackerRef.current.push(frame);
                    drawPerfOverlay(ctx, perfTrackerRef.current.average());
                }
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
