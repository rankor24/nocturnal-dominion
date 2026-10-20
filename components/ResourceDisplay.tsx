
import React, { useState } from 'react';
import { useGameStore } from '../store/gameStore';
import { ResourceType } from '../types';
import { RES_ICONS, RES_COLORS } from '../lib/icons';
import { formatResource } from '../lib/resourceUtils';

export const ResourceDisplay = () => {
  const resources = useGameStore(s => s.resources);
  const details = useGameStore(s => s.ratesDetails);
  // Subscribe to buildings to ensure caps update when storage is built
  const buildings = useGameStore(s => s.buildings); 
  const getResourceCaps = useGameStore(s => s.getResourceCaps);
  
  // Calculate caps during render. Since we subscribe to buildings, this will be up to date.
  const caps = getResourceCaps(); 

  // Added GOLD to important resources
  const important = [ResourceType.BLOOD, ResourceType.GOLD, ResourceType.SLAVES, ResourceType.SOULS, ResourceType.INFLUENCE];
  
  const [tooltip, setTooltip] = useState<{res: ResourceType, rect: DOMRect} | null>(null);

  const handleEnter = (res: ResourceType, e: React.MouseEvent) => {
      setTooltip({ res, rect: e.currentTarget.getBoundingClientRect() });
  };
  
  const handleLeave = () => {
      setTooltip(null);
  };

  const renderTooltip = () => {
      if (!tooltip) return null;
      const { res, rect } = tooltip;
      const detail = details[res] || { net: 0, production: [], consumption: [] };
      const val = resources[res] || 0;
      const cap = caps[res] || 0;
      const name = res.charAt(0) + res.slice(1).toLowerCase().replace(/_/g, ' ');

      // Position: Centered horizontally relative to target, positioned below
      const left = rect.left + (rect.width / 2);
      const top = rect.bottom + 8; // 8px buffer

      return (
        <div 
            className="fixed z-[9999] bg-void-950 border border-void-700 p-2 rounded shadow-xl whitespace-nowrap min-w-[150px] text-center pointer-events-none"
            style={{ 
                top: top, 
                left: left, 
                transform: 'translateX(-50%)' 
            }}
        >
            <div className="text-xs font-bold text-gray-200 mb-1 border-b border-void-800 pb-1">{name}</div>
            
            <div className="text-[10px] text-gray-400 mb-2">
                Stock: <span className={val >= cap ? 'text-red-500' : 'text-white'}>{Math.floor(val).toLocaleString()}</span> 
                <span className="text-gray-600"> / {formatResource(cap)}</span>
            </div>

            {/* Breakdown */}
            {(detail.production.length > 0 || detail.consumption.length > 0) ? (
                <div className="text-[11px] space-y-0.5 text-left mb-2 max-h-48 overflow-y-auto custom-scrollbar pr-1">
                    {detail.production.map((p, i) => (
                        <div key={`p-${i}`} className="flex justify-between gap-4 text-green-400">
                            <span>{p.name}</span>
                            <span className="font-mono">+{p.rate.toFixed(1)}/s</span>
                        </div>
                    ))}
                    {detail.consumption.map((c, i) => (
                        <div key={`c-${i}`} className="flex justify-between gap-4 text-red-400">
                            <span>{c.name}</span>
                            <span className="font-mono">-{c.rate.toFixed(1)}/s</span>
                        </div>
                    ))}
                </div>
            ) : (
                <div className="text-[11px] text-gray-600 italic mb-2">No active production flow</div>
            )}

            <div className="border-t border-void-800 pt-1 flex justify-between font-bold text-[10px]">
                <span className="text-gray-400">Net Rate</span>
                <span className={detail.net >= 0 ? 'text-green-400' : 'text-red-400'}>
                    {detail.net > 0 ? '+' : ''}{detail.net.toFixed(2)}/s
                </span>
            </div>
        </div>
      );
  };

  return (
    <div className="bg-void-900/90 border-b border-void-800 backdrop-blur-md relative z-50">
       {/* Primary Resources Grid - Expanded to 5 columns */}
       <div className="grid grid-cols-5 gap-1 px-2 py-1 border-b border-void-800">
          {important.map(res => {
            const Icon = RES_ICONS[res];
            const val = resources[res] || 0;
            const cap = caps[res] || 0;
            const rate = details[res]?.net || 0;
            const name = res.charAt(0) + res.slice(1).toLowerCase().replace('_', ' ');
            const isCapped = val >= cap;

            return (
              <div 
                key={res} 
                className="flex flex-col items-center justify-center px-0.5 py-0.5 min-w-0 relative cursor-help"
                onMouseEnter={(e) => handleEnter(res, e)}
                onMouseLeave={handleLeave}
              >
                <div className="text-[10px] text-gray-500 uppercase tracking-wide font-bold leading-tight truncate max-w-full">
                    {name}
                </div>
                <div className="flex items-center gap-1">
                   <Icon className={`${isCapped ? 'text-red-500 animate-pulse' : RES_COLORS[res]} text-sm`} />
                   <span className={`font-bold text-sm ${isCapped ? 'text-red-500' : 'text-gray-200'}`}>
                       {formatResource(val)}
                   </span>
                </div>
                {/* Mini Cap Bar */}
                <div className="w-full h-0.5 bg-void-800 mt-0.5 rounded-full overflow-hidden">
                    <div 
                        className={`h-full ${isCapped ? 'bg-red-500' : 'bg-gray-500'}`} 
                        style={{ width: `${Math.min(100, (val/cap)*100)}%` }} 
                    />
                </div>
                <span className={`text-[10px] leading-tight ${rate > 0 ? 'text-green-500' : rate < 0 ? 'text-red-500' : 'text-gray-600'}`}>
                    {rate > 0 ? '+' : ''}{rate.toFixed(1)}/s
                </span>
              </div>
            )
          })}
       </div>

       {/* Secondary Resources Scroll */}
       <div className="flex overflow-x-auto gap-2 px-2 py-1.5 no-scrollbar mask-fade-sides">
          {Object.values(ResourceType).filter(r => !important.includes(r)).map(res => {
             const Icon = RES_ICONS[res];
             const val = resources[res] || 0;
             const cap = caps[res] || 0;
             const rate = details[res]?.net || 0;
             const isCapped = val >= cap;
             
             // Only hide if 0 and no rate
             if (val < 1 && Math.abs(rate) < 0.01) return null;
             
             return (
               <div 
                 key={res} 
                 className={`flex-shrink-0 flex items-center gap-2 px-2.5 py-1 rounded border min-w-[80px] cursor-help ${isCapped ? 'bg-red-950/20 border-red-900' : 'bg-black/40 border-void-700'}`}
                 onMouseEnter={(e) => handleEnter(res, e)}
                 onMouseLeave={handleLeave}
               >
                  <Icon className={`${isCapped ? 'text-red-500' : RES_COLORS[res]} text-base`} />
                  <div className="flex flex-col leading-none w-full">
                     <span className="text-[10px] text-gray-500 uppercase tracking-wide font-bold mb-0.5 whitespace-nowrap">{res.replace(/_/g, ' ')}</span>
                     <div className="flex items-baseline gap-1 justify-between">
                        <span className={`text-sm font-bold ${isCapped ? 'text-red-400' : 'text-gray-200'}`}>
                            {formatResource(val)}
                        </span>
                        {Math.abs(rate) > 0.01 && <span className={`text-[10px] ${rate > 0 ? 'text-green-500' : 'text-red-500'}`}>{rate > 0 ? '+' : ''}{rate.toFixed(1)}</span>}
                     </div>
                  </div>
               </div>
             )
          })}
       </div>
       
       {renderTooltip()}
    </div>
  );
};
