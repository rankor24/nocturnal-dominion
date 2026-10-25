import { useEffect, useState } from 'react';

/** The wide layout of the v2 design (map fills the screen, panels float, dock at the bottom). Below it: the phone layout. */
const QUERY = '(min-width: 900px)';

export const useIsDesktop = () => {
    const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia(QUERY).matches);
    useEffect(() => {
        const mq = window.matchMedia(QUERY);
        const on = () => setWide(mq.matches);
        mq.addEventListener('change', on);
        on();
        return () => mq.removeEventListener('change', on);
    }, []);
    return wide;
};
