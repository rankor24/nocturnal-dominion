import React, { useEffect, useMemo, useState } from 'react';
import type { LiveBattle } from '../../lib/battle/live';
import { SpellGeom, SpellId, SPELLS, spellDef } from '../../lib/battle/spells';
import { themeFor, THEMES } from '../../lib/battle/show/defs';
import { lordOf, useUiStore } from '../../store/uiStore';

/** The picked spell, as the battle map needs it: where it would reach, and what a tap does. */
export interface SpellAim {
  spell: SpellId;
  geometry: (x: number, y: number) => SpellGeom | null;
  cast: (x: number, y: number) => void;
}

/** Press a spell, then tap the battlefield. `battle` is null when there is nothing to cast into. */
export const useSpellCasting = (battle: LiveBattle | null) => {
  const lordId = useUiStore(s => s.lordId);
  const [armed, setArmed] = useState<SpellId | null>(null);

  useEffect(() => { setArmed(null); }, [battle]);
  useEffect(() => {
    if (!armed) return;
    const cancel = (e: KeyboardEvent) => { if (e.key === 'Escape') setArmed(null); };
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, [armed]);

  const aim = useMemo<SpellAim | null>(() => (battle && armed ? {
    spell: armed,
    geometry: (x, y) => battle.castGeometry({ x, y }),
    cast: (x, y) => { if (battle.cast(armed, x, y, themeFor(lordId))) setArmed(null); },
  } : null), [battle, armed, lordId]);

  return { armed, setArmed, aim };
};

export const SpellBar = ({ battle, armed, onArm }: { battle: LiveBattle; armed: SpellId | null; onArm: (id: SpellId | null) => void }) => {
  const lordId = useUiStore(s => s.lordId);
  const theme = THEMES[themeFor(lordId)];
  // The cooldowns count down in battle time, which this component does not otherwise hear about.
  const [, setBeat] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setBeat(b => b + 1), 200);
    return () => clearInterval(timer);
  }, []);

  return (
    <div data-testid="spell-bar" className="flex flex-col items-center gap-1 max-w-full">
      <div className="text-[11px] sm:text-xs font-mono text-center px-2 py-0.5 rounded bg-black/80" style={{ color: theme.hot }}>
        {armed
          ? `${spellDef(armed).name}: ${spellDef(armed).help}. Tap the battlefield (press again to cancel).`
          : `${lordOf(lordId).name} · ${theme.name} spells`}
      </div>
      <div className="grid grid-cols-4 sm:grid-cols-7 gap-1">
        {SPELLS.map(s => {
          const left = battle.cooldownOf(s.id);
          const on = armed === s.id;
          return (
            <button
              key={s.id}
              data-testid={`spell-${s.id}`}
              title={`${s.help} (again after ${s.cooldown} s)`}
              disabled={left > 0}
              aria-pressed={on}
              onClick={() => onArm(on ? null : s.id)}
              className="relative overflow-hidden min-w-[72px] h-10 px-2 rounded-md border bg-black/85 text-xs font-bold text-gray-200 disabled:text-gray-500"
              style={{ borderColor: on ? theme.core : theme.mid, boxShadow: on ? `0 0 10px ${theme.hot}` : undefined }}
            >
              {left > 0 && <span className="absolute left-0 bottom-0 h-1" style={{ width: `${(left / s.cooldown) * 100}%`, background: theme.mid }} />}
              {s.name}{left > 0 ? ` ${Math.ceil(left)}` : ''}
            </button>
          );
        })}
      </div>
    </div>
  );
};
