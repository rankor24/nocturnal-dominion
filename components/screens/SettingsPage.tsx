import React, { useRef, useState } from 'react';
import { GraphicsQuality } from '../../types';
import { BATTLE_QUALITY } from '../../lib/battleQuality';
import { GiSkullCrossedBones } from '../../lib/icons';
import { useGameStore } from '../../store/gameStore';
import { AUTOSAVE_CHOICES, TextSize, useUiStore } from '../../store/uiStore';
import { exportSave, importSave, storageUsed } from '../../lib/saves';
import { PageShell, SectionLabel, Segmented, SliderRow, TabStrip, Toggle } from '../ui/kit';
import { DifficultyCards } from './NewDominionPage';
import { APP_VERSION } from './TitleScreen';

export const SETTINGS_TABS = ['Game', 'Graphics', 'Audio', 'Alerts', 'Access', 'Map', 'Data', 'About'] as const;
export type SettingsTab = typeof SETTINGS_TABS[number];

const Note = ({ children }: { children: React.ReactNode }) => (
    <p className="m-0 text-[11px] text-parch-400 italic text-center leading-normal">{children}</p>
);

export const SettingsPage = ({ initialTab = 'Game', onBack, notify, onReset }: {
    initialTab?: SettingsTab; onBack: () => void; notify: (msg: string) => void; onReset: () => void;
}) => {
    const [tab, setTab] = useState<SettingsTab>(initialTab);
    const s = useUiStore(st => st.settings);
    const set = useUiStore(st => st.setSetting);
    const game = useGameStore();
    const fileRef = useRef<HTMLInputElement>(null);
    const hasGame = game.buildings.length > 0;

    return (
        <PageShell
            title="Game Settings"
            onBack={onBack}
            tabs={<TabStrip items={[...SETTINGS_TABS]} value={tab} onPick={v => setTab(v as SettingsTab)} />}
        >
            <div className="px-4 py-5 flex flex-col gap-5">
                {tab === 'Game' && (
                    <div>
                        <SectionLabel icon={<GiSkullCrossedBones />} className="mb-3">Difficulty Mode</SectionLabel>
                        <DifficultyCards value={game.settings.difficulty} onPick={game.setDifficulty} />
                    </div>
                )}

                {tab === 'Graphics' && (
                    <div>
                        <SectionLabel className="mb-3">Graphics Quality</SectionLabel>
                        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Graphics quality">
                            {(Object.keys(BATTLE_QUALITY) as GraphicsQuality[]).map(q => {
                                const on = game.settings.graphics === q;
                                return (
                                    <button key={q} role="radio" aria-checked={on} onClick={() => game.setGraphicsQuality(q)} className={`py-2.5 px-1 rounded text-xs font-bold border cursor-pointer transition-colors ${on ? 'border-red-700 bg-[rgba(127,29,29,.28)] text-parch-50' : 'border-[rgba(160,40,40,.18)] bg-black/40 text-parch-400 hover:border-[rgba(185,28,28,.5)]'}`}>
                                        {BATTLE_QUALITY[q].label}
                                        <div className="text-[11px] font-normal opacity-70 mt-1">{BATTLE_QUALITY[q].maxVisiblePerSide.toLocaleString()} / side</div>
                                    </button>
                                );
                            })}
                        </div>
                        <p className="m-0 mt-2.5 text-[11px] text-parch-400 italic text-center leading-normal">
                            Affects visible battle units only. Gameplay army counts stay real.<br />
                            <span className="text-[#c9a46a] font-bold not-italic">Benchmark is stress mode, not normal play.</span>
                        </p>
                    </div>
                )}

                {tab === 'Audio' && (
                    <>
                        <div className="flex flex-col gap-4">
                            <SliderRow label="Master" value={s.master} min={0} max={100} unit="%" onChange={v => set('master', v)} />
                            <SliderRow label="Music" value={s.music} min={0} max={100} unit="%" onChange={v => set('music', v)} />
                            <SliderRow label="Effects" value={s.sfx} min={0} max={100} unit="%" onChange={v => set('sfx', v)} />
                        </div>
                        <Note>The game has no sound yet. Your levels are saved and will apply when it does.</Note>
                    </>
                )}

                {tab === 'Alerts' && (
                    <>
                        <div className="flex flex-col border border-[rgba(160,40,40,.16)] rounded-md overflow-hidden">
                            <Toggle on={s.nTimers} onChange={v => set('nTimers', v)} label="Timers finished" sub="Research, rituals and construction." />
                            <Toggle on={s.nRaid} onChange={v => set('nRaid', v)} label="Territory raided" sub="When a rival attacks your land." />
                            <Toggle on={s.nDusk} onChange={v => set('nDusk', v)} label="Dusk report" sub="Summary when the night bonus begins." />
                        </div>
                        <Note>Notifications are not built yet. Your choices are saved for when they are.</Note>
                    </>
                )}

                {tab === 'Access' && (
                    <>
                        <div className="flex flex-col border border-[rgba(160,40,40,.16)] rounded-md overflow-hidden">
                            <Toggle on={s.reduce} onChange={v => set('reduce', v)} label="Reduced motion" sub="No pulsing or sliding animations." />
                            <Toggle on={s.contrast} onChange={v => set('contrast', v)} label="High contrast" sub="Brighter text and borders." />
                        </div>
                        <Segmented label="Text size" options={['S', 'M', 'L', 'XL']} value={s.text} onChange={v => set('text', v as TextSize)} />
                    </>
                )}

                {tab === 'Map' && (
                    <>
                        <SliderRow label="Camera tilt" value={s.tilt} min={0} max={70} unit="°" onChange={v => set('tilt', v)} />
                        <div className="flex flex-col border border-[rgba(160,40,40,.16)] rounded-md overflow-hidden">
                            <Toggle on={s.b3d} onChange={v => set('b3d', v)} label="3D buildings" sub="Extruded Riga buildings and roofs." />
                            <Toggle on={s.labels} onChange={v => set('labels', v)} label="Building labels" sub="Names above lairs on the map." />
                        </div>
                    </>
                )}

                {tab === 'Data' && (
                    <>
                        <Segmented label="Autosave interval" options={AUTOSAVE_CHOICES} value={s.auto} onChange={v => set('auto', v as typeof s.auto)} />
                        <div className="flex flex-col gap-2">
                            <SectionLabel className="mb-0">Save files</SectionLabel>
                            <div className="grid grid-cols-2 gap-2">
                                <button
                                    onClick={() => { const n = hasGame ? exportSave() : null; notify(n ? `Exported ${n}` : 'Nothing to export yet.'); }}
                                    className="nd-link h-10 text-xl text-parch-50"
                                >Export save</button>
                                <button onClick={() => fileRef.current?.click()} className="nd-link h-10 text-xl text-parch-50">Import save</button>
                            </div>
                            <input
                                ref={fileRef}
                                type="file"
                                accept=".nds,application/json"
                                className="hidden"
                                onChange={async e => {
                                    const f = e.target.files?.[0];
                                    e.target.value = '';
                                    if (!f) return;
                                    const err = await importSave(f);
                                    if (err) notify(err);
                                }}
                            />
                            <div className="text-[11px] text-parch-500">{storageUsed()} stored on this device.</div>
                            <div className="mt-3 p-3 border border-red-900 rounded-md bg-[rgba(69,10,10,.25)]">
                                <div className="text-xs font-bold text-red-600 uppercase tracking-[.08em] flex items-center gap-2"><GiSkullCrossedBones /> Reincarnate</div>
                                <div className="text-[11px] text-parch-200 mt-1.5 mb-2.5">Erase this dominion and start over. Manual save slots are kept.</div>
                                <button onClick={onReset} className="nd-link h-9 text-xl text-red-600">Reset game…</button>
                            </div>
                        </div>
                    </>
                )}

                {tab === 'About' && (
                    <div className="text-center py-3">
                        <div className="font-gothic text-[28px] text-red-600 tracking-[.1em]">NOCTURNAL</div>
                        <div className="text-xs text-parch-400 mt-1">Dominion · {APP_VERSION}</div>
                        <div className="text-[11px] text-parch-500 leading-[1.7] mt-4">
                            Map © OpenMapTiles © OpenStreetMap contributors<br />
                            Terrain © LĢIA (CC BY)<br />
                            Riga buildings: Riga City Council LOD1/LOD2 (CC BY 4.0)<br />
                            Icons: game-icons.net (CC BY 3.0)
                        </div>
                    </div>
                )}
            </div>
        </PageShell>
    );
};
