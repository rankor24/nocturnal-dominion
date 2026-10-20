import React from 'react';

/** The one close button for every modal, drawer and card: 40 px tap area, same glyph and colours everywhere. */
export const CloseButton = ({ onClick, className = '', label = 'Close' }: { onClick: () => void; className?: string; label?: string }) => (
    <button
        type="button"
        onClick={onClick}
        aria-label={label}
        title={label}
        className={`w-10 h-10 flex-none flex items-center justify-center rounded-full text-gray-400 text-lg leading-none hover:text-white hover:bg-white/10 transition-colors ${className}`}
    >
        ✕
    </button>
);
