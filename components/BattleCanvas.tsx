
import React, { useEffect, useRef, useState } from 'react';
import { ArmyStack, UNIT_DEFINITIONS, FactionId, UnitSpecial } from '../types';
import { useGameStore } from '../store/gameStore';
import { BATTLE_QUALITY } from '../lib/battleQuality';
import { BattleParticle as Particle, Beam, BreathParticle, Explosion, GoreParticle, PressureCell, Projectile, Team } from '../lib/battle/types';
import { getFormationDiscipline, getUnitRole, isUnitFlying } from '../lib/battle/roles';
import { BattlePerfTracker, drawPerfOverlay } from '../lib/battle/perf';
import { trimCapped } from '../lib/battle/effects';
import { DotSpriteCache } from '../lib/battle/dotSprites';
import { applyStackLoss, BattleParticleIndex } from '../lib/battle/deaths';

interface BattleCanvasProps {
    playerArmy: ArmyStack[];
    enemyArmy: ArmyStack[];
    width: number;
    height: number;
    isPaused: boolean;
    playerColor: string;
    enemyColor: string;
    battleStarted: boolean; 
    phase: 'DEPLOYMENT' | 'COMBAT' | 'RESULTS';
    deploymentPositions: Record<string, {x: number, y: number}>;
    onUpdatePosition: (uid: string, x: number, y: number) => void;
}

const getGridIndex = (gx: number, gy: number, columns: number) => gy * columns + gx;

export const BattleCanvas = ({ playerArmy, enemyArmy, width, height, isPaused, playerColor, enemyColor, battleStarted, phase, deploymentPositions, onUpdatePosition }: BattleCanvasProps) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    
    // Get graphics quality from store
    const quality = useGameStore(s => s.settings.graphics);

    // Systems
    const particlesRef = useRef<Particle[]>([]);
    const goreRef = useRef<GoreParticle[]>([]);
    const projectilesRef = useRef<Projectile[]>([]);
    const beamsRef = useRef<Beam[]>([]);
    const explosionsRef = useRef<Explosion[]>([]);
    const breathRef = useRef<BreathParticle[]>([]);
    const perfTrackerRef = useRef(new BattlePerfTracker());
    const dotSpritesRef = useRef(new DotSpriteCache());
    const particleIndexRef = useRef<BattleParticleIndex>({ byStackId: new Map() });
    
    // Interaction State
    const [draggingId, setDraggingId] = useState<string | null>(null);
    const dragOffset = useRef({ x: 0, y: 0 });

    // Screen Shake Ref (Current Intensity)
    const shakeRef = useRef<number>(0);
    const lastTimeRef = useRef<number>(0);
    
    const animationFrameRef = useRef<number>(0);
    const armySnapshotRef = useRef<{p: ArmyStack[], e: ArmyStack[]}>({ p: [], e: [] });

    // Refs for live data access
    const livePlayerArmy = useRef(playerArmy);
    const liveEnemyArmy = useRef(enemyArmy);
    const liveBattleStarted = useRef(battleStarted);
    const livePositions = useRef(deploymentPositions);

    useEffect(() => {
        livePlayerArmy.current = playerArmy;
        liveEnemyArmy.current = enemyArmy;
        liveBattleStarted.current = battleStarted;
        livePositions.current = deploymentPositions;
    }, [playerArmy, enemyArmy, battleStarted, deploymentPositions]);

    // SETTINGS BASED PARTICLE LIMIT
    const qualityConfig = BATTLE_QUALITY[quality];
    const MAX_PARTICLES_PER_SIDE = qualityConfig.maxVisiblePerSide;
    const FORMATION_GAP = 3.5; 
    const FLUID_PRESSURE = 0.6;
    
    const TIME_BASE_SPEED = 0.3; 

    // --- INPUT HANDLERS (Deployment) ---
    const handlePointerDown = (e: React.PointerEvent) => {
        if (phase !== 'DEPLOYMENT') return;
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect) return;
        
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        
        // Find if clicked on a player stack box
        // Box size approx 40x40 centered on position
        const boxSize = 40;
        
        const clickedStack = livePlayerArmy.current.find(stack => {
            const pos = livePositions.current[stack.uid];
            if (!pos) return false;
            const px = pos.x * width;
            const py = pos.y * height;
            return Math.abs(x - px) < boxSize / 2 && Math.abs(y - py) < boxSize / 2;
        });

        if (clickedStack) {
            const pos = livePositions.current[clickedStack.uid];
            setDraggingId(clickedStack.uid);
            dragOffset.current = { x: x - (pos.x * width), y: y - (pos.y * height) };
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
        }
    };

    const handlePointerMove = (e: React.PointerEvent) => {
        if (phase !== 'DEPLOYMENT' || !draggingId) return;
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect) return;

        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;

        // Calculate new normalized position
        let newX = (x - dragOffset.current.x) / width;
        let newY = (y - dragOffset.current.y) / height;

        // Bounds: Player is bottom half (roughly > 0.55)
        newX = Math.max(0.05, Math.min(0.95, newX)); 
        newY = Math.max(0.55, Math.min(0.95, newY));

        onUpdatePosition(draggingId, newX, newY);
    };

    const handlePointerUp = (e: React.PointerEvent) => {
        if (draggingId) {
            setDraggingId(null);
            (e.target as HTMLElement).releasePointerCapture(e.pointerId);
        }
    };

    // Initialize Particles when phase switches to COMBAT OR when quality changes
    useEffect(() => {
        if (phase !== 'COMBAT') return;

        const particles: Particle[] = [];
        const byStackId = new Map<string, number[]>();
        let pId = 0;

        // --- GLOBAL SCALING LOGIC ---
        // Calculate the compression ratio based on the LARGEST army to ensure
        // visual size differences between armies are preserved.
        const playerTotal = playerArmy.reduce((acc, s) => acc + s.count, 0);
        const enemyTotal = enemyArmy.reduce((acc, s) => acc + s.count, 0);
        const maxArmySize = Math.max(playerTotal, enemyTotal);
        
        // If the largest army exceeds the limit, determine a reduction ratio.
        // Otherwise, ratio is 1 (1:1 scale).
        const globalScale = maxArmySize > MAX_PARTICLES_PER_SIDE ? MAX_PARTICLES_PER_SIDE / maxArmySize : 1.0;

        const initSide = (army: ArmyStack[], team: Team) => {
            const totalUnits = army.reduce((acc, s) => acc + s.count, 0);
            
            // Dynamic density scaling: if density is very high, reduce particle size to prevent solid blocks.
            let densityMod = 1.0;
            if (quality === 'BENCHMARK' && totalUnits > 10000) {
                densityMod = 0.5;
            } else {
                densityMod = totalUnits > 100000 ? 0.7 : totalUnits > 10000 ? 0.9 : 1.0;
            }

            const baseTeamColor = team === 'PLAYER' ? playerColor : enemyColor;

            army.forEach((stack, stackIndex) => {
                const def = UNIT_DEFINITIONS[stack.defId];
                if (!def) return;

                const pos = livePositions.current[stack.uid];
                // Fallback if pos missing
                const startX = pos ? pos.x * width : width / 2;
                const startY = pos ? pos.y * height : (team === 'PLAYER' ? height - 50 : 50);

                // Apply Global Scale here instead of local ratio
                const visualCount = Math.ceil(stack.count * globalScale);
                const color = baseTeamColor;
                
                const baseSize = def.baseStats.hp > 100 ? 2.5 : def.baseStats.hp > 40 ? 1.8 : 1.2;
                const size = Math.max(0.5, baseSize * densityMod); // allow smaller min size for extreme

                const role = getUnitRole(stack.defId);
                const isFlying = isUnitFlying(stack.defId);
                const discipline = getFormationDiscipline(stack.defId);
                
                let range = 20; 
                if (role === 'RANGED') range = 300; 
                if (role === 'MAGIC') range = 250;
                if (stack.defId.includes('dragon')) range = 180;

                const massDrag = def.baseStats.hp > 100 ? 0.82 : def.baseStats.hp > 40 ? 0.92 : 1.0;
                const speedFactor = (def.baseStats.speed || 5) * 0.04 * massDrag;
                const cols = Math.ceil(Math.sqrt(visualCount * 3.0)); 

                for (let i = 0; i < visualCount; i++) {
                    const col = i % cols;
                    const row = Math.floor(i / cols);
                    // Center the formation on the start point
                    const offsetX = (col * FORMATION_GAP) - ((cols * FORMATION_GAP) / 2);
                    const offsetY = (row * FORMATION_GAP) - ((Math.ceil(visualCount/cols) * FORMATION_GAP) / 2);

                    const slotX = startX + offsetX;
                    const slotY = startY + offsetY;
                    const px = slotX + (Math.random() * 4);
                    const py = slotY + (Math.random() * 4);

                    const particleIndex = particles.length;
                    particles.push({
                        id: pId++,
                        stackId: stack.uid,
                        defId: stack.defId,
                        x: px,
                        y: py,
                        vx: 0,
                        vy: 0,
                        team,
                        color,
                        radius: size,
                        dead: false,
                        maxHp: def.baseStats.hp,
                        currentHp: def.baseStats.hp,
                        role,
                        isFlying,
                        range,
                        cooldown: Math.random() * 100,
                        maxCooldown: 100 + Math.random() * 50,
                        speedFactor,
                        discipline,
                        slotX,
                        slotY
                    });
                    const stackParticles = byStackId.get(stack.uid) ?? [];
                    stackParticles.push(particleIndex);
                    byStackId.set(stack.uid, stackParticles);
                }
            });
        };

        initSide(playerArmy, 'PLAYER');
        initSide(enemyArmy, 'ENEMY');

        particlesRef.current = particles;
        particleIndexRef.current = { byStackId };
        // Only snapshot if not already done (prevents HP reset on setting change mid-battle)
        if (armySnapshotRef.current.p.length === 0) {
            armySnapshotRef.current = { 
                p: JSON.parse(JSON.stringify(playerArmy)), 
                e: JSON.parse(JSON.stringify(enemyArmy)) 
            };
        }
        
        projectilesRef.current = [];
        beamsRef.current = [];
        goreRef.current = [];
        explosionsRef.current = [];
        breathRef.current = [];
        shakeRef.current = 0;
        lastTimeRef.current = 0; 
    }, [phase, width, height, playerColor, enemyColor, quality]); // Re-run when quality changes

    // Main Loop
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const loop = (timestamp: number) => {
            const frameStart = performance.now();
            let simMs = 0;
            let effectsMs = 0;
            // --- DELTA TIME CALCULATION ---
            if (!lastTimeRef.current) lastTimeRef.current = timestamp;
            const rawDt = timestamp - lastTimeRef.current;
            lastTimeRef.current = timestamp;
            
            // Normalize DT: 1.0 represents 16.6ms (60fps)
            // Clamp DT to avoid explosion on tab resume (max 4 frames)
            const dt = Math.min(rawDt, 64) / 16.66;
            
            // Apply Speed Constant
            const timeScale = TIME_BASE_SPEED * dt;

            // --- DRAW BACKGROUND ---
            ctx.fillStyle = '#050505';
            ctx.fillRect(0, 0, width, height);

            // --- DEPLOYMENT PHASE RENDER ---
            if (phase === 'DEPLOYMENT') {
                // Draw Zones
                ctx.fillStyle = 'rgba(255, 0, 0, 0.05)'; // Player Zone (Bottom)
                ctx.fillRect(0, height * 0.55, width, height * 0.45);
                ctx.strokeStyle = '#331111';
                ctx.lineWidth = 2;
                ctx.setLineDash([5, 5]);
                ctx.beginPath();
                ctx.moveTo(0, height * 0.55);
                ctx.lineTo(width, height * 0.55);
                ctx.stroke();
                ctx.setLineDash([]);

                const drawSquad = (army: ArmyStack[], isPlayer: boolean) => {
                    army.forEach(stack => {
                        const def = UNIT_DEFINITIONS[stack.defId];
                        if (!def) return;
                        const pos = livePositions.current[stack.uid];
                        if (!pos) return;

                        const x = pos.x * width;
                        const y = pos.y * height;
                        const size = 30;

                        // Draw Selection Box
                        ctx.fillStyle = isPlayer ? '#111' : '#111';
                        ctx.fillRect(x - size/2, y - size/2, size, size);
                        
                        ctx.strokeStyle = isPlayer ? playerColor : enemyColor;
                        ctx.lineWidth = draggingId === stack.uid ? 3 : 1;
                        ctx.strokeRect(x - size/2, y - size/2, size, size);

                        // Draw Type Indicator (Letter)
                        ctx.fillStyle = isPlayer ? '#fff' : '#aaa';
                        ctx.font = 'bold 12px sans-serif';
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'middle';
                        ctx.fillText(def.name.substring(0, 2).toUpperCase(), x, y);

                        // Count
                        ctx.font = '10px sans-serif';
                        ctx.fillStyle = isPlayer ? '#aaa' : '#666';
                        ctx.fillText(stack.count.toString(), x, y + size/2 + 10);
                        
                        // Role Indicator
                        const role = getUnitRole(stack.defId);
                        const roleIcon = role === 'RANGED' ? '🏹' : role === 'MAGIC' ? '✨' : '⚔️';
                        ctx.font = '10px sans-serif';
                        ctx.fillText(roleIcon, x, y - size/2 - 8);
                    });
                };

                drawSquad(livePlayerArmy.current, true);
                drawSquad(liveEnemyArmy.current, false);

                // Instructions
                ctx.fillStyle = '#666';
                ctx.font = '12px sans-serif';
                ctx.textAlign = 'center';
                ctx.fillText("DRAG SQUADS TO POSITION", width * 0.5, height - 20);

                animationFrameRef.current = requestAnimationFrame(loop);
                return;
            }

            // --- COMBAT PHASE RENDER ---
            
            if (isPaused) {
                // Still request frame to keep loop alive but don't update physics
                lastTimeRef.current = timestamp; // Prevent delta accumulation
                animationFrameRef.current = requestAnimationFrame(loop);
                return;
            }

            const simStart = performance.now();

            // --- 1. SYNC DEATHS ---
            if (liveBattleStarted.current) {
                const syncDeaths = (currentStacks: ArmyStack[], team: 'PLAYER' | 'ENEMY') => {
                    const snapshot = team === 'PLAYER' ? armySnapshotRef.current.p : armySnapshotRef.current.e;
                    const teamColor = team === 'PLAYER' ? playerColor : enemyColor;

                    currentStacks.forEach(curr => {
                        const snap = snapshot.find(s => s.uid === curr.uid);
                        if (snap && curr.count < snap.count) {
                            const diff = snap.count - curr.count;
                            const lossRatio = diff / snap.count;
                            const particleIndices = particleIndexRef.current.byStackId.get(curr.uid) ?? [];

                            applyStackLoss(particlesRef.current, particleIndices, lossRatio, (victim) => {
                                for(let g=0; g<3; g++) {
                                    goreRef.current.push({
                                        x: victim.x, y: victim.y,
                                        vx: (Math.random() - 0.5) * 3,
                                        vy: (Math.random() - 0.5) * 3,
                                        life: 1.0,
                                        color: teamColor
                                    });
                                }
                            });
                            snap.count = curr.count;
                        }
                    });
                };
                syncDeaths(livePlayerArmy.current, 'PLAYER');
                syncDeaths(liveEnemyArmy.current, 'ENEMY');
            }

            // --- PRE-RENDER: SHAKE ---
            ctx.save(); // Start Shake Transform
            if (shakeRef.current > 0) {
                const dx = (Math.random() - 0.5) * shakeRef.current;
                const dy = (Math.random() - 0.5) * shakeRef.current;
                ctx.translate(dx, dy);
                shakeRef.current *= Math.pow(0.9, dt); // Decay adjusted by DT
                if (shakeRef.current < 0.5) shakeRef.current = 0;
            }

            // Corpses
            for (let i = 0; i < particlesRef.current.length; i++) {
                const p = particlesRef.current[i];
                if (!p.dead) continue;
                const sprite = dotSpritesRef.current.get('#1a0505', p.radius);
                ctx.drawImage(sprite, p.x - sprite.width / 2, p.y - sprite.height / 2);
            }

            const activeParticles: Particle[] = [];
            for (let i = 0; i < particlesRef.current.length; i++) {
                const p = particlesRef.current[i];
                if (!p.dead) activeParticles.push(p);
            }
            
            // --- FULL COMBAT SIMULATION ---
            const gridSize = 50;
            const columns = Math.ceil(width / gridSize);
            const grid: Record<number, Particle[]> = {};
            const pressure: Record<number, PressureCell> = {};

            activeParticles.forEach(p => {
                const key = getGridIndex(Math.floor(p.x / gridSize), Math.floor(p.y / gridSize), columns);
                if (!grid[key]) grid[key] = [];
                grid[key].push(p);

                if (!pressure[key]) {
                    pressure[key] = {
                        player: 0,
                        enemy: 0,
                        playerVx: 0,
                        playerVy: 0,
                        enemyVx: 0,
                        enemyVy: 0
                    };
                }

                const cell = pressure[key];
                if (p.team === 'PLAYER') {
                    cell.player += 1;
                    cell.playerVx += p.vx;
                    cell.playerVy += p.vy;
                } else {
                    cell.enemy += 1;
                    cell.enemyVx += p.vx;
                    cell.enemyVy += p.vy;
                }
            });

            Object.values(pressure).forEach(cell => {
                if (cell.player > 0) {
                    cell.playerVx /= cell.player;
                    cell.playerVy /= cell.player;
                }
                if (cell.enemy > 0) {
                    cell.enemyVx /= cell.enemy;
                    cell.enemyVy /= cell.enemy;
                }
            });

            activeParticles.forEach(p => {
                // A. TARGETING
                let target: Particle | null = null;
                let minDist = 99999;
                
                const gx = Math.floor(p.x/gridSize);
                const gy = Math.floor(p.y/gridSize);
                const ownKey = getGridIndex(gx, gy, columns);
                const ownCell = pressure[ownKey];
                const friendlyCount = p.team === 'PLAYER' ? ownCell?.player || 0 : ownCell?.enemy || 0;
                const enemyCount = p.team === 'PLAYER' ? ownCell?.enemy || 0 : ownCell?.player || 0;
                const forwardDir = p.team === 'PLAYER' ? -1 : 1;

                for(let dx=-2; dx<=2; dx++) {
                    for(let dy=-2; dy<=2; dy++) {
                        const cell = grid[getGridIndex(gx + dx, gy + dy, columns)];
                        if (cell) {
                            cell.forEach(other => {
                                if (other.team !== p.team && !other.dead) {
                                    const d = Math.hypot(other.x - p.x, other.y - p.y);
                                    if (d < minDist) {
                                        minDist = d;
                                        target = other;
                                    }
                                }
                            });
                        }
                    }
                }

                // Default seek target: Opposite side vertically
                // Player moves UP (to 0), Enemy moves DOWN (to height)
                let targetX = target ? target.x : width / 2;
                let targetY = target ? target.y : (p.team === 'PLAYER' ? 20 : height - 20);

                // B. MOVEMENT
                let seekX = targetX;
                let seekY = targetY;

                if (target && (p.role === 'RANGED' || p.role === 'MAGIC' || p.defId.includes('dragon'))) {
                    if (minDist < p.range * 0.4) {
                        const angle = Math.atan2(target.y - p.y, target.x - p.x);
                        seekX = p.x - Math.cos(angle) * 100;
                        seekY = p.y - Math.sin(angle) * 100;
                    } else if (minDist < p.range) {
                        seekX = p.x;
                        seekY = p.y;
                    }
                }

                const dx = seekX - p.x;
                const dy = seekY - p.y;
                const distToDest = Math.sqrt(dx*dx + dy*dy);
                if (distToDest > 0) {
                    p.vx += (dx / distToDest) * p.speedFactor;
                    p.vy += (dy / distToDest) * p.speedFactor;
                }

                const slotDx = p.slotX - p.x;
                const slotDy = p.slotY - p.y;
                p.vx += slotDx * 0.0025 * p.discipline * timeScale;
                p.vy += slotDy * 0.0025 * p.discipline * timeScale;

                // C. PRESSURE FIELD
                // Dense allied cells push as a mass. Enemy density directly ahead resists;
                // weaker side cells invite flanking flow and line breaks.
                if (!p.isFlying && ownCell) {
                    const frontCell = pressure[getGridIndex(gx, gy + forwardDir, columns)];
                    const rearCell = pressure[getGridIndex(gx, gy - forwardDir, columns)];
                    const leftFront = pressure[getGridIndex(gx - 1, gy + forwardDir, columns)];
                    const rightFront = pressure[getGridIndex(gx + 1, gy + forwardDir, columns)];
                    const sideLeft = pressure[getGridIndex(gx - 1, gy, columns)];
                    const sideRight = pressure[getGridIndex(gx + 1, gy, columns)];

                    const frontEnemy = p.team === 'PLAYER' ? frontCell?.enemy || 0 : frontCell?.player || 0;
                    const rearFriendly = p.team === 'PLAYER' ? rearCell?.player || 0 : rearCell?.enemy || 0;
                    const leftEnemy = p.team === 'PLAYER' ? leftFront?.enemy || 0 : leftFront?.player || 0;
                    const rightEnemy = p.team === 'PLAYER' ? rightFront?.enemy || 0 : rightFront?.player || 0;
                    const leftFriendly = p.team === 'PLAYER' ? sideLeft?.player || 0 : sideLeft?.enemy || 0;
                    const rightFriendly = p.team === 'PLAYER' ? sideRight?.player || 0 : sideRight?.enemy || 0;

                    const localPressure = Math.min(3, (friendlyCount + rearFriendly * 0.75) / Math.max(1, frontEnemy + enemyCount * 0.35));
                    const resistance = Math.min(2.4, (frontEnemy + enemyCount * 0.5) / Math.max(1, friendlyCount));
                    const breakthrough = Math.max(0, localPressure - resistance);
                    const lockedFront = frontEnemy > friendlyCount * 0.75;
                    const flankBias = Math.max(-1.5, Math.min(1.5, (leftEnemy - rightEnemy + rightFriendly - leftFriendly) * 0.12));

                    p.vy += forwardDir * (0.012 + breakthrough * 0.024) * timeScale;
                    p.vy -= forwardDir * resistance * 0.012 * timeScale;
                    p.vx += flankBias * p.speedFactor * 0.45 * timeScale;

                    if (lockedFront && p.role === 'MELEE') {
                        p.vx += (Math.random() - 0.5) * resistance * 0.08;
                        p.vy *= 0.94;
                    }

                    const cohesionFlowX = p.team === 'PLAYER' ? ownCell.playerVx : ownCell.enemyVx;
                    const cohesionFlowY = p.team === 'PLAYER' ? ownCell.playerVy : ownCell.enemyVy;
                    p.vx += (cohesionFlowX - p.vx) * 0.015 * timeScale;
                    p.vy += (cohesionFlowY - p.vy) * 0.015 * timeScale;
                }

                // D. SEPARATION
                const neighbors = grid[ownKey] || [];
                const MAX_NEIGHBOR_CHECKS = 12;
                let checked = 0;
                for (let i = 0; i < neighbors.length && checked < MAX_NEIGHBOR_CHECKS; i++) {
                    const other = neighbors[i];
                    if (other === p) continue;
                    if (p.isFlying !== other.isFlying) continue;
                    checked++;

                    const odx = p.x - other.x;
                    const ody = p.y - other.y;
                    const odistSq = odx*odx + ody*ody;
                    const minSep = (p.radius + other.radius + 1.2); // Very tight separation
                    
                    if (odistSq < minSep * minSep && odistSq > 0) {
                        const odist = Math.sqrt(odistSq);
                        const force = (minSep - odist) * FLUID_PRESSURE;
                        p.vx += (odx / odist) * force;
                        p.vy += (ody / odist) * force;
                    }
                }

                // E. COMBAT ACTIONS
                if (target && minDist <= p.range) {
                    p.cooldown -= 1 * timeScale; 
                    if (p.cooldown <= 0) {
                        p.cooldown = p.maxCooldown;
                        
                        // 1. DRAGON BREATH
                        if (p.defId.includes('dragon')) {
                            const angle = Math.atan2(target.y - p.y, target.x - p.x);
                            const breathColor = p.defId.includes('dracolich') ? '#7e22ce' : '#84cc16';
                            
                            shakeRef.current += 1.5; 

                            for(let i=0; i<12; i++) {
                                const spread = (Math.random() - 0.5) * 0.5;
                                const speed = 3 + Math.random() * 2;
                                breathRef.current.push({
                                    x: p.x, y: p.y,
                                    vx: Math.cos(angle + spread) * speed,
                                    vy: Math.sin(angle + spread) * speed,
                                    life: 1.0,
                                    maxLife: 1.0,
                                    color: breathColor,
                                    size: 3 + Math.random() * 4
                                });
                            }
                        }
                        
                        // 2. SERAPHIM
                        else if (p.defId.includes('seraphim') && minDist < 30) {
                            shakeRef.current += 2;
                            explosionsRef.current.push({
                                x: (p.x + target.x)/2,
                                y: (p.y + target.y)/2,
                                radius: 5,
                                maxRadius: 40,
                                color: '#fbbf24',
                                life: 1.0,
                                type: 'FLASH'
                            });
                        }

                        // 3. ARTILLERY
                        else if (p.defId.includes('bombard')) {
                            shakeRef.current += 0.5; 
                            projectilesRef.current.push({
                                x: p.x, y: p.y,
                                vx: (target.x - p.x) / minDist * 6,
                                vy: (target.y - p.y) / minDist * 6,
                                life: 60,
                                color: '#1f2937',
                                size: 3,
                                explodeOnImpact: true,
                                history: []
                            });
                        }

                        // 4. RANGED
                        else if (p.role === 'RANGED') {
                            projectilesRef.current.push({
                                x: p.x, y: p.y,
                                vx: (target.x - p.x) / minDist * 12,
                                vy: (target.y - p.y) / minDist * 12,
                                life: 40,
                                color: '#e5e5e5',
                                size: 0.4, 
                                explodeOnImpact: false,
                                history: []
                            });
                        } 
                        
                        // 5. MAGIC
                        else if (p.role === 'MAGIC') {
                            beamsRef.current.push({
                                x1: p.x, y1: p.y,
                                x2: target.x, y2: target.y,
                                color: p.team === 'PLAYER' ? '#a855f7' : '#fbbf24',
                                life: 1.0,
                                width: 1.5
                            });
                            
                            explosionsRef.current.push({
                                x: target.x,
                                y: target.y,
                                radius: 2,
                                maxRadius: 15,
                                color: p.team === 'PLAYER' ? '#d8b4fe' : '#fcd34d',
                                life: 1.0,
                                type: 'RING'
                            });
                        }
                    }
                }

                // E. PHYSICS UPDATE (Scale with DT)
                const maxVel = Math.max(2.0, p.speedFactor * 15); 
                const vel = Math.sqrt(p.vx*p.vx + p.vy*p.vy);
                if (vel > maxVel) {
                    p.vx = (p.vx / vel) * maxVel;
                    p.vy = (p.vy / vel) * maxVel;
                }

                p.vx *= Math.pow(0.90, dt); // Drag scaled by time
                p.vy *= Math.pow(0.90, dt);
                
                p.x += p.vx * timeScale;
                p.y += p.vy * timeScale;

                if (p.x < 10) p.x = 10;
                if (p.x > width - 10) p.x = width - 10;
                if (p.y < 10) p.y = 10;
                if (p.y > height - 10) p.y = height - 10;

                const sprite = dotSpritesRef.current.get(p.color, p.radius, p.isFlying);
                ctx.drawImage(sprite, p.x - sprite.width / 2, p.y - sprite.height / 2);
            });

            // --- 5. RENDER EFFECTS ---
            
            simMs = performance.now() - simStart;
            const effectsStart = performance.now();

            // BREATH PARTICLES
            breathRef.current.forEach(b => {
                b.x += b.vx * timeScale;
                b.y += b.vy * timeScale;
                b.life -= 0.04 * timeScale;
                b.size += 0.1 * timeScale;
                
                ctx.globalAlpha = Math.max(0, b.life * 0.6);
                ctx.fillStyle = b.color;
                ctx.beginPath();
                ctx.arc(b.x, b.y, b.size, 0, Math.PI * 2);
                ctx.fill();
                ctx.globalAlpha = 1.0;
            });
            breathRef.current = breathRef.current.filter(b => b.life > 0);

            // EXPLOSIONS
            explosionsRef.current.forEach(ex => {
                ex.life -= 0.05 * timeScale;
                const progress = 1 - ex.life;
                ex.radius = ex.maxRadius * progress;

                ctx.globalAlpha = Math.max(0, ex.life);
                
                if (ex.type === 'RING') {
                    ctx.beginPath();
                    ctx.arc(ex.x, ex.y, ex.radius, 0, Math.PI * 2);
                    ctx.strokeStyle = ex.color;
                    ctx.lineWidth = 2;
                    ctx.stroke();
                } else if (ex.type === 'FLASH') {
                    ctx.beginPath();
                    ctx.arc(ex.x, ex.y, ex.radius, 0, Math.PI * 2);
                    ctx.fillStyle = ex.color;
                    ctx.fill();
                } else if (ex.type === 'CLOUD') {
                    ctx.beginPath();
                    ctx.arc(ex.x, ex.y, ex.radius, 0, Math.PI * 2);
                    ctx.fillStyle = ex.color;
                    ctx.fill();
                }
                
                ctx.globalAlpha = 1.0;
            });
            explosionsRef.current = explosionsRef.current.filter(ex => ex.life > 0);

            // PROJECTILES
            projectilesRef.current.forEach((proj) => {
                // Update Pos
                proj.x += proj.vx * timeScale;
                proj.y += proj.vy * timeScale;
                proj.life -= 1 * timeScale;
                
                // Track History for Trails (Limit trail generation rate if needed, or just push every frame)
                proj.history.push({ x: proj.x, y: proj.y });
                if (proj.history.length > 5) proj.history.shift();

                // Explode Logic
                if (proj.life <= 0 && proj.explodeOnImpact) {
                    shakeRef.current += 3; // BIG IMPACT SHAKE
                    explosionsRef.current.push({
                        x: proj.x,
                        y: proj.y,
                        radius: 5,
                        maxRadius: 30,
                        color: '#ea580c', 
                        life: 1.0,
                        type: 'CLOUD'
                    });
                    explosionsRef.current.push({
                        x: proj.x,
                        y: proj.y,
                        radius: 5,
                        maxRadius: 20,
                        color: '#4b5563', 
                        life: 0.8,
                        type: 'CLOUD'
                    });
                }

                // Draw Trail
                if (proj.history.length > 1) {
                    ctx.beginPath();
                    ctx.moveTo(proj.history[0].x, proj.history[0].y);
                    for (let i=1; i<proj.history.length; i++) {
                        ctx.lineTo(proj.history[i].x, proj.history[i].y);
                    }
                    ctx.strokeStyle = proj.color;
                    ctx.lineWidth = 1;
                    ctx.globalAlpha = 0.5;
                    ctx.stroke();
                    ctx.globalAlpha = 1.0;
                }

                // Draw Head
                ctx.fillStyle = proj.color;
                ctx.beginPath();
                ctx.arc(proj.x, proj.y, proj.size, 0, Math.PI*2);
                ctx.fill();
            });
            projectilesRef.current = projectilesRef.current.filter(p => p.life > 0);

            // BEAMS
            beamsRef.current.forEach(beam => {
                beam.life -= 0.05 * timeScale;
                ctx.beginPath();
                ctx.moveTo(beam.x1, beam.y1);
                ctx.lineTo(beam.x2, beam.y2);
                ctx.strokeStyle = beam.color;
                ctx.lineWidth = beam.width * beam.life;
                ctx.globalAlpha = beam.life;
                ctx.stroke();
                ctx.globalAlpha = 1.0;
            });
            beamsRef.current = beamsRef.current.filter(b => b.life > 0);

            // GORE
            goreRef.current.forEach((g) => {
                g.x += g.vx * timeScale;
                g.y += g.vy * timeScale;
                g.life -= 0.02 * timeScale;
                ctx.fillStyle = g.color;
                ctx.globalAlpha = Math.max(0, g.life);
                ctx.fillRect(g.x, g.y, 2, 2);
                ctx.globalAlpha = 1.0;
            });
            goreRef.current = goreRef.current.filter(g => g.life > 0);

            goreRef.current = trimCapped(goreRef.current, qualityConfig.maxEffects);
            projectilesRef.current = trimCapped(projectilesRef.current, qualityConfig.maxEffects);
            beamsRef.current = trimCapped(beamsRef.current, qualityConfig.maxEffects);
            explosionsRef.current = trimCapped(explosionsRef.current, qualityConfig.maxEffects);
            breathRef.current = trimCapped(breathRef.current, qualityConfig.maxEffects);
            effectsMs = performance.now() - effectsStart;

            ctx.restore(); // END SHAKE TRANSFORM (Restore to 0,0)

            const deadParticles = particlesRef.current.length - activeParticles.length;
            const effects = goreRef.current.length + projectilesRef.current.length + beamsRef.current.length + explosionsRef.current.length + breathRef.current.length;
            const frameMs = performance.now() - frameStart;
            perfTrackerRef.current.push({
                frameMs,
                simMs,
                renderMs: Math.max(0, frameMs - simMs - effectsMs),
                effectsMs,
                activeParticles: activeParticles.length,
                deadParticles,
                effects,
            });
            drawPerfOverlay(ctx, perfTrackerRef.current.average());

            animationFrameRef.current = requestAnimationFrame(loop);
        };

        animationFrameRef.current = requestAnimationFrame(loop);

        return () => cancelAnimationFrame(animationFrameRef.current);
    }, [isPaused, width, height, playerColor, enemyColor, phase, draggingId, deploymentPositions, quality]); 

    return (
        <canvas 
            ref={canvasRef} 
            width={width} 
            height={height} 
            className="w-full h-full bg-black touch-none"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={handlePointerUp}
        />
    );
};
