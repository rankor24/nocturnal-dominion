
import React from 'react';
import { useGameStore } from '../../store/gameStore';
import { GiGears, GiSkullCrossedBones } from '../../lib/icons';
import { GraphicsQuality, GameDifficulty } from '../../types';
import { BATTLE_QUALITY } from '../../lib/battleQuality';

interface SettingsModalProps {
    onClose: () => void;
}

export const SettingsModal = ({ onClose }: SettingsModalProps) => {
    const settings = useGameStore(s => s.settings);
    const setGraphicsQuality = useGameStore(s => s.setGraphicsQuality);
    const setDifficulty = useGameStore(s => s.setDifficulty);

    const handleGraphicsChange = (q: GraphicsQuality) => {
        setGraphicsQuality(q);
    };

    const handleDifficultyChange = (d: GameDifficulty) => {
        setDifficulty(d);
    };

    return (
        <div className="fixed inset-0 z-[2000] bg-black/90 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-200">
            <div className="bg-[#0f0f10] w-full max-w-sm border border-void-700 rounded-lg flex flex-col shadow-2xl overflow-hidden max-h-[90vh]">
                {/* Header */}
                <div className="flex justify-between items-center p-4 border-b border-void-700 bg-void-900">
                    <h3 className="text-gray-200 font-bold uppercase tracking-wider flex items-center gap-2">
                        <GiGears className="text-gray-400" /> Game Settings
                    </h3>
                    <button onClick={onClose} className="text-gray-500 hover:text-white px-2 text-xl">✕</button>
                </div>
                
                {/* Content */}
                <div className="p-6 space-y-8 overflow-y-auto">
                    
                    {/* DIFFICULTY SETTINGS */}
                    <div>
                        <div className="text-sm font-bold text-gray-400 mb-3 uppercase tracking-widest flex items-center gap-2">
                            <GiSkullCrossedBones /> Difficulty Mode
                        </div>
                        <div className="space-y-2">
                            <button
                                onClick={() => handleDifficultyChange(GameDifficulty.EASY)}
                                className={`w-full py-3 px-3 rounded text-left border transition-all ${
                                    settings.difficulty === GameDifficulty.EASY
                                    ? 'bg-green-900/30 border-green-500 text-green-400'
                                    : 'bg-void-950 border-void-800 text-gray-500 hover:border-green-800'
                                }`}
                            >
                                <div className="text-xs font-bold uppercase mb-1">Easy: Abundant Night</div>
                                <div className="text-[10px] opacity-80">
                                    Slaves act as pure efficiency boosters. <br/>
                                    <span className="font-mono text-green-300">100 Slaves = 3x Output / 1x Cost</span>
                                </div>
                            </button>

                            <button
                                onClick={() => handleDifficultyChange(GameDifficulty.MEDIUM)}
                                className={`w-full py-3 px-3 rounded text-left border transition-all ${
                                    settings.difficulty === GameDifficulty.MEDIUM
                                    ? 'bg-yellow-900/30 border-yellow-500 text-yellow-400'
                                    : 'bg-void-950 border-void-800 text-gray-500 hover:border-yellow-800'
                                }`}
                            >
                                <div className="text-xs font-bold uppercase mb-1">Medium: Cruel Reality</div>
                                <div className="text-[10px] opacity-80">
                                    Slaves consume resources to work faster. <br/>
                                    <span className="font-mono text-yellow-300">100 Slaves = 3x Output / 2.5x Cost</span>
                                </div>
                            </button>

                            <button
                                onClick={() => handleDifficultyChange(GameDifficulty.HARD)}
                                className={`w-full py-3 px-3 rounded text-left border transition-all ${
                                    settings.difficulty === GameDifficulty.HARD
                                    ? 'bg-red-900/30 border-red-500 text-red-400'
                                    : 'bg-void-950 border-void-800 text-gray-500 hover:border-red-800'
                                }`}
                            >
                                <div className="text-xs font-bold uppercase mb-1">Hard: Desolate Void</div>
                                <div className="text-[10px] opacity-80">
                                    Slaves purely accelerate time. No efficiency gain. <br/>
                                    <span className="font-mono text-red-300">100 Slaves = 3x Output / 3x Cost</span>
                                </div>
                            </button>
                        </div>
                    </div>

                    {/* GRAPHICS SETTINGS */}
                    <div>
                        <div className="text-sm font-bold text-gray-400 mb-3 uppercase tracking-widest">Graphics Quality</div>
                        <div className="grid grid-cols-2 gap-2">
                            {(Object.keys(BATTLE_QUALITY) as GraphicsQuality[]).map(quality => (
                                <button
                                    key={quality}
                                    onClick={() => handleGraphicsChange(quality)}
                                    className={`py-2 px-1 rounded text-xs font-bold border transition-all ${
                                        settings.graphics === quality
                                        ? 'bg-blue-900 text-white border-blue-500 shadow-[0_0_10px_rgba(59,130,246,0.4)]'
                                        : 'bg-void-950 text-gray-500 border-void-800 hover:bg-void-800'
                                    }`}
                                >
                                    {BATTLE_QUALITY[quality].label}
                                    <div className="text-[9px] font-normal opacity-70 mt-1">
                                        {BATTLE_QUALITY[quality].maxVisiblePerSide.toLocaleString()} / side
                                    </div>
                                </button>
                            ))}
                        </div>
                        <p className="text-[10px] text-gray-600 mt-2 italic text-center">
                            Affects visible battle units only. Gameplay army counts stay real. <br/>
                            <span className="text-yellow-500 font-bold">Benchmark is stress mode, not normal play.</span>
                        </p>
                    </div>
                </div>

                <div className="p-4 border-t border-void-700 bg-black/20">
                    <button 
                        onClick={onClose}
                        className="w-full py-2 bg-void-800 hover:bg-void-700 text-gray-300 rounded border border-void-600 font-bold"
                    >
                        Close
                    </button>
                </div>
            </div>
        </div>
    );
};
