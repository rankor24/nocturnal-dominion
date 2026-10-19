import React from 'react';
import { PlaybackSpeed, useBattleStore } from '../../store/battleStore';
import { GiCheckMark, GiPauseButton, GiPlayButton, GiRunningNinja, GiSwordsEmblem } from '../../lib/icons';

const SPEEDS: PlaybackSpeed[] = [1, 2, 4, 8];
const pill = 'px-4 py-3 rounded-full border backdrop-blur-md flex items-center gap-2 transition-all disabled:opacity-30';

export const BattleControls = ({ onToggleLog, logOpen }: { onToggleLog: () => void; logOpen: boolean }) => {
    const {
        battlePhase, isFighting, isPaused, playbackSpeed, battleOutcome,
        startBattle, pauseBattle, resumeBattle, setPlaybackSpeed, skipBattle, retreat, autoDeployPlayer, autoResolve,
    } = useBattleStore();

    return (
        <div className="flex flex-wrap justify-center gap-2">
            <button onClick={retreat} disabled={battleOutcome !== 'NONE'} className={`${pill} bg-black/80 border-gray-600 text-gray-400 hover:text-white`}>
                <GiRunningNinja /> Retreat
            </button>

            {battlePhase === 'DEPLOYMENT' && (
                <>
                    <button onClick={autoDeployPlayer} className={`${pill} bg-black/80 border-gray-600 text-gray-300 hover:text-white`}>
                        Auto-deploy
                    </button>
                    <button onClick={autoResolve} title="Fight it out at once, without watching" className={`${pill} bg-black/80 border-gray-600 text-gray-300 hover:text-white`}>
                        Auto-resolve
                    </button>
                    <button onClick={startBattle} className={`${pill} px-10 bg-yellow-900 text-white border-yellow-600 hover:bg-yellow-800 font-bold`}>
                        <GiSwordsEmblem /> START BATTLE
                    </button>
                </>
            )}

            {isFighting && (
                <>
                    <button onClick={isPaused ? resumeBattle : pauseBattle} className={`${pill} bg-black/80 border-red-700 text-red-400`}>
                        {isPaused ? <GiPlayButton /> : <GiPauseButton />} {isPaused ? 'Resume' : 'Pause'}
                    </button>
                    <div className="flex rounded-full border border-gray-700 overflow-hidden backdrop-blur-md">
                        {SPEEDS.map(speed => (
                            <button
                                key={speed}
                                onClick={() => setPlaybackSpeed(speed)}
                                className={`px-3 py-3 text-sm font-mono ${playbackSpeed === speed ? 'bg-red-900 text-white' : 'bg-black/80 text-gray-400'}`}
                            >
                                {speed}×
                            </button>
                        ))}
                    </div>
                    <button onClick={skipBattle} className={`${pill} border-yellow-600 bg-yellow-900/20 text-yellow-500 font-bold`}>
                        <GiCheckMark /> FINISH
                    </button>
                </>
            )}

            <button onClick={onToggleLog} className={`${pill} bg-black/80 ${logOpen ? 'border-red-600 text-red-400' : 'border-gray-600 text-gray-400'}`}>
                Log
            </button>
        </div>
    );
};
