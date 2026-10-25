import React, { useMemo, useState } from 'react';
import { SlotInfo, listSlots, loadSlot, saveToSlot, quicksave } from '../../lib/saves';
import { lordOf, useUiStore } from '../../store/uiStore';
import { PageShell, TabStrip } from '../ui/kit';

const THUMB = `${import.meta.env.BASE_URL}assets/dominion/citadel-night.webp`;

type Mode = 'load' | 'save';

/** Save and Load share one list of five cards: autosave, quicksave and three slots. */
export const SavesPage = ({ mode: initial, inGame, onBack, notify, askConfirm }: {
    mode: Mode;
    inGame: boolean;
    onBack: () => void;
    notify: (msg: string) => void;
    askConfirm: (c: { title: string; text: string; ok: string; run: () => void }) => void;
}) => {
    const [mode, setMode] = useState<Mode>(inGame ? initial : 'load');
    const [tick, setTick] = useState(0);
    const slots = useMemo(listSlots, [tick]);
    const autoEvery = useUiStore(s => s.settings.auto);

    const press = (s: SlotInfo) => {
        if (mode === 'load') {
            if (s.empty) return;
            const run = () => { if (!loadSlot(s.id)) notify('That save could not be loaded.'); };
            if (inGame) askConfirm({ title: `Load ${s.kind}?`, text: 'Progress since your last save will be lost.', ok: 'Load', run });
            else run();
            return;
        }
        if (s.id === 'auto') return;
        const write = () => {
            if (saveToSlot(s.id)) { notify(`Saved to ${s.kind}`); setTick(t => t + 1); } else notify('Could not save: browser storage is full.');
        };
        if (s.empty) write();
        else askConfirm({ title: `Overwrite ${s.kind}?`, text: `${s.title} (Lv.${s.lvl}, ${s.when}) will be replaced.`, ok: 'Overwrite', run: write });
    };

    const label = (s: SlotInfo) => mode === 'load' ? 'Load' : s.empty ? 'Save here' : s.id === 'auto' ? 'Auto' : 'Overwrite';
    const can = (s: SlotInfo) => mode === 'load' ? !s.empty : s.id !== 'auto';

    return (
        <PageShell
            title={mode === 'save' ? 'Save Game' : 'Load Game'}
            onBack={onBack}
            tabs={inGame ? <TabStrip items={['Load', 'Save']} value={mode === 'load' ? 'Load' : 'Save'} onPick={v => setMode(v === 'Load' ? 'load' : 'save')} equal /> : undefined}
        >
            <div className="p-3 flex flex-col gap-2.5">
                {mode === 'save' && (
                    <button onClick={() => { if (quicksave()) { notify('Quicksaved'); setTick(t => t + 1); } else notify('Could not quicksave.'); }} className="nd-link h-11 text-[22px] text-parch-50 flex items-center justify-center gap-2">
                        Quicksave now <span className="font-mono text-[10px] text-parch-400 [text-shadow:none]">F5</span>
                    </button>
                )}
                {slots.map(s => {
                    const lord = lordOf(s.lordId);
                    const ok = can(s);
                    return (
                        <div key={s.id} className={`flex gap-3 items-center p-2 bg-[rgba(8,3,3,.55)] rounded-lg ${s.empty ? 'border border-dashed border-[rgba(160,40,40,.28)]' : 'border border-[rgba(160,40,40,.18)]'}`}>
                            <div className="w-[92px] h-[68px] flex-none rounded border border-[rgba(160,40,40,.28)] flex items-center justify-center relative text-xs text-parch-400 uppercase tracking-[.1em]" style={{ background: s.empty ? 'rgba(0,0,0,.45)' : `url('${THUMB}') 70% center/auto 190%` }}>
                                {s.empty ? 'Empty' : <div className="absolute -left-px -bottom-px w-9 h-9 rounded-tr-none rounded-bl-none border border-[#b8892e] shadow-[0_0_8px_rgba(0,0,0,.8)]" style={{ borderRadius: '4px 0 4px 0', background: `url('${lord.img}') center/cover` }} />}
                            </div>
                            <div className="flex-1 min-w-0">
                                <div className="text-[11px] font-bold uppercase tracking-[.08em] text-red-600">{s.kind}</div>
                                <div className="text-sm font-bold text-parch-50 whitespace-nowrap overflow-hidden text-ellipsis mt-0.5">{s.title}</div>
                                {!s.empty && <div className="text-xs text-gilt mt-0.5 whitespace-nowrap overflow-hidden text-ellipsis">{s.lordName} · {lord.name}</div>}
                                <div className="text-xs text-[#a8977f] mt-0.5">{s.empty ? 'No dominion stored' : `Lv.${s.lvl} · ${s.play} · ${s.lands} lands · ${s.when}`}</div>
                            </div>
                            <button onClick={() => press(s)} disabled={!ok} className={`nd-link flex-none h-11 px-2 text-lg ${ok ? 'text-parch-50' : ''}`}>{label(s)}</button>
                        </div>
                    );
                })}
                <div className="text-[11px] text-parch-500 text-center leading-relaxed">Autosave every {autoEvery} · Quicksave F5 · Quickload F9</div>
            </div>
        </PageShell>
    );
};
