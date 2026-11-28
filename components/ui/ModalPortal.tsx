import { ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * Renders a full-window overlay at the end of <body> instead of inside the panel that opened it.
 * A panel with a CSS transform (centering, slide-in animation) or overflow:hidden would otherwise
 * become the overlay's frame, so a "fixed inset-0" dialog got squeezed into the panel's box.
 */
export const ModalPortal = ({ children }: { children: ReactNode }) => createPortal(children, document.body);
