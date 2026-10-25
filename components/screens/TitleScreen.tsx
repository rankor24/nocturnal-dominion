import React, { useMemo } from 'react';
import { SlotInfo, listSlots } from '../../lib/saves';
import { lordOf } from '../../store/uiStore';
import { useTitleArt } from '../ui/kit';

/** [left %, size px, seconds, delay seconds] of the embers that rise behind the rune circle. */
const EMBERS: [number, number, number, number][] = [
    [11, 2, 7, 0], [48, 3, 8, 5.3], [85, 4, 9, 1.6], [22, 2, 10, 6.9], [59, 3, 11, 3.2], [96, 4, 12, 8.5],
    [33, 2, 7, 4.8], [70, 3, 8, 1.1], [7, 4, 9, 6.4], [44, 2, 10, 2.7], [81, 3, 11, 8], [18, 4, 12, 4.3],
];

const TEXT_SHADOW = '0 2px 6px #000, 0 0 12px rgba(0,0,0,.8)';

export const APP_VERSION = 'v0.9.3';

export const TitleScreen = ({ onContinue, onNew, onLoad, onSettings, onCredits }: {
    onContinue: () => void; onNew: () => void; onLoad: () => void; onSettings: () => void; onCredits: () => void;
}) => {
    const art = useTitleArt();
    const slots = useMemo(listSlots, []);
    const auto: SlotInfo = slots[0];
    const anySave = slots.some(s => !s.empty);
    const lord = lordOf(auto.lordId);

    return (
        <div className="fixed inset-0 z-[2400] bg-black overflow-hidden">
            <div className="absolute inset-0 opacity-85" style={{ background: `url('${art}') 64% center/cover` }} />
            <div className="absolute inset-0" style={{ background: 'linear-gradient(to bottom,rgba(0,0,0,.75),rgba(0,0,0,.15) 35%,rgba(0,0,0,.6) 62%,#000 90%)' }} />

            <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
                {EMBERS.map(([left, size, dur, delay], i) => (
                    <div key={i} className="absolute rounded-full" style={{ bottom: -12, left: `${left}%`, width: size, height: size, background: '#d6b56a', boxShadow: '0 0 8px #dc2626', opacity: 0, animation: `ndEmber ${dur}s linear ${delay}s infinite` }} />
                ))}
            </div>

            {/* Rune circle: two rings of Latin text turning against each other, a pentagram, the game's name in the middle */}
            <div className="absolute left-0 right-0 pointer-events-none flex items-center justify-center" style={{ top: '2%', bottom: 270, containerType: 'size' }}>
                <div className="relative" style={{ width: 'min(96cqw,100cqh,620px)', aspectRatio: '1 / 1', containerType: 'inline-size' }}>
                    <div className="absolute rounded-full" style={{ inset: '-4%', background: 'radial-gradient(circle,rgba(0,0,0,.82) 0,rgba(0,0,0,.78) 58%,rgba(0,0,0,.4) 76%,transparent 86%)' }} />
                    <div className="absolute rounded-full" style={{ inset: '14%', background: 'radial-gradient(circle,rgba(185,28,28,.3),transparent 68%)', animation: 'ndBreathe 6s ease-in-out infinite' }} />
                    <svg viewBox="0 0 600 600" className="absolute inset-0 w-full h-full overflow-visible" aria-hidden="true">
                        <circle cx="300" cy="300" r="296" fill="none" stroke="#b91c1c" strokeWidth="1.2" opacity=".7" />
                        <circle cx="300" cy="300" r="250" fill="none" stroke="#b91c1c" strokeWidth="1" opacity=".5" />
                        <circle cx="300" cy="300" r="203" fill="none" stroke="#b91c1c" strokeWidth="1" opacity=".45" />
                        <path d="M300,2 L300,22 M300,578 L300,598 M2,300 L22,300 M578,300 L598,300" stroke="#d6b56a" strokeWidth="2" opacity=".85" />
                    </svg>
                    <svg viewBox="0 0 600 600" className="absolute inset-0 w-full h-full" style={{ animation: 'ndSpin 160s linear infinite' }} aria-hidden="true">
                        <defs><path id="ndRuneOuter" d="M300,300 m-270,0 a270,270 0 1,1 540,0 a270,270 0 1,1 -540,0" /></defs>
                        <text fontFamily="Pirata One" fontSize="24" fill="#b3a391" stroke="#000" strokeWidth="3" strokeLinejoin="round" style={{ paintOrder: 'stroke' }}>
                            <textPath href="#ndRuneOuter" textLength="1690" lengthAdjust="spacing">NOCTE DOMINATVR • SANGVIS VIA • MORS VICTRIX • SEMPER IN TENEBRIS • NOCTE DOMINATVR • SANGVIS VIA • </textPath>
                        </text>
                    </svg>
                    <svg viewBox="0 0 600 600" className="absolute inset-0 w-full h-full" style={{ animation: 'ndSpinR 110s linear infinite' }} aria-hidden="true">
                        <defs><path id="ndRuneInner" d="M300,300 m-215,0 a215,215 0 1,1 430,0 a215,215 0 1,1 -430,0" /></defs>
                        <text fontFamily="Pirata One" fontSize="17" fill="#f87171" stroke="#000" strokeWidth="3" strokeLinejoin="round" style={{ paintOrder: 'stroke' }}>
                            <textPath href="#ndRuneInner" textLength="1340" lengthAdjust="spacing">AVE DOMINVS • SANGVIS ET CINIS • VENIT NOX • AETERNVS • AVE DOMINVS • SANGVIS ET CINIS • VENIT NOX • AETERNVS • </textPath>
                        </text>
                        <circle cx="300" cy="300" r="178" fill="none" stroke="#d6b56a" strokeWidth="1" strokeDasharray="2 7" opacity=".55" />
                    </svg>
                    <svg viewBox="0 0 600 600" className="absolute inset-0 w-full h-full opacity-50" style={{ animation: 'ndSpin 240s linear infinite' }} aria-hidden="true">
                        <circle cx="300" cy="300" r="150" fill="none" stroke="#b91c1c" strokeWidth="1" />
                        <path d="M300,150 L388.2,421.4 L157.3,253.6 L442.7,253.6 L211.8,421.4 Z" fill="none" stroke="#b91c1c" strokeWidth="1" />
                        {[[300, 150], [442.7, 253.6], [388.2, 421.4], [211.8, 421.4], [157.3, 253.6]].map(([x, y]) => <circle key={`${x}`} cx={x} cy={y} r="5" fill="#d6b56a" />)}
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center text-center" style={{ animation: 'ndRise 1s ease-out both' }}>
                        <h1 className="m-0 font-gothic font-normal text-red-500 leading-none" style={{ fontSize: '8.4cqw', letterSpacing: '.08em', paddingLeft: '.08em', textShadow: '0 0 6px #000, 0 0 18px rgba(220,38,38,.6), 0 2px 4px #000' }}>NOCTURNAL</h1>
                        <div className="font-bold text-gilt" style={{ marginTop: '3cqw', fontSize: 'max(12px,3.4cqw)', letterSpacing: '.6em', paddingLeft: '.6em', textShadow: '0 0 6px #000, 0 2px 4px #000' }}>DOMINION</div>
                    </div>
                </div>
            </div>

            <nav className="absolute left-6 right-6 bottom-16 max-w-[360px] mx-auto flex flex-col gap-2.5" aria-label="Main menu">
                {!auto.empty && (
                    <button onClick={onContinue} className="nd-link text-white py-1 text-center flex flex-col items-center">
                        <span className="max-w-full min-w-0">
                            <span className="block text-[30px]">Continue</span>
                            <span className="flex items-center gap-2.5 mt-1.5 text-left">
                                <span className="flex-none w-9 h-9 rounded-md border-[1.5px] border-gilt shadow-[0_0_10px_rgba(0,0,0,.8)]" style={{ background: `url('${lord.img}') center/cover` }} />
                                <span className="flex flex-col min-w-0 gap-px font-sans" style={{ textShadow: 'none' }}>
                                    <span className="text-sm font-bold text-parch-50">{auto.lordName}</span>
                                    <span className="text-xs text-[#b0b6c0] whitespace-nowrap overflow-hidden text-ellipsis">{auto.title} · Lv.{auto.lvl} · {auto.play} · {auto.when}</span>
                                </span>
                            </span>
                        </span>
                    </button>
                )}
                <button onClick={onNew} className="nd-link text-2xl h-12" style={{ textShadow: TEXT_SHADOW }}>New Dominion</button>
                <div className="grid grid-cols-2 gap-2.5">
                    <button onClick={onLoad} disabled={!anySave} className="nd-link text-2xl h-12">Load</button>
                    <button onClick={onSettings} className="nd-link text-2xl h-12">Settings</button>
                </div>
            </nav>

            <div className="absolute left-0 right-0 bottom-5 flex justify-center gap-3 text-xs text-gray-400">
                <span>{APP_VERSION}</span><span>·</span>
                <button onClick={onCredits} className="bg-transparent border-0 p-0 text-gray-400 text-xs underline cursor-pointer hover:text-gray-200">Credits &amp; map data</button>
            </div>
        </div>
    );
};
