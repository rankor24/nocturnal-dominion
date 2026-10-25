import { useEffect, useRef } from 'react';

/**
 * Escape closes the topmost open thing only. Every caller that is active sits on one shared stack in the order it
 * opened, and a key press goes to the last entry. So an inspector opened over a panel closes first, then the panel,
 * and only when nothing is open does the shell's own handler (opening the pause menu) get the key.
 */
const stack: symbol[] = [];
let listening = false;

const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || stack.length === 0) return;
    const top = handlers.get(stack[stack.length - 1]);
    if (top) { e.preventDefault(); top(); }
};
const handlers = new Map<symbol, () => void>();

export const useEscape = (onEscape: () => void, active = true) => {
    const ref = useRef(onEscape);
    ref.current = onEscape;
    useEffect(() => {
        if (!active) return;
        const id = Symbol('esc');
        stack.push(id);
        handlers.set(id, () => ref.current());
        if (!listening) { window.addEventListener('keydown', onKey); listening = true; }
        return () => {
            const i = stack.indexOf(id);
            if (i >= 0) stack.splice(i, 1);
            handlers.delete(id);
        };
    }, [active]);
};
