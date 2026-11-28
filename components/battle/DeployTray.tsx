import React from 'react';
import { UNIT_DEFINITIONS } from '../../types';
import { useBattleStore } from '../../store/battleStore';
import { footprintM } from '../../lib/battle/host';

/**
 * Deployment by hand (real size): the pieces of the player's army, the ones still to place first. Pick pieces here or
 * on the field, then drag on the ground to draw their front. Split cuts a piece in two, Merge joins two of one stack.
 */
export const DeployTray = () => {
    const { pieces, selectedPieces, selectPieces, splitSelected, mergeSelected, unplaceSelected } = useBattleStore();
    const waiting = pieces.filter(p => !p.place);
    const chosen = pieces.filter(p => selectedPieces.includes(p.id));
    const canSplit = chosen.length === 1 && chosen[0].count >= 2;
    const canMerge = chosen.length === 2 && chosen[0].stackUid === chosen[1].stackUid;
    const ordered = [...waiting, ...pieces.filter(p => p.place)];
    const btn = 'px-2.5 py-1.5 rounded border text-[11px] disabled:opacity-30';

    return (
        <div className="absolute right-2 top-28 sm:top-44 z-20 w-56 max-w-[46vw] bg-black/80 border border-gray-700 rounded-lg p-2 pointer-events-auto text-gray-200">
            <div className="text-[11px] text-yellow-500 font-bold">{waiting.length ? `${waiting.length} not placed` : 'All pieces placed'}</div>
            <div className="text-[10px] text-gray-400 leading-snug mt-0.5 mb-1.5">
                Pick pieces, then drag on the ground to draw their front. Drag a placed piece to move it. Shift-click picks several.
            </div>
            <div className="max-h-48 overflow-y-auto no-scrollbar space-y-1">
                {ordered.map(p => {
                    const on = selectedPieces.includes(p.id);
                    const fp = p.place ? footprintM(p.defId, p.count, p.place.widthM) : null;
                    return (
                        <button
                            key={p.id}
                            onClick={e => selectPieces([p.id], e.shiftKey || e.ctrlKey || e.metaKey)}
                            className={`w-full text-left px-2 py-1 rounded border text-[11px] ${on ? 'border-yellow-500 bg-yellow-900/30' : 'border-gray-700 hover:border-gray-500'}`}
                        >
                            <div className="flex justify-between gap-2">
                                <span className="truncate">{UNIT_DEFINITIONS[p.defId]?.name ?? p.defId}</span>
                                <span className="font-mono">{p.count.toLocaleString()}</span>
                            </div>
                            <div className="text-[10px] text-gray-500">
                                {fp ? `front ${Math.round(fp.widthM)} m · ${fp.ranks} ranks deep` : 'in the tray'}
                            </div>
                        </button>
                    );
                })}
            </div>
            <div className="flex gap-1 mt-2 flex-wrap">
                <button className={`${btn} border-gray-600`} disabled={!canSplit} onClick={splitSelected} title="Cut the picked piece in two">Split</button>
                <button className={`${btn} border-gray-600`} disabled={!canMerge} onClick={mergeSelected} title="Join two picked pieces of the same unit type">Merge</button>
                <button className={`${btn} border-gray-600`} disabled={!chosen.some(p => p.place)} onClick={unplaceSelected} title="Take the picked pieces off the field">To tray</button>
            </div>
        </div>
    );
};
