import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement>;

/** Stroke icon on a 24px grid (lucide-style). */
const I = (d: string, extra?: (p: P) => React.ReactNode) => (props: P) => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
    <path d={d} />
    {extra?.(props)}
  </svg>
);

export const IconPlay = (props: P) => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" {...props}><path d="M8 5.2v13.6a1 1 0 0 0 1.5.86l11-6.8a1 1 0 0 0 0-1.72l-11-6.8A1 1 0 0 0 8 5.2z" /></svg>
);
export const IconPause = (props: P) => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" {...props}><rect x="6" y="4.5" width="4.2" height="15" rx="1.2" /><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.2" /></svg>
);
export const IconStop = (props: P) => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" {...props}><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
);
export const IconRecord = (props: P) => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" {...props}><circle cx="12" cy="12" r="7" /></svg>
);

// workspace
export const IconFilm = I('M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM7 3v18M17 3v18M3 7.5h4M3 12h18M3 16.5h4M17 7.5h4M17 16.5h4');
export const IconMusic = I('M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z');
export const IconType = I('M4 7V4h16v3M9 20h6M12 4v16');
export const IconCaptions = I('M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM7 15h4M14 15h3M7 11h2M12 11h5');
export const IconSparkles = I('M12 3l1.8 4.9L18.7 9.7l-4.9 1.8L12 16.4l-1.8-4.9L5.3 9.7l4.9-1.8zM19 15.5l.75 2 2 .75-2 .75-.75 2-.75-2-2-.75 2-.75zM5 3.5l.6 1.4 1.4.6-1.4.6L5 7.5l-.6-1.4L3 5.5l1.4-.6z');
export const IconImage = I('M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM21 15l-3.1-3.1a2 2 0 0 0-2.8 0L6 21');
export const IconMic = I('M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM19 11a7 7 0 0 1-14 0M12 18v3');
export const IconZap = I('M13 2 3 14h9l-1 8 10-12h-9z');
export const IconWaves = I('M2 9c2-2.7 4-2.7 6 0s4 2.7 6 0 4-2.7 6 0M2 15c2-2.7 4-2.7 6 0s4 2.7 6 0 4-2.7 6 0');
export const IconAudioLines = I('M2 10v3M6 6v11M10 3v18M14 8v7M18 5v13M22 10v3');
export const IconShuffle = I('M2 18h1.4c1.3 0 2.5-.6 3.3-1.7l6.1-8.6c.7-1.1 2-1.7 3.3-1.7H22M18 2l4 4-4 4M2 6h1.9c1.5 0 2.9.9 3.6 2.2M22 18h-5.9c-1.3 0-2.6-.7-3.3-1.8l-.5-.8M18 14l4 4-4 4');
export const IconTimer = I('M12 22a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 9v4l2.5 2.5M10 2h4');
export const IconWand = I('M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M17.8 6.2 19 5M3 21l9-9M12.2 6.2 11 5');

// inspector
export const IconMove = I('M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20');
export const IconGauge = I('M12 14l4-4M3.3 19a10 10 0 1 1 17.4 0');
export const IconSliders = I('M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6');
export const IconPalette = I('M12 22a10 10 0 1 1 10-10c0 2.2-1.8 3-3.5 3H16a2 2 0 0 0-1.5 3.3A2 2 0 0 1 12 22z', () => (
  <>
    <circle cx="7.5" cy="10.5" r="1" fill="currentColor" stroke="none" />
    <circle cx="10.5" cy="6.8" r="1" fill="currentColor" stroke="none" />
    <circle cx="15.2" cy="7.4" r="1" fill="currentColor" stroke="none" />
  </>
));
export const IconSettings = I('M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0', () => (
  <>
    <circle cx="16" cy="6" r="2" />
    <circle cx="10" cy="12" r="2" />
    <circle cx="18" cy="18" r="2" />
  </>
));

// timeline / edit
export const IconUndo = I('M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3');
export const IconRedo = I('m15 14 5-5-5-5M20 9H9a5 5 0 0 0 0 10h3');
export const IconSplit = I('M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12');
export const IconTrash = I('M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6');
export const IconRipple = I('M4 5v14M20 12H9M13 8l-4 4 4 4');
export const IconCopy = I('M8 8h11a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1zM16 8V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h4');
export const IconZoomIn = I('M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3M8 11h6M11 8v6');
export const IconZoomOut = I('M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3M8 11h6');
export const IconFit = I('M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3');
export const IconLayers = I('M12 2 2 7l10 5 10-5zM2 17l10 5 10-5M2 12l10 5 10-5');
export const IconToStart = I('M6 5v14M18 6l-9 6 9 6z');
export const IconStepBack = I('M15 6l-6 6 6 6');
export const IconStepFwd = I('M9 6l6 6-6 6');
export const IconEye = I('M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z');
export const IconEyeOff = I('M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.6 9.6 0 0 0 4.4-1');
export const IconVolume = I('M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11');
export const IconMute = I('M4 9v6h4l5 4V5L8 9zM22 9l-6 6M16 9l6 6');
export const IconLock = I('M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z');
export const IconMagnet = I('M6 3v8a6 6 0 0 0 12 0V3M6 7h4M14 7h4');

// generic
export const IconPlus = I('M12 5v14M5 12h14');
export const IconCheck = I('M20 6 9 17l-5-5');
export const IconX = I('M18 6 6 18M6 6l12 12');
export const IconChevron = I('m6 9 6 6 6-6');
export const IconDownload = I('M12 4v11M7 10l5 5 5-5M5 20h14');
export const IconImport = I('M12 15V4M7.5 8.5 12 4l4.5 4.5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3');
export const IconShield = I('M12 3 5 6v5c0 4.4 3 8.3 7 10 4-1.7 7-5.6 7-10V6zM9 12l2 2 4-4');
export const IconPlug = I('M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0zM12 16v5');
export const IconFolder = I('M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z');
export const IconSave = I('M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM7 3v5h8V3M7 21v-7h10v7');
export const IconFilePlus = I('M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M12 12v6M9 15h6');
export const IconInstall = I('M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM8 21h8M12 16v5M12 6v6M9.5 9.5 12 12l2.5-2.5');
export const IconPin = I('M12 21s-6-5.7-6-11a6 6 0 0 1 12 0c0 5.3-6 11-6 11zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z');

export function Logo({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinejoin="round">
        <path d="M24 5.5a18.5 18.5 0 1 0 13.1 5.4" strokeLinecap="round" />
        <path d="M24 3.2v4M24 40.8v4M45 24h-4M3 24h4M38.9 9.1l-2.8 2.8M9.1 38.9l2.8-2.8M38.9 38.9l-2.8-2.8M9.1 9.1l2.8 2.8" strokeLinecap="round" />
        <circle cx="24" cy="24" r="8.5" />
      </g>
    </svg>
  );
}
