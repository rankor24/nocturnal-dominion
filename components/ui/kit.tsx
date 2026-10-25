import React from 'react';
import { useIsDesktop } from '../../hooks/useIsDesktop';

/** Small pieces of the v2 design shared by the title, new-game, save, settings and pause screens. */

const ASSET = (name: string) => `${import.meta.env.BASE_URL}assets/ui/${name}`;
export const TITLE_ART_WIDE = ASSET('desktop_night.webp');
export const TITLE_ART_TALL = ASSET('mobile_night.webp');

/** Night art for the screens behind the title (wide on desktop, tall on phones). */
export const useTitleArt = () => (useIsDesktop() ? TITLE_ART_WIDE : TITLE_ART_TALL);

export const SectionLabel = ({ children, icon, className = '' }: { children: React.ReactNode; icon?: React.ReactNode; className?: string }) => (
    <div className={`text-xs font-bold text-parch-200 uppercase tracking-[.1em] mb-2 flex items-center gap-2 ${className}`}>{icon}{children}</div>
);

/** A full screen page with a back arrow and a red display title. A framed card on wide screens, the whole screen on phones. */
export const PageShell = ({ title, onBack, children, footer, tabs, maxWidth = 640, fixedHeight = true }: {
    title: React.ReactNode; onBack: () => void; children: React.ReactNode; footer?: React.ReactNode; tabs?: React.ReactNode; maxWidth?: number; fixedHeight?: boolean;
}) => {
    const wide = useIsDesktop();
    const art = useTitleArt();
    const bg = wide
        ? { background: `linear-gradient(rgba(8,2,2,.82),rgba(3,0,0,.94)), url('${art}') 64% center/cover` }
        : { background: `linear-gradient(rgba(12,4,4,.88),rgba(5,1,1,.96)), url('${art}') 64% center/cover` };
    return (
        <div className={`fixed inset-0 z-[2500] flex items-center justify-center ${wide ? 'p-6 lg:p-10' : ''}`} style={bg}>
            <div
                data-page="1"
                role="dialog"
                aria-modal="true"
                aria-label={typeof title === 'string' ? title : undefined}
                className={`flex flex-col overflow-hidden w-full ${wide ? 'border border-[rgba(160,40,40,.32)] rounded-lg bg-[rgba(10,3,3,.92)] shadow-[0_0_60px_rgba(120,10,10,.35),0_30px_60px_rgba(0,0,0,.6)] animate-in fade-in duration-300' : 'h-full'}`}
                style={wide ? { maxWidth, height: fixedHeight ? '100%' : 'auto', maxHeight: fixedHeight ? 720 : '100%' } : undefined}
            >
                <div className="flex-none flex items-center gap-2.5 p-3 border-b border-[rgba(160,40,40,.28)] bg-[rgba(8,3,3,.55)]">
                    <button onClick={onBack} aria-label="Back" className="nd-link text-[30px] leading-none w-8 h-10 text-parch-200">‹</button>
                    <h2 className="m-0 flex-1 font-pirata font-normal text-[28px] text-red-600 tracking-[.03em] [text-shadow:0_0_12px_rgba(220,38,38,.45)]">{title}</h2>
                </div>
                {tabs}
                <div className="flex-1 min-h-0 overflow-y-auto">{children}</div>
                {footer}
            </div>
        </div>
    );
};

/** Tab strip used under page titles (settings tabs, load/save switch). */
export const TabStrip = ({ items, value, onPick, equal = false }: { items: string[]; value: string; onPick: (v: string) => void; equal?: boolean }) => (
    <div className="flex-none flex overflow-x-auto no-scrollbar gap-0.5 p-1 bg-black/60 border-b border-[rgba(160,40,40,.16)]" role="tablist">
        {items.map(n => (
            <button
                key={n}
                role="tab"
                aria-selected={value === n}
                onClick={() => onPick(n)}
                className={`${equal ? 'flex-1' : 'flex-none'} px-3 py-2.5 sm:py-2 rounded-sm text-xs font-bold uppercase tracking-[.05em] border-0 border-b-2 bg-transparent cursor-pointer transition-colors ${value === n ? 'border-red-600 text-red-600' : 'border-transparent text-parch-400 hover:text-parch-100'}`}
            >{n}</button>
        ))}
    </div>
);

export const Toggle = ({ on, onChange, label, sub }: { on: boolean; onChange: (v: boolean) => void; label: string; sub?: string }) => (
    <div className="flex items-center gap-3 p-3 bg-[rgba(8,3,3,.55)] border-b border-[rgba(160,40,40,.16)] last:border-b-0">
        <div className="flex-1 min-w-0">
            <div className="text-[13px] font-bold text-parch-50">{label}</div>
            {sub && <div className="text-[11px] text-parch-400 mt-0.5">{sub}</div>}
        </div>
        <button
            role="switch"
            aria-checked={on}
            aria-label={label}
            onClick={() => onChange(!on)}
            className={`relative flex-none w-11 h-6 rounded-full border p-0 cursor-pointer transition-colors ${on ? 'bg-red-900 border-red-700' : 'bg-black/45 border-[rgba(160,40,40,.3)]'}`}
        >
            <span className={`absolute top-0.5 w-[18px] h-[18px] rounded-full transition-all ${on ? 'left-[22px] bg-parch-50' : 'left-0.5 bg-parch-400'}`} />
        </button>
    </div>
);

export const SliderRow = ({ label, value, min, max, unit, onChange }: { label: string; value: number; min: number; max: number; unit: string; onChange: (v: number) => void }) => (
    <div>
        <div className="flex justify-between mb-1.5">
            <span className="text-xs font-bold text-parch-200 uppercase tracking-[.1em]">{label}</span>
            <span className="font-mono text-xs text-parch-100">{value}{unit}</span>
        </div>
        <input type="range" min={min} max={max} value={value} aria-label={label} onChange={e => onChange(+e.target.value)} className="w-full h-8 accent-red-600" />
    </div>
);

export const Segmented = ({ label, options, value, onChange }: { label: string; options: readonly string[]; value: string; onChange: (v: string) => void }) => (
    <div>
        <SectionLabel>{label}</SectionLabel>
        <div className="flex gap-1.5">
            {options.map(o => (
                <button
                    key={o}
                    onClick={() => onChange(o)}
                    aria-pressed={value === o}
                    className={`flex-1 h-10 text-xs font-bold border-0 border-b-2 bg-transparent cursor-pointer transition-colors ${value === o ? 'border-red-600 text-red-600' : 'border-transparent text-parch-400 hover:text-parch-100'}`}
                >{o}</button>
            ))}
        </div>
    </div>
);

/** Centred question with two text buttons (reset, quit, overwrite, load). */
export const ConfirmDialog = ({ title, text, ok, onNo, onYes }: { title: string; text: string; ok: string; onNo: () => void; onYes: () => void }) => (
    <div className="fixed inset-0 z-[2600] bg-black/85 flex items-center justify-center p-6 animate-in fade-in duration-200" onClick={onNo}>
        <div role="alertdialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()} className="w-full max-w-[340px] text-center p-6 rounded-lg border border-[#5a1414] bg-[rgba(10,3,3,.94)] shadow-[0_0_40px_rgba(120,10,10,.35)]">
            <h2 className="m-0 mb-3 font-pirata font-normal text-[28px] text-red-600">{title}</h2>
            <p className="m-0 mb-5 text-[13px] leading-normal text-parch-200">{text}</p>
            <div className="flex gap-3">
                <button onClick={onNo} className="nd-link flex-1 h-11 text-[22px] text-parch-200">Cancel</button>
                <button onClick={onYes} className="nd-link flex-1 h-11 text-[22px] text-white">{ok}</button>
            </div>
        </div>
    </div>
);
