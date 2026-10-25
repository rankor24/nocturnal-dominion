import React, { useMemo, useState } from 'react';
import { useGameStore, getConstructionCost } from '../store/gameStore';
import { BUILDING_DEFINITIONS, UNIT_DEFINITIONS, BuildingPlacement, ResourceType } from '../types';
import { GiCastle, GiPadlock, GiCheckMark, GiThorHammer } from '../lib/icons';
import { RES_ICONS } from '../lib/icons';
import { RES_HEX } from './ResourceDisplay';
import { formatResource, resourceName } from '../lib/resourceUtils';
import { whyNotAffordable } from '../lib/storageHint';

// Order for categories
const CATEGORY_ORDER = ['Citadel', 'Storage', 'Survival', 'Construction', 'Metal', 'Military', 'Magic', 'Elite', 'Parasitic', 'Symbiotic'];
const CATEGORIES = Array.from(new Set(Object.values(BUILDING_DEFINITIONS).map(b => b.chain))).sort((a, b) => {
    const idxA = CATEGORY_ORDER.indexOf(a);
    const idxB = CATEGORY_ORDER.indexOf(b);
    return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB);
});

const Chip = ({ res, amount, ok = true, size = 11 }: { res: string; amount: number; ok?: boolean; size?: number }) => {
    const Icon = RES_ICONS[res as ResourceType];
    return (
        <span className={`flex items-center gap-0.5 px-1.5 rounded bg-black/30 ${ok ? 'text-gray-500' : 'text-red-500'}`}>
            {formatResource(amount)} {Icon && <Icon size={size} style={{ color: RES_HEX[res as ResourceType] }} />}
        </span>
    );
};

const Box = ({ title, children }: { title: string; children: React.ReactNode }) => (
    <div className="bg-[#050505] p-2 rounded border border-void-800">
        <div className="text-[11px] text-gray-400 uppercase font-bold mb-1">{title}</div>
        {children}
    </div>
);

/**
 * Every building you can raise, by category. A row opens to show what it makes, eats and costs, with the Construct button
 * (which hands the building to the map for you to pick its site). `drawer`: the roomy single column of the map's side
 * drawer. `panel`: the denser multi-column list inside the Dominion panel.
 */
export const BuildMenu = ({ onConstruct, variant }: { onConstruct: (defId: string) => void; variant: 'drawer' | 'panel' }) => {
    const resources = useGameStore(s => s.resources);
    const buildings = useGameStore(s => s.buildings);
    const researchedTechs = useGameStore(s => s.researchedTechs);
    const caps = useGameStore(s => s.getResourceCaps)();
    const [cat, setCat] = useState('Citadel');
    const [open, setOpen] = useState<string | null>(null);
    const drawer = variant === 'drawer';

    const defs = useMemo(() => Object.values(BUILDING_DEFINITIONS).filter(b => b.chain === cat), [cat]);

    return (
        <>
            <div className={`flex-none flex overflow-x-auto no-scrollbar ${drawer ? 'gap-2 p-3 pb-3 border-b border-void-800 bg-black/20' : 'gap-1.5 px-2 pt-2 bg-[#080808]'}`} role="tablist" aria-label="Building categories">
                {CATEGORIES.map(c => {
                    const on = cat === c;
                    return (
                        <button
                            key={c}
                            role="tab"
                            aria-selected={on}
                            onClick={() => { setCat(c); setOpen(null); }}
                            className={`flex-none whitespace-nowrap font-bold border cursor-pointer transition-all ${drawer ? 'px-4 py-2 rounded-lg text-xs' : 'px-3 py-2 sm:py-1.5 rounded-md text-xs'} ${on ? `bg-red-900 text-white border-red-600 ${drawer ? 'scale-105' : ''}` : 'bg-void-950 text-gray-500 border-void-800 hover:text-gray-300 hover:border-void-600'}`}
                        >{c}</button>
                    );
                })}
            </div>
            <div className={`flex-1 min-h-0 overflow-y-auto custom-scrollbar p-2 ${drawer ? 'p-3 bg-black/20 flex flex-col gap-3' : 'bg-[#080808] grid gap-2 content-start'}`} style={drawer ? undefined : { gridTemplateColumns: 'repeat(auto-fill,minmax(min(100%,300px),1fr))' }}>
                {defs.map(def => {
                    const count = buildings.filter(b => b.defId === def.id).length;
                    const cost = getConstructionCost(def.id, count) as Record<string, number>;
                    const canAfford = Object.entries(cost).every(([r, amt]) => (resources[r as ResourceType] || 0) >= amt);
                    const reqsMet = !def.requires || def.requires.every(id => buildings.some(b => b.defId === id));
                    const techMet = !def.requiredTech || researchedTechs.includes(def.requiredTech);
                    const locked = !reqsMet || !techMet;
                    const uniqueBuilt = !!def.unique && count > 0;
                    const parasitic = def.placement === BuildingPlacement.ENEMY;
                    const isOpen = open === def.id;
                    const why = !locked && !uniqueBuilt && !canAfford ? whyNotAffordable(cost, resources, caps) : null;

                    const tag = locked ? 'Locked' : uniqueBuilt ? 'Built' : canAfford ? 'Build' : 'Cost';
                    const tagCls = locked ? 'border-void-800 bg-black text-gray-600'
                        : uniqueBuilt ? 'border-green-900 bg-green-950/30 text-green-500'
                        : canAfford ? 'border-green-900 bg-green-950/30 text-green-500' : 'border-red-900 bg-red-950/30 text-red-500';

                    return (
                        <div
                            key={def.id}
                            className={`rounded-lg overflow-hidden border transition-colors ${isOpen ? 'border-red-900 bg-void-900 col-span-full' : locked ? 'border-void-900 bg-black/40 opacity-70' : 'border-void-800 bg-[#050505] hover:border-void-600'} ${isOpen && !drawer ? 'col-span-full' : ''}`}
                            style={isOpen && !drawer ? { gridColumn: '1 / -1' } : undefined}
                        >
                            <button
                                onClick={() => setOpen(isOpen ? null : def.id)}
                                aria-expanded={isOpen}
                                className={`w-full text-left bg-transparent border-0 flex justify-between items-center cursor-pointer active:bg-void-800 ${drawer ? 'p-3' : 'px-3 py-2.5'}`}
                            >
                                <span className={`flex items-center overflow-hidden ${drawer ? 'gap-3' : 'gap-3'}`}>
                                    <span className={`flex-none flex items-center justify-center border overflow-hidden ${drawer ? 'w-12 h-12 rounded-lg' : 'w-10 h-10 rounded-md'} ${locked ? 'bg-black border-void-800 text-gray-700' : isOpen ? 'bg-red-950 border-red-800 text-red-500' : 'bg-void-800 border-void-600 text-gray-300'}`}>
                                        {locked ? <GiPadlock size={drawer ? 20 : 18} /> : def.image ? <img src={def.image} alt="" loading="lazy" className={`object-contain ${drawer ? 'w-10 h-10' : 'w-8 h-8'}`} /> : <GiCastle size={drawer ? 20 : 18} />}
                                    </span>
                                    <span className="min-w-0">
                                        <span className={`block font-bold text-gray-100 truncate ${drawer ? 'text-sm' : 'text-[13px]'} ${locked ? '!text-gray-500' : ''}`}>
                                            {def.name}
                                            {parasitic && <span className="ml-2 text-[11px] bg-purple-900 text-purple-200 px-1.5 rounded uppercase align-middle">Parasitic</span>}
                                            {def.unique && <span className="ml-2 text-[11px] bg-red-950 text-red-400 px-1.5 rounded uppercase align-middle">Unique</span>}
                                            {count > 0 && !def.unique && <span className="ml-2 text-[11px] bg-void-800 text-gray-400 px-1.5 rounded font-mono align-middle">x{count}</span>}
                                        </span>
                                        {!locked && !uniqueBuilt ? (
                                            <span className={`flex items-center gap-2 mt-1 ${drawer ? 'text-xs' : 'text-[11px]'}`}>
                                                {Object.entries(cost).slice(0, 2).map(([k, v]) => <Chip key={k} res={k} amount={v} ok={(resources[k as ResourceType] || 0) >= v} />)}
                                                {Object.keys(cost).length > 2 && <span className="text-gray-500 text-[11px]">+more</span>}
                                            </span>
                                        ) : (
                                            <span className="block text-[11px] italic mt-1 text-gray-500">{uniqueBuilt ? 'Already constructed' : 'Requirements not met'}</span>
                                        )}
                                    </span>
                                </span>
                                <span className={`flex-none ml-2 font-bold uppercase px-2 py-1 rounded border ${drawer ? 'text-xs' : 'text-[11px]'} ${tagCls}`}>{tag}</span>
                            </button>

                            {isOpen && (
                                <div className={`border-t border-void-800 bg-black/20 animate-in fade-in slide-in-from-top-2 duration-200 ${drawer ? 'p-4' : 'p-3'}`}>
                                    <p className={`m-0 text-gray-300 leading-relaxed ${drawer ? 'text-sm mb-4' : 'text-[13px] mb-3'}`}>{def.description}</p>
                                    <div className={`grid gap-2 mb-3 ${drawer ? 'grid-cols-2' : 'grid-cols-2 lg:grid-cols-4'}`}>
                                        <Box title="Consumes">
                                            {Object.keys(def.inputs).length === 0 ? <span className="text-xs text-gray-600 italic">None</span> :
                                                Object.entries(def.inputs).map(([r, v]) => (
                                                    <div key={r} className="font-mono text-xs text-red-400 flex justify-between gap-2"><span className="truncate">{resourceName(r)}</span><span>-{formatResource(v as number)}/s</span></div>
                                                ))}
                                        </Box>
                                        <Box title="Produces">
                                            {Object.keys(def.outputs).length === 0 && !def.outputsUnits ? <span className="text-xs text-gray-600 italic">None</span> : (
                                                <>
                                                    {Object.entries(def.outputs).map(([r, v]) => (
                                                        <div key={r} className="font-mono text-xs text-green-400 flex justify-between gap-2"><span className="truncate">{resourceName(r)}</span><span>+{formatResource(v as number)}/s</span></div>
                                                    ))}
                                                    {def.outputsUnits && Object.entries(def.outputsUnits).map(([u, v]) => (
                                                        <div key={u} className="font-mono text-xs text-blue-400 flex justify-between gap-2"><span className="truncate">{UNIT_DEFINITIONS[u]?.name || u}</span><span>+{v as number}/s</span></div>
                                                    ))}
                                                </>
                                            )}
                                        </Box>
                                        <Box title="Total Cost">
                                            {Object.entries(cost).map(([k, v]) => (
                                                <div key={k} className={`font-mono text-xs flex justify-between gap-2 mb-0.5 ${(resources[k as ResourceType] || 0) >= v ? 'text-gray-300' : 'text-red-500'}`}><span className="truncate">{resourceName(k)}</span><span>{formatResource(v)}</span></div>
                                            ))}
                                        </Box>
                                        <Box title="Requirements">
                                            {(def.requires || []).map(id => {
                                                const met = buildings.some(b => b.defId === id);
                                                return <div key={id} className={`text-xs flex items-center gap-1.5 ${met ? 'text-green-600' : 'text-red-500'}`}>{met ? <GiCheckMark /> : <GiPadlock />} {BUILDING_DEFINITIONS[id]?.name}</div>;
                                            })}
                                            {def.requiredTech && (
                                                <div className={`text-xs flex items-center gap-1.5 ${techMet ? 'text-green-600' : 'text-red-500'}`}>{techMet ? <GiCheckMark /> : <GiPadlock />} {def.requiredTech.replace(/_/g, ' ')}</div>
                                            )}
                                            {!def.requires && !def.requiredTech && <span className="text-xs text-gray-600 italic">None</span>}
                                        </Box>
                                    </div>
                                    {why && <div className="text-xs text-red-400 mb-3 leading-snug">{why}</div>}
                                    <button
                                        disabled={locked || !canAfford || uniqueBuilt}
                                        onClick={() => onConstruct(def.id)}
                                        className={`w-full rounded-lg font-bold tracking-[.1em] uppercase flex items-center justify-center gap-2 border transition-colors ${drawer ? 'py-3 text-sm' : 'py-2.5 text-[13px]'} ${locked || uniqueBuilt ? 'bg-void-800 text-gray-600 border-void-700' : canAfford ? 'bg-red-900 hover:bg-red-800 text-white border-red-600' : 'bg-void-900 text-red-500 border-red-900/40'}`}
                                    >
                                        {uniqueBuilt ? <><GiCheckMark /> Unique Structure Built</> : locked ? <><GiPadlock /> Locked</> : canAfford ? <><GiThorHammer /> Construct</> : 'Insufficient Resources'}
                                    </button>
                                </div>
                            )}
                        </div>
                    );
                })}
                {defs.length === 0 && <div className="col-span-full text-center text-gray-500 py-12 italic border border-dashed border-void-800 rounded-lg">No schematics available in this category.</div>}
            </div>
        </>
    );
};
