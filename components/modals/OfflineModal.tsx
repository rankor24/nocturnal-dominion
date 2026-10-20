
import React from 'react';

interface OfflineModalProps {
    report: string;
    onClose: () => void;
}

export const OfflineModal = ({ report, onClose }: OfflineModalProps) => {
    return (
        <div className="fixed inset-0 z-[2000] bg-black/90 backdrop-blur-md flex items-center justify-center p-6 animate-in fade-in duration-300">
            <div className="bg-void-900 border border-red-900 p-6 rounded-lg max-w-sm w-full max-h-[calc(100dvh-3rem)] flex flex-col text-center shadow-[0_0_30px_rgba(220,38,38,0.3)]" role="dialog" aria-modal="true">
            <h2 className="font-gothic text-2xl text-red-500 mb-4">The Long Night Ends</h2>
            <div className="text-gray-300 whitespace-pre-wrap mb-6 font-mono text-sm overflow-y-auto custom-scrollbar min-h-0">{report}</div>
            <button 
                onClick={onClose}
                className="w-full flex-none bg-red-900 hover:bg-red-800 text-white py-2.5 rounded font-bold border border-red-700 transition-colors"
            >
                AWAKEN
            </button>
            </div>
        </div>
    );
};
