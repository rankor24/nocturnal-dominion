import { useEffect } from 'react';

/** Calls onEscape when the Escape key is pressed, while `active` is true. */
export const useEscape = (onEscape: () => void, active = true) => {
    useEffect(() => {
        if (!active) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onEscape(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onEscape, active]);
};
