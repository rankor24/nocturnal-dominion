import React, { useState, useEffect } from 'react';
import { CloseButton } from './ui/CloseButton';
import { ModalPortal } from './ui/ModalPortal';
import { useGameStore } from '../store/gameStore';
import { UNIT_DEFINITIONS, ResourceType, UnitKind, UnitSpecial, ITEM_DEFINITIONS } from '../types';
import { calculateStackStats, getStackHealthPercentage, calculateArmyPower } from '../lib/armyUtils';
import { formatResource } from '../lib/resourceUtils';
import { storageBuildingsFor, storageShortfalls, whyNotAffordable } from '../lib/storageHint';
import { GiBloodySword, GiHealthNormal, GiSpeedometer, GiShield, GiSwordsEmblem, GiUpgrade, GiTrashCan, GiAbdominalArmor } from '../lib/icons';
import { RES_ICONS } from '../lib/icons';
import { RES_HEX } from './ResourceDisplay';
import { useEscape } from '../hooks/useEscape';

interface ArmyTabProps {
    notify: (msg: string) => void;
    wide?: boolean;
}

/** Rituals listed at once: a player who buys again and again would otherwise push the whole screen below a wall of rows. */
const QUEUE_SHOWN = 6;

const SectionHead = ({ title, aside, sub }: { title: string; aside: React.ReactNode; sub?: React.ReactNode }) => (
    <div className="flex justify-between items-end border-b border-red-900/50 pb-2 mb-4">
        <div>
            <h2 className="m-0 font-gothic font-normal text-xl leading-7 text-red-500">{title}</h2>
            {sub}
        </div>
        {aside}
    </div>
);

export const ArmyTab = ({ notify, wide = true }: ArmyTabProps) => {
    const gameState = useGameStore();
    const armyPower = calculateArmyPower(gameState.army);
    const caps = gameState.getResourceCaps();
    const [now, setNow] = useState(Date.now());
    const [equipModalHeroId, setEquipModalHeroId] = useState<string | null>(null);
    const [tab, setTab] = useState<'army' | 'recruit'>('army');
    useEscape(() => setEquipModalHeroId(null), !!equipModalHeroId);

    useEffect(() => {
        const interval = setInterval(() => setNow(Date.now()), 100);
        return () => clearInterval(interval);
    }, []);

    const handleRecruit = (defId: string, multiplier: number) => {
        const result = gameState.recruitUnit(defId, multiplier);
        notify(result.message);
    };

    const handleUpgradeStack = (stackUid: string) => {
        const result = gameState.upgradeUnitStack(stackUid);
        notify(result.message);
    };

    const handleCancel = (orderId: string) => {
        const result = gameState.cancelRecruitment(orderId);
        notify(result.message);
    };

    const handleEquip = (heroId: string, itemId: string) => {
        const res = gameState.equipItem(heroId, itemId);
        notify(res.message);
        if (res.success) setEquipModalHeroId(null);
    };

    const formatTime = (ms: number) => {
        if (ms <= 0) return "Ready";
        const seconds = Math.ceil(ms / 1000);
        if (seconds < 60) return `${seconds}s`;
        if (seconds < 3600) {
            const mins = Math.floor(seconds / 60);
            const secs = seconds % 60;
            return `${mins}m ${secs}s`;
        }
        const hours = Math.floor(seconds / 3600);
        const mins = Math.floor((seconds % 3600) / 60);
        return `${hours}h ${mins}m`;
    };

    const showRecruit = wide || tab === 'recruit';
    const showArmy = wide || tab === 'army';
    const sortedQueue = [...gameState.recruitmentQueue].sort((a, b) => a.finishTime - b.finishTime);
    const armyCount = gameState.army.reduce((a, u) => a + u.count, 0);

    return (
        <div className={`flex-1 min-h-0 overflow-y-auto custom-scrollbar flex flex-col ${wide ? 'p-4 pb-24 gap-6' : 'p-4 gap-5'}`}>
            {!wide && (
                <div className="flex-none grid grid-cols-2 gap-1.5 bg-[#0a0a0b] p-1 rounded-lg border border-void-800" role="tablist">
                    {([['army', 'War Hordes'], ['recruit', 'Recruit']] as const).map(([k, label]) => (
                        <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`min-h-[44px] rounded-md border font-bold text-[13px] tracking-[.06em] uppercase cursor-pointer transition-colors ${tab === k ? 'bg-[rgba(127,29,29,.35)] border-red-700 text-red-200' : 'bg-transparent border-transparent text-gray-400 hover:text-gray-200'}`}>{label}</button>
                    ))}
                </div>
            )}

            {showRecruit && sortedQueue.length > 0 && (
                <div className="flex-none bg-[rgba(5,5,5,.5)] p-3 rounded border border-void-800">
                    <h3 className="m-0 mb-2 font-gothic font-normal text-gray-400 text-sm border-b border-void-800 pb-1">Rituals in Progress</h3>
                    <div className="space-y-2">
                        {sortedQueue.slice(0, QUEUE_SHOWN).map(order => {
                            const def = UNIT_DEFINITIONS[order.defId];
                            const totalDuration = order.finishTime - order.startTime;
                            const percent = Math.min(100, Math.max(0, ((now - order.startTime) / totalDuration) * 100));
                            const remaining = order.finishTime - now;
                            return (
                                <div key={order.id} className="bg-black/40 p-2 rounded relative overflow-hidden">
                                    <div className="flex justify-between items-center text-xs relative z-10 text-gray-200">
                                        <div className="flex items-center gap-2 min-w-0">
                                            <img src={def.image} className="w-6 h-6 rounded object-cover border border-void-700 flex-none" alt="" />
                                            <div className="font-bold truncate">{order.count.toLocaleString()}× {def.name}</div>
                                        </div>
                                        <div className="flex items-center gap-2 flex-none">
                                            <div className="font-mono text-gray-400">{formatTime(remaining)}</div>
                                            <button onClick={() => handleCancel(order.id)} aria-label="Cancel ritual" title="Cancel ritual" className="bg-red-900/20 hover:bg-red-900 text-red-500 hover:text-white p-1.5 rounded transition-colors"><GiTrashCan size={14} /></button>
                                        </div>
                                    </div>
                                    <div className="absolute top-0 left-0 bottom-0 bg-red-900/30" style={{ width: `${percent}%` }} />
                                </div>
                            );
                        })}
                        {sortedQueue.length > QUEUE_SHOWN && (
                            <div className="text-[11px] text-gray-500 text-center pt-1">
                                + {sortedQueue.length - QUEUE_SHOWN} more rituals ({sortedQueue.slice(QUEUE_SHOWN).reduce((n, o) => n + o.count, 0).toLocaleString()} units), finishing later
                            </div>
                        )}
                    </div>
                </div>
            )}

            {showRecruit && (
                <div className="flex-none">
                    <SectionHead title="Dark Rituals" aside={<div className="font-mono text-xs text-gray-400">Army Cap: {formatResource(armyCount)} / 500k</div>} />
                    <div className={wide ? 'flex flex-wrap gap-3' : 'grid grid-cols-2 gap-3'}>
                        {Object.values(UNIT_DEFINITIONS)
                            .filter(u => !u.upgradedFrom && u.kind === UnitKind.UNDEAD)
                            .sort((a, b) => (a.tier === 'SWARM' ? -1 : 1))
                            .map(def => {
                                const canAfford = (mult: number) => {
                                    const total = def.summonBatchSize * mult;
                                    return Object.entries(def.cost).every(([r, amt]) => (gameState.resources[r as ResourceType] || 0) >= (amt as number) * total);
                                };
                                const isUnlocked = !def.requiredTech || gameState.researchedTechs.includes(def.requiredTech);
                                const buildingReqMet = !def.requiredBuilding || gameState.buildings.some(b => b.defId === def.requiredBuilding);
                                const open = isUnlocked && buildingReqMet;

                                return (
                                    <div key={def.id} className={`min-w-0 bg-void-900 border p-3 rounded flex flex-col justify-between transition-colors ${wide ? 'flex-none w-56' : ''} ${open ? 'border-void-700 hover:border-red-800' : 'border-void-900 opacity-60'}`}>
                                        <div>
                                            <div className="flex justify-between items-start mb-2 gap-1">
                                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                                    <img src={def.image} alt="" loading="lazy" className="w-10 h-10 object-cover rounded border border-void-700 bg-black flex-none" />
                                                    <span className="font-bold text-gray-200 text-sm leading-[1.15] min-w-0 break-words">{def.name}</span>
                                                </div>
                                                {wide && <span className="text-[11px] bg-void-950 px-1 rounded text-gray-400 self-center border border-void-800 flex-none">{def.tier}</span>}
                                            </div>
                                            {!wide && <div className="text-[11px] text-gray-400 uppercase tracking-[.06em] mb-1">{def.tier}</div>}
                                            <p className="m-0 mb-2 text-xs text-gray-400 h-8 overflow-hidden leading-tight line-clamp-2">{def.description}</p>
                                            <div className="grid grid-cols-2 gap-1 mb-2 text-xs text-gray-300 bg-black/30 p-1 rounded">
                                                <div className="flex items-center gap-1"><GiBloodySword size={11} className="text-red-500" /> {def.baseStats.damage}</div>
                                                <div className="flex items-center gap-1"><GiHealthNormal size={11} className="text-green-500" /> {def.baseStats.hp}</div>
                                                <div className="flex items-center gap-1"><GiSpeedometer size={11} className="text-blue-400" /> {def.baseStats.speed}</div>
                                                <div className="flex items-center gap-1"><GiShield size={11} className="text-gray-300" /> {def.baseStats.defense}</div>
                                            </div>
                                        </div>
                                        <div className="border-t border-void-800 pt-2">
                                            <div className="flex flex-wrap gap-1 mb-2 justify-center">
                                                {Object.entries(def.cost).map(([r, v]) => {
                                                    const Icon = RES_ICONS[r as ResourceType];
                                                    return (
                                                        <span key={r} className="text-xs px-1.5 py-0.5 rounded bg-black/50 text-gray-400 flex items-center gap-1">
                                                            {formatResource(v as number)} {Icon && <Icon size={10} style={{ color: RES_HEX[r as ResourceType] }} />}
                                                        </span>
                                                    );
                                                })}
                                            </div>
                                            {open ? (
                                                <>
                                                    {(() => {
                                                        const tooBig = storageShortfalls(Object.fromEntries(Object.entries(def.cost).map(([r, a]) => [r, (a as number) * def.summonBatchSize])), caps);
                                                        return tooBig.length > 0 ? (
                                                            <div className="text-[11px] text-red-400 text-center mb-1 leading-tight">
                                                                Storage too small: {formatResource(tooBig[0].need)} {tooBig[0].res.toLowerCase().replace(/_/g, ' ')} per ritual, you hold at most {formatResource(tooBig[0].cap)}. More room: {storageBuildingsFor(tooBig[0].res).slice(0, 2).join(', ')}
                                                            </div>
                                                        ) : null;
                                                    })()}
                                                    <div className="flex flex-wrap gap-1">
                                                        {(() => {
                                                            // MAX: as many rituals as the stores hold, so nothing is left idle between the fixed sizes (x1 ... x1000).
                                                            const maxMult = Math.floor(Math.min(...Object.entries(def.cost).map(([r, a]) => (gameState.resources[r as ResourceType] || 0) / ((a as number) * def.summonBatchSize))));
                                                            const ok = Number.isFinite(maxMult) && maxMult >= 2 && ![1, 5, 50, 100, 1000].includes(maxMult);
                                                            if (!ok) return null;
                                                            const count = def.summonBatchSize * maxMult;
                                                            return (
                                                                <button key="max" onClick={() => handleRecruit(def.id, maxMult)} title={`Raise as many as your stores allow: ${count.toLocaleString()}`}
                                                                    className="w-full py-1.5 rounded border text-xs flex items-center justify-center gap-2 leading-tight bg-red-950/40 border-red-800 text-red-300 hover:bg-red-900 transition-colors order-last">
                                                                    <span className="font-bold">MAX</span><span>x{formatResource(count)}</span>
                                                                    <span className="text-[11px] opacity-70">{formatTime(def.recruitTime * maxMult * 1000)}</span>
                                                                </button>
                                                            );
                                                        })()}
                                                        {[1, 5, 50, 100, 1000].map(mult => {
                                                            const count = def.summonBatchSize * mult;
                                                            const affordable = canAfford(mult);
                                                            const time = def.recruitTime * mult;
                                                            let countLabel = count.toString();
                                                            if (count >= 1000000) countLabel = (count / 1000000).toFixed(1).replace('.0', '') + 'M';
                                                            else if (count >= 1000) countLabel = (count / 1000).toFixed(0) + 'k';
                                                            return (
                                                                <button key={mult} disabled={!affordable} title={affordable ? undefined : whyNotAffordable(Object.fromEntries(Object.entries(def.cost).map(([r, a]) => [r, (a as number) * count])), gameState.resources, caps) ?? undefined} onClick={() => handleRecruit(def.id, mult)}
                                                                    className={`flex-grow min-w-[30%] py-1.5 rounded border text-xs flex flex-col items-center justify-center leading-tight transition-colors ${affordable ? 'bg-void-800 border-[#3f3f46] text-gray-300 hover:bg-red-900 hover:border-red-700' : 'bg-black border-void-800 text-gray-600 opacity-50'}`}>
                                                                    <span className="font-bold">x{countLabel}</span>
                                                                    <span className="text-[11px] opacity-70">{formatTime(time * 1000)}</span>
                                                                </button>
                                                            );
                                                        })}
                                                    </div>
                                                </>
                                            ) : (
                                                <div className="text-xs text-red-500 text-center font-bold bg-black/50 p-1 rounded border border-red-900/30">
                                                    {!isUnlocked ? 'LOCKED BY RESEARCH' : 'REQUIRES STRUCTURE'}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                    </div>
                </div>
            )}

            {showArmy && (
                <div className="flex-none">
                    <SectionHead
                        title="War Hordes"
                        sub={<div className="font-mono text-xs text-gray-400">Slots: {gameState.army.length} / 10</div>}
                        aside={
                            <div className="flex flex-col items-end">
                                <div className="text-xs text-red-400 uppercase tracking-[.1em]">Total Strength</div>
                                <div className="font-gothic text-2xl leading-8 text-white flex items-center gap-2"><GiSwordsEmblem size={22} /> {formatResource(armyPower)}</div>
                            </div>
                        }
                    />
                    {gameState.army.length === 0 && <div className="text-gray-500 text-sm text-center py-10 italic">No armies raised. The silence is deafening.</div>}
                    <div className={wide ? 'flex flex-wrap gap-4' : 'grid grid-cols-2 gap-3'}>
                        {gameState.army.map(stack => {
                            const def = UNIT_DEFINITIONS[stack.defId];
                            if (!def) return null;
                            const stats = calculateStackStats(stack, gameState.army);
                            const hpPercent = getStackHealthPercentage(stack);
                            const isDiminished = stack.count > 1000;
                            const isHero = def.special === UnitSpecial.LEADER;

                            const upgradeDef = Object.values(UNIT_DEFINITIONS).find(u => u.upgradedFrom === stack.defId);
                            const canEvolve = upgradeDef && (!upgradeDef.requiredTech || gameState.researchedTechs.includes(upgradeDef.requiredTech));

                            let evolveCostItems: { res: ResourceType; amt: number }[] = [];
                            let canAffordEvolution = false;
                            if (upgradeDef && upgradeDef.upgradeCost) {
                                const costEntries = Object.entries(upgradeDef.upgradeCost);
                                evolveCostItems = costEntries.map(([k, v]) => ({ res: k as ResourceType, amt: v! * stack.count }));
                                canAffordEvolution = costEntries.every(([k, v]) => (gameState.resources[k as ResourceType] || 0) >= v! * stack.count);
                            }
                            const evolveOk = canAffordEvolution && !!canEvolve;

                            const statGrid = (
                                <div className={`grid grid-cols-4 text-xs bg-black/20 p-1 rounded ${wide ? 'gap-2 my-1' : 'gap-1'}`}>
                                    {[['Dmg', formatResource(stats.effectiveDamage), isDiminished ? 'text-yellow-500' : 'text-red-400'], ['HP', formatResource(stats.effectiveHp), 'text-green-400'], ['Spd', stats.effectiveSpeed.toFixed(0), 'text-blue-400'], ['Def', stats.defense.toFixed(0), 'text-gray-300']].map(([l, v, c]) => (
                                        <div key={l} className="text-center min-w-0"><div className="text-[11px] text-gray-400 uppercase">{l}</div><div className={`font-bold truncate ${c}`}>{v}</div></div>
                                    ))}
                                </div>
                            );
                            const equip = isHero && (
                                <div className="flex justify-between items-center text-xs bg-void-950/50 p-1 rounded border border-void-800">
                                    <span className="text-purple-400 font-bold">Equipment</span>
                                    <button onClick={() => setEquipModalHeroId(stack.uid)} className="flex items-center gap-1 bg-void-800 hover:bg-purple-900 px-2 py-0.5 rounded border border-[#3f3f46] text-gray-300 transition-colors">
                                        <GiAbdominalArmor size={11} /> Equip
                                    </button>
                                </div>
                            );
                            const synergies = stats.activeSynergies.map(syn => (
                                <div key={syn} title={syn} className="w-4 h-4 rounded-full bg-blue-900/50 border border-blue-500 flex items-center justify-center text-[10px] cursor-help">✨</div>
                            ));

                            return (
                                <div key={stack.uid} className={`min-w-0 bg-gradient-to-r from-void-900 to-black p-1 rounded border border-[#2e2e33] relative overflow-hidden group ${wide ? 'w-[300px]' : ''}`}>
                                    {wide ? (
                                        <div className="flex items-stretch gap-3 p-2 pb-3 relative z-10">
                                            <div className="w-20 h-20 flex-none bg-black/40 rounded border border-void-800 relative overflow-hidden">
                                                <img src={def.image} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover opacity-70 group-hover:opacity-100 transition-opacity" />
                                                <div className="absolute bottom-0 left-0 right-0 bg-black/80 text-center text-xs leading-4 font-mono font-bold text-white border-t border-void-800">{formatResource(stack.count)}</div>
                                                <div className="absolute top-0 right-0 bg-black/60 text-[11px] px-1 rounded-bl text-gray-400">{def.tier}</div>
                                            </div>
                                            <div className="flex-1 min-w-0 flex flex-col justify-between gap-1">
                                                <div className="flex justify-between items-start gap-1">
                                                    <h3 className="m-0 text-base font-bold text-gray-200 leading-6">{def.name}</h3>
                                                    <div className="flex gap-1 flex-none pt-1">{synergies}</div>
                                                </div>
                                                {statGrid}
                                                {equip}
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="flex flex-col gap-2 p-2 pb-3 relative z-10">
                                            <div className="flex items-center gap-2.5">
                                                <div className="w-14 h-14 flex-none bg-black/40 rounded border border-void-800 relative overflow-hidden">
                                                    <img src={def.image} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover opacity-70" />
                                                    <div className="absolute bottom-0 left-0 right-0 bg-black/80 text-center text-xs leading-4 font-mono font-bold text-white border-t border-void-800">{formatResource(stack.count)}</div>
                                                </div>
                                                <div className="flex-1 min-w-0">
                                                    <h3 className="m-0 text-sm font-bold text-gray-200 leading-tight">{def.name}</h3>
                                                    <div className="flex items-center gap-1 text-xs text-gray-400 mt-0.5">{def.tier} {synergies}</div>
                                                </div>
                                            </div>
                                            <div className="text-xs text-gray-400 uppercase tracking-[.06em] -mb-1">Stack total</div>
                                            {statGrid}
                                            {equip}
                                        </div>
                                    )}
                                    {upgradeDef && (
                                        <div className={`border-t border-void-800 p-2 pb-3 bg-black/30 ${wide ? 'flex justify-between items-center gap-2' : 'flex flex-col gap-1.5'}`}>
                                            <div className="text-xs text-purple-400">Evolution Available: {upgradeDef.name}</div>
                                            <button onClick={() => handleUpgradeStack(stack.uid)} disabled={!evolveOk} className={`px-3 py-1 rounded text-xs font-bold flex items-center justify-center gap-2 border transition-colors ${evolveOk ? 'bg-purple-900 text-white border-purple-600 hover:bg-purple-800' : 'bg-void-950 text-gray-500 border-void-800'}`}>
                                                <GiUpgrade size={12} />
                                                {canEvolve ? 'Evolve' : 'Locked'}
                                                <span className="flex items-center gap-1 text-[11px] font-normal opacity-80">
                                                    ({evolveCostItems.map(c => {
                                                        const Icon = RES_ICONS[c.res];
                                                        return <span key={c.res} className="flex items-center gap-0.5">{formatResource(c.amt)} {Icon && <Icon size={10} style={{ color: RES_HEX[c.res] }} />}</span>;
                                                    })})
                                                </span>
                                            </button>
                                        </div>
                                    )}
                                    <div className="absolute bottom-0 left-0 right-0 h-1 bg-void-800"><div className="h-full bg-green-600 transition-all duration-500" style={{ width: `${hpPercent}%` }} /></div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* HERO EQUIPMENT MODAL */}
            {equipModalHeroId && (
                <ModalPortal>
                <div className="fixed inset-0 z-[1600] bg-black/90 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200" onClick={() => setEquipModalHeroId(null)}>
                    <div className="bg-void-900 w-full max-w-sm border border-void-700 rounded-lg p-4 shadow-2xl" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Hero Inventory">
                        <div className="flex justify-between items-center mb-4 -mr-2 -mt-2">
                            <h3 className="m-0 font-gothic font-normal text-xl text-purple-500">Hero Inventory</h3>
                            <CloseButton onClick={() => setEquipModalHeroId(null)} />
                        </div>

                        {gameState.inventory.length === 0 ? (
                            <div className="text-center text-gray-500 italic py-8">Your treasury is empty. Conquer enemies to find loot.</div>
                        ) : (
                            <div className="space-y-2 max-h-[60vh] overflow-y-auto custom-scrollbar">
                                {gameState.inventory.map(item => {
                                    const def = ITEM_DEFINITIONS[item.defId];
                                    if (!def) return null;
                                    return (
                                        <div key={item.id} className="bg-black/40 border border-void-800 p-2 rounded flex justify-between items-center gap-2">
                                            <div className="min-w-0">
                                                <div className="text-sm font-bold text-gray-200">{def.name}</div>
                                                <div className="text-xs text-gray-400">{def.description}</div>
                                                <div className="text-xs text-purple-400 mt-1">
                                                    {Object.entries(def.stats).map(([k, v]) => `+${v} ${k}`).join(', ')}
                                                </div>
                                            </div>
                                            <button onClick={() => handleEquip(equipModalHeroId, item.id)} className="flex-none bg-void-800 hover:bg-purple-900 border border-void-600 px-3 py-1.5 rounded text-xs transition-colors">Equip</button>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </div>
                </ModalPortal>
            )}
        </div>
    );
};
