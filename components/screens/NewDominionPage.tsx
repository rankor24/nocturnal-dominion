import React, { useState } from 'react';
import { GameDifficulty } from '../../types';
import { GiSkullCrossedBones, GiRadarSweep } from '../../lib/icons';
import { LORDS, LordId, useUiStore } from '../../store/uiStore';
import { useGameStore } from '../../store/gameStore';
import { PageShell, SectionLabel } from '../ui/kit';
import { useIsDesktop } from '../../hooks/useIsDesktop';

export const DIFFICULTIES: { id: GameDifficulty; title: string; text: string; mono: string }[] = [
    { id: GameDifficulty.EASY, title: 'Easy: Abundant Night', text: 'Slaves act as pure efficiency boosters.', mono: '100 Slaves = 3x Output / 1x Cost' },
    { id: GameDifficulty.MEDIUM, title: 'Medium: Cruel Reality', text: 'Slaves consume resources to work faster.', mono: '100 Slaves = 3x Output / 2.5x Cost' },
    { id: GameDifficulty.HARD, title: 'Hard: Desolate Void', text: 'Slaves purely accelerate time. No efficiency gain.', mono: '100 Slaves = 3x Output / 3x Cost' },
];

export const DifficultyCards = ({ value, onPick }: { value: GameDifficulty; onPick: (d: GameDifficulty) => void }) => (
    <div className="flex flex-col gap-2" role="radiogroup" aria-label="Difficulty">
        {DIFFICULTIES.map(d => {
            const on = value === d.id;
            return (
                <button
                    key={d.id}
                    role="radio"
                    aria-checked={on}
                    onClick={() => onPick(d.id)}
                    className={`w-full p-3 rounded text-left border cursor-pointer transition-colors ${on ? 'border-red-700 bg-[rgba(127,29,29,.28)] text-parch-50' : 'border-[rgba(160,40,40,.18)] bg-black/40 text-parch-400 hover:border-[rgba(185,28,28,.5)]'}`}
                >
                    <div className="text-xs font-bold uppercase mb-1">{d.title}</div>
                    <div className="text-xs opacity-85 leading-normal">
                        {d.text}<br />
                        <span className={`font-mono text-xs ${on ? 'text-[#e0b7a8]' : 'text-[#6f6155]'}`}>{d.mono}</span>
                    </div>
                </button>
            );
        })}
    </div>
);

/** Choose a lord, a name and a difficulty, then Rise: the world is wiped and you place your citadel on the map. */
export const NewDominionPage = ({ onBack, onBegin }: { onBack: () => void; onBegin: (o: { lordId: LordId; name: string; difficulty: GameDifficulty }) => void }) => {
    const wide = useIsDesktop();
    const ui = useUiStore();
    const hasGame = useGameStore(s => s.buildings.length > 0);
    const [lordId, setLordId] = useState<LordId>(ui.lordId);
    const [name, setName] = useState(ui.lordName);
    const [difficulty, setDifficulty] = useState<GameDifficulty>(GameDifficulty.EASY);
    const cleanName = name.trim();

    const lords = (
        <div>
            <SectionLabel className="mb-2.5">Choose your lord</SectionLabel>
            <div className={`grid gap-3 ${wide ? 'grid-cols-4 justify-between' : 'grid-cols-2'}`} role="radiogroup" aria-label="Lord">
                {LORDS.map(l => {
                    const on = lordId === l.id;
                    return (
                        <button key={l.id} role="radio" aria-checked={on} onClick={() => setLordId(l.id)} className="p-0 border-0 bg-transparent flex flex-col gap-1.5 text-left min-w-0 cursor-pointer" style={wide ? { maxWidth: 190 } : undefined}>
                            <div className="w-full aspect-square rounded border-2 transition-all" style={{ borderColor: on ? '#dc2626' : 'rgba(160,40,40,.2)', boxShadow: on ? '0 0 18px rgba(220,38,38,.55)' : 'none', background: `url('${l.img}') center/cover`, filter: on ? 'none' : 'saturate(.6) brightness(.7)' }} />
                            <span className={`font-pirata text-[19px] leading-[1.1] tracking-[.02em] [text-shadow:0_2px_4px_#000] ${on ? 'text-parch-50' : 'text-parch-400'}`}>{l.name}</span>
                        </button>
                    );
                })}
            </div>
        </div>
    );

    const nameField = (
        <div>
            <SectionLabel>Name your lord</SectionLabel>
            <input value={name} maxLength={24} onChange={e => setName(e.target.value)} aria-label="Lord name" className="w-full h-11 px-3 bg-black/45 border border-[rgba(160,40,40,.28)] rounded text-parch-50 text-[15px] font-bold outline-none focus:border-red-600" />
        </div>
    );

    const seat = (
        <div>
            <SectionLabel>Seat of power</SectionLabel>
            <div className="flex items-center gap-3 p-3 bg-[rgba(8,3,3,.55)] border border-[rgba(160,40,40,.28)] rounded-md">
                <GiRadarSweep className="text-[22px] text-red-600 flex-none" />
                <div className="flex-1 min-w-0">
                    <div className="text-sm font-bold text-parch-50">Riga, Latvia</div>
                    <div className="font-mono text-xs text-parch-400">56.946° N, 24.105° E · map</div>
                </div>
            </div>
        </div>
    );

    const difficultyBlock = (
        <div>
            <SectionLabel icon={<GiSkullCrossedBones />} className="mb-3">Difficulty Mode</SectionLabel>
            <DifficultyCards value={difficulty} onPick={setDifficulty} />
        </div>
    );

    return (
        <PageShell
            title="New Dominion"
            onBack={onBack}
            maxWidth={980}
            fixedHeight={false}
            footer={wide ? (
                <div className="flex-none flex flex-row-reverse items-center gap-6 px-6 py-2.5 border-t border-[rgba(160,40,40,.28)] bg-[rgba(8,3,3,.55)]">
                    <button onClick={() => cleanName && onBegin({ lordId, name: cleanName, difficulty })} disabled={!cleanName} className="nd-link text-[34px] text-white px-3 h-[50px] tracking-[.12em]">Rise</button>
                    <div className="flex-1 text-left text-xs text-parch-400">{hasGame ? 'This wipes your current dominion (your save slots are kept). ' : ''}You will pick the site of your Dark Citadel on the map.</div>
                </div>
            ) : (
                <div className="flex-none px-4 pt-3 pb-4 border-t border-[rgba(160,40,40,.28)] bg-[rgba(8,3,3,.55)]">
                    <button onClick={() => cleanName && onBegin({ lordId, name: cleanName, difficulty })} disabled={!cleanName} className="nd-link w-full text-[34px] text-white h-[50px] tracking-[.12em]">Rise</button>
                    <div className="text-center text-xs text-parch-400 mt-2">{hasGame ? 'This wipes your current dominion. ' : ''}You will pick the site of your Dark Citadel on the map.</div>
                </div>
            )}
        >
            {wide ? (
                <div className="px-6 py-[18px] flex flex-col gap-5">
                    {lords}
                    <div className="grid gap-7 items-start" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1.35fr)' }}>
                        <div className="flex flex-col gap-5">{nameField}{seat}</div>
                        {difficultyBlock}
                    </div>
                </div>
            ) : (
                <div className="px-4 py-5 flex flex-col gap-6">{lords}{nameField}{difficultyBlock}{seat}</div>
            )}
        </PageShell>
    );
};
