import React, { useEffect, useState } from 'react';
import { useGameStore } from '../store/gameStore';
import { ResourceType } from '../types';
import { RES_ICONS } from '../lib/icons';
import { formatResource, resourceName } from '../lib/resourceUtils';

/** Hex colours of the resource icons (the design paints icons with fill colours rather than text classes). */
export const RES_HEX: Record<ResourceType, string> = {
    [ResourceType.BLOOD]: '#ef4444',
    [ResourceType.SOULS]: '#60a5fa',
    [ResourceType.BONE]: '#d1d5db',
    [ResourceType.OBSIDIAN]: '#6b7280',
    [ResourceType.IRON]: '#fb923c',
    [ResourceType.ESSENCE]: '#c084fc',
    [ResourceType.VOID_CRYSTALS]: '#ec4899',
    [ResourceType.INFLUENCE]: '#eab308',
    [ResourceType.DARK_WEAPONS]: '#94a3b8',
    [ResourceType.DARK_ARMOR]: '#64748b',
    [ResourceType.SLAVES]: '#bbf7d0',
    [ResourceType.REFINED_OBSIDIAN]: '#9333ea',
    [ResourceType.CONCENTRATED_ESSENCE]: '#f9a8d4',
    [ResourceType.GOLD]: '#facc15',
};

const PRIMARY = [ResourceType.BLOOD, ResourceType.GOLD, ResourceType.SLAVES, ResourceType.SOULS, ResourceType.INFLUENCE];

const rateText = (rate: number, unit: boolean) => `${rate > 0 ? '+' : ''}${rate.toFixed(1)}${unit ? '/s' : ''}`;

/**
 * Stocks and income of every resource. `wide`: the five main resources with names and cap bars, the rest in rows below.
 * Phone: the five main resources in one tight row and everything else in a tray that drops down from a toggle.
 * Hover (or tap on a phone) a resource for where its income comes from.
 */
export const ResourceDisplay = ({ wide }: { wide: boolean }) => {
    const resources = useGameStore(s => s.resources);
    const details = useGameStore(s => s.ratesDetails);
    // Subscribe to buildings so the caps update when storage is built.
    useGameStore(s => s.buildings);
    const getResourceCaps = useGameStore(s => s.getResourceCaps);
    const caps = getResourceCaps();

    const [tooltip, setTooltip] = useState<{ res: ResourceType; rect: DOMRect } | null>(null);
    const [tray, setTray] = useState(false);

    // A tap anywhere else closes the tooltip and the tray on phones.
    useEffect(() => {
        if (!tooltip && !tray) return;
        const close = () => { setTooltip(null); setTray(false); };
        const id = setTimeout(() => window.addEventListener('pointerdown', close, { once: true }), 0);
        return () => { clearTimeout(id); window.removeEventListener('pointerdown', close); };
    }, [tooltip, tray]);

    const secondary = Object.values(ResourceType).filter(r => !PRIMARY.includes(r)).filter(r => {
        const rate = details[r]?.net || 0;
        return !((resources[r] || 0) < 1 && Math.abs(rate) < 0.01); // hidden while empty and idle
    });

    // A mouse shows the tooltip while hovering; a finger shows it on tap (and a tap elsewhere closes it).
    const aim = (res: ResourceType) => ({
        onPointerEnter: (e: React.PointerEvent) => { if (e.pointerType === 'mouse') setTooltip({ res, rect: e.currentTarget.getBoundingClientRect() }); },
        onPointerLeave: (e: React.PointerEvent) => { if (e.pointerType === 'mouse') setTooltip(null); },
        onClick: (e: React.MouseEvent) => {
            if ((e.nativeEvent as PointerEvent).pointerType === 'mouse') return;
            setTooltip({ res, rect: e.currentTarget.getBoundingClientRect() });
        },
    });

    const renderTooltip = () => {
        if (!tooltip) return null;
        const { res, rect } = tooltip;
        const detail = details[res] || { net: 0, production: [], consumption: [] };
        const val = resources[res] || 0;
        const cap = caps[res] || 0;
        const half = 90;
        const left = Math.min(Math.max(rect.left + rect.width / 2, half + 4), window.innerWidth - half - 4);
        return (
            <div className="fixed z-[9999] bg-void-950 border border-void-700 p-2.5 rounded shadow-xl min-w-[170px] text-center pointer-events-none" style={{ top: rect.bottom + 8, left, transform: 'translateX(-50%)' }}>
                <div className="text-xs font-bold text-gray-200 mb-1 border-b border-void-800 pb-1">{resourceName(res)}</div>
                <div className="text-[11px] text-gray-400 mb-2">
                    Stock: <span className={val >= cap ? 'text-red-500' : 'text-white'}>{Math.floor(val).toLocaleString()}</span>
                    <span className="text-gray-500"> / {formatResource(cap)}</span>
                </div>
                {(detail.production.length > 0 || detail.consumption.length > 0) ? (
                    <div className="text-[11px] space-y-0.5 text-left mb-2 max-h-48 overflow-y-auto custom-scrollbar pr-1">
                        {detail.production.map((p, i) => (
                            <div key={`p-${i}`} className="flex justify-between gap-4 text-green-400"><span>{p.name}</span><span className="font-mono">+{p.rate.toFixed(1)}/s</span></div>
                        ))}
                        {detail.consumption.map((c, i) => (
                            <div key={`c-${i}`} className="flex justify-between gap-4 text-red-400"><span>{c.name}</span><span className="font-mono">-{c.rate.toFixed(1)}/s</span></div>
                        ))}
                    </div>
                ) : (
                    <div className="text-[11px] text-gray-500 italic mb-2">No active production flow</div>
                )}
                <div className="border-t border-void-800 pt-1 flex justify-between font-bold text-[11px]">
                    <span className="text-gray-400">Net Rate</span>
                    <span className={detail.net >= 0 ? 'text-green-400' : 'text-red-400'}>{detail.net > 0 ? '+' : ''}{detail.net.toFixed(2)}/s</span>
                </div>
            </div>
        );
    };

    const main = PRIMARY.map(res => {
        const Icon = RES_ICONS[res];
        const val = resources[res] || 0;
        const cap = caps[res] || 0;
        const rate = details[res]?.net || 0;
        const capped = cap > 0 && val >= cap;
        const hex = capped ? '#ef4444' : RES_HEX[res];
        return (
            <div key={res} {...aim(res)} title={resourceName(res)} className={`flex flex-col items-center justify-center cursor-help min-w-0 ${wide ? 'p-1' : 'px-0.5 py-[3px]'}`}>
                {wide && <div className="text-[10px] leading-[15px] text-gray-500 uppercase tracking-[.05em] font-bold mb-0.5">{resourceName(res)}</div>}
                <div className="flex items-center gap-1">
                    <Icon className={capped ? 'animate-pulse' : ''} style={{ color: hex }} size={14} />
                    <span className="font-bold text-sm sm:text-[15px] leading-5" style={{ color: capped ? '#ef4444' : '#e5e7eb' }}>{formatResource(val)}</span>
                </div>
                <div className="w-full h-0.5 bg-[#1f2937] mt-0.5 rounded-full overflow-hidden"><div className="h-full" style={{ width: `${cap > 0 ? Math.min(100, (val / cap) * 100) : 0}%`, background: capped ? '#ef4444' : '#6b7280' }} /></div>
                <span className={`text-xs leading-4 ${rate > 0 ? 'text-green-500' : rate < 0 ? 'text-red-500' : 'text-gray-500'}`}>{rateText(rate, wide)}</span>
            </div>
        );
    });

    if (wide) {
        return (
            <div className="flex flex-col gap-1.5 px-2 xl:px-4 py-1 min-w-0" style={{ ['--col' as string]: 'minmax(96px,140px)' }}>
                <div className="grid gap-x-4 pb-1.5 border-b border-void-800" style={{ gridTemplateColumns: 'repeat(5,var(--col))' }}>{main}</div>
                {secondary.length > 0 && (
                    <div className="grid gap-x-2 xl:gap-x-4" style={{ gridTemplateColumns: 'repeat(5,var(--col))' }}>
                        {secondary.map(res => {
                            const Icon = RES_ICONS[res];
                            const val = resources[res] || 0;
                            const cap = caps[res] || 0;
                            const rate = details[res]?.net || 0;
                            const capped = cap > 0 && val >= cap;
                            return (
                                <div key={res} {...aim(res)} title={resourceName(res)} className="flex items-center justify-center gap-1.5 px-1 py-0.5 cursor-help text-[11px] leading-4 min-w-0">
                                    <Icon size={12} className="flex-none" style={{ color: capped ? '#ef4444' : RES_HEX[res] }} />
                                    <span className="hidden xl:inline text-gray-500 uppercase tracking-[.05em] font-bold text-[10px] truncate min-w-0">{resourceName(res).replace('Concentrated', 'Conc.')}</span>
                                    <span className="font-bold flex-none" style={{ color: capped ? '#ef4444' : '#e5e7eb' }}>{formatResource(val)}</span>
                                    {Math.abs(rate) > 0.01 && <span className={`text-[10px] flex-none ${rate > 0 ? 'text-green-500' : 'text-red-500'}`}>{rateText(rate, false)}</span>}
                                </div>
                            );
                        })}
                    </div>
                )}
                {renderTooltip()}
            </div>
        );
    }

    return (
        <div className="relative bg-[rgba(15,15,16,.97)] border-b border-void-800">
            <div className="grid gap-0.5 px-1.5 py-1 items-stretch" style={{ gridTemplateColumns: 'repeat(5,1fr) 40px' }}>
                {main}
                <button
                    onPointerDown={e => e.stopPropagation()}
                    onClick={() => { setTooltip(null); setTray(t => !t); }}
                    aria-label="More resources"
                    aria-expanded={tray}
                    title="More resources"
                    className="border border-void-700 rounded-md bg-void-900 text-gray-300 font-bold text-sm p-0 min-h-[44px] cursor-pointer hover:text-white transition-colors"
                >{tray ? '▴' : '▾'}</button>
            </div>
            {tray && (
                <div onPointerDown={e => e.stopPropagation()} className="absolute top-full left-0 right-0 z-[60] bg-[#0a0a0b] border-b border-red-900 shadow-[0_14px_24px_rgba(0,0,0,.75)] grid grid-cols-5 gap-1 px-2 py-2.5 animate-in fade-in slide-in-from-top-2 duration-200">
                    {secondary.length === 0 && <div className="col-span-5 text-center text-xs text-gray-500 italic py-1">No other resources yet.</div>}
                    {secondary.map(res => {
                        const Icon = RES_ICONS[res];
                        const rate = details[res]?.net || 0;
                        return (
                            <div key={res} className="flex flex-col items-center gap-0.5 leading-[1.15] min-w-0" title={resourceName(res)}>
                                <div className="flex items-center gap-1 max-w-full">
                                    <Icon size={12} className="flex-none" style={{ color: RES_HEX[res] }} />
                                    <span className="text-xs text-gray-400 font-bold truncate min-w-0">{resourceName(res).replace('Concentrated', 'Conc.').replace('Refined ', 'Ref. ')}</span>
                                </div>
                                <div className="flex items-baseline gap-1">
                                    <span className="text-sm font-bold text-gray-200">{formatResource(resources[res] || 0)}</span>
                                    {Math.abs(rate) > 0.01 && <span className={`text-xs ${rate > 0 ? 'text-green-500' : 'text-red-500'}`}>{rateText(rate, false)}</span>}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
            {renderTooltip()}
        </div>
    );
};
