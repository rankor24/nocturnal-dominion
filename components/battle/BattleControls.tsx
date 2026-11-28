import React from 'react';
import { PlaybackSpeed, useBattleStore } from '../../store/battleStore';
import { GiCheckMark, GiPauseButton, GiPlayButton, GiRunningNinja, GiSwordsEmblem } from '../../lib/icons';

const SPEEDS: PlaybackSpeed[] = [1, 2, 4, 8, 16, 32];
// Phones: text-xs and tighter padding so a battle's controls fit in two rows; tap height stays about 40 px.
const pill = 'px-3 py-2.5 text-xs sm:px-4 sm:py-3 sm:text-sm rounded-full border backdrop-blur-md flex items-center gap-1.5 sm:gap-2 transition-colors disabled:opacity-30';

/** `choosingField`: on the map the player first settles where the battle is fought and how big the field is. */
export const BattleControls = ({ onToggleLog, logOpen, choosingField = false }: { onToggleLog: () => void; logOpen: boolean; choosingField?: boolean }) => {
    const {
        battlePhase, isFighting, isPaused, playbackSpeed, battleOutcome, liveMode, field, realHost, pieces,
        startBattle, pauseBattle, resumeBattle, setPlaybackSpeed, skipBattle, retreat, autoDeployPlayer, autoResolve,
        resetField, confirmField, editField,
    } = useBattleStore();
    // Deployment by hand: the battle starts only once every piece stands on the field.
    const waiting = realHost && liveMode ? pieces.filter(p => !p.place).length : 0;

    return (
        <div className="flex flex-wrap justify-center gap-2">
            <button onClick={retreat} disabled={battleOutcome !== 'NONE'} className={`${pill} bg-black/80 border-gray-600 text-gray-400 hover:text-white`}>
                <GiRunningNinja /> Retreat
            </button>

            <button onClick={onToggleLog} className={`${pill} bg-black/80 ${logOpen ? 'border-red-600 text-red-400' : 'border-gray-600 text-gray-400 hover:text-white'}`}>
                Log
            </button>

            {battlePhase === 'DEPLOYMENT' && choosingField && (
                <>
                    {field && (
                        <div className="px-3 py-2.5 text-xs sm:px-4 sm:py-3 sm:text-sm rounded-full border border-gray-700 bg-black/80 text-gray-300 font-mono">
                            {Math.round(field.place.widthM)} × {Math.round(field.place.depthM)} m
                        </div>
                    )}
                    <button onClick={resetField} title="Back to the suggested size and place" className={`${pill} bg-black/80 border-gray-600 text-gray-300 hover:text-white`}>
                        Suggested
                    </button>
                    <button onClick={confirmField} className={`${pill} px-6 sm:px-10 bg-yellow-900 text-white border-yellow-600 hover:bg-yellow-800 font-bold`}>
                        <GiCheckMark /> CONFIRM FIELD
                    </button>
                </>
            )}

            {battlePhase === 'DEPLOYMENT' && !choosingField && (
                <>
                    {liveMode && (
                        <button onClick={editField} title="Move or resize the battlefield" className={`${pill} bg-black/80 border-gray-600 text-gray-300 hover:text-white`}>
                            Battlefield
                        </button>
                    )}
                    <button onClick={autoDeployPlayer} className={`${pill} bg-black/80 border-gray-600 text-gray-300 hover:text-white`}>
                        Auto-deploy
                    </button>
                    <button onClick={autoResolve} disabled={waiting > 0} title={waiting > 0 ? 'Place every piece first' : 'Fight it out at once, without watching'} className={`${pill} bg-black/80 border-gray-600 text-gray-300 hover:text-white`}>
                        Auto-resolve
                    </button>
                    <button onClick={startBattle} disabled={waiting > 0} className={`${pill} px-6 sm:px-10 bg-yellow-900 text-white border-yellow-600 hover:bg-yellow-800 font-bold`}>
                        <GiSwordsEmblem /> {waiting > 0 ? `START: ${waiting} NOT PLACED` : 'START BATTLE'}
                    </button>
                </>
            )}

            {isFighting && (
                <>
                    <button onClick={isPaused ? resumeBattle : pauseBattle} className={`${pill} bg-black/80 border-red-700 text-red-400 hover:text-red-300`}>
                        {isPaused ? <GiPlayButton /> : <GiPauseButton />} {isPaused ? 'Resume' : 'Pause'}
                    </button>
                    <div className="flex rounded-full border border-gray-700 overflow-hidden backdrop-blur-md">
                        {SPEEDS.map(speed => (
                            <button
                                key={speed}
                                onClick={() => setPlaybackSpeed(speed)}
                                className={`px-2.5 py-2.5 text-xs sm:px-3 sm:py-3 sm:text-sm font-mono transition-colors ${playbackSpeed === speed ? 'bg-red-900 text-white' : 'bg-black/80 text-gray-400 hover:text-white'}`}
                            >
                                {speed}×
                            </button>
                        ))}
                    </div>
                    <button onClick={skipBattle} className={`${pill} border-yellow-600 bg-yellow-900/20 text-yellow-500 hover:bg-yellow-900/40 font-bold`}>
                        <GiCheckMark /> FINISH
                    </button>
                </>
            )}

        </div>
    );
};
