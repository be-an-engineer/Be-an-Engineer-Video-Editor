import type { Canvas, Effects, PresetId, Project, TextStyle, Transform } from './types';

export interface FormatPreset {
  id: Exclude<PresetId, 'custom'>;
  label: string;
  ratio: string;
  width: number;
  height: number;
  platforms: string;
}

// From the spec's platform table.
export const FORMAT_PRESETS: FormatPreset[] = [
  { id: 'vertical', label: 'Vertical', ratio: '9:16', width: 1080, height: 1920, platforms: 'TikTok · Shorts · Reels' },
  { id: 'square', label: 'Square', ratio: '1:1', width: 1080, height: 1080, platforms: 'Instagram · Facebook feed' },
  { id: 'portrait', label: 'Portrait', ratio: '4:5', width: 1080, height: 1350, platforms: 'Instagram · LinkedIn · Facebook' },
  { id: 'landscape', label: 'Landscape', ratio: '16:9', width: 1920, height: 1080, platforms: 'YouTube · X · LinkedIn' },
  { id: 'landscape4k', label: 'Landscape 4K', ratio: '16:9', width: 3840, height: 2160, platforms: 'YouTube long-form' },
];

export function presetById(id: PresetId): FormatPreset | undefined {
  return FORMAT_PRESETS.find((p) => p.id === id);
}

export const DEFAULT_TRANSFORM: Transform = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, fit: 'contain' };
export const DEFAULT_EFFECTS: Effects = { brightness: 1, contrast: 1, saturation: 1, blur: 0, blend: 'source-over' };

export const TITLE_STYLE: TextStyle = {
  font: 'Inter', size: 96, weight: 800, color: '#ffffff', highlight: '#7fb4e6',
  stroke: '#0d2137', strokeWidth: 0, background: null, uppercase: false,
  align: 'center', maxWidth: 0.86, animation: 'pop',
};

export interface CaptionPreset {
  id: string;
  label: string;
  style: TextStyle;
  y: number;
}

// Captions wrap at 72% width so they stay clear of the platform buttons on the right.
export const CAPTION_PRESETS: CaptionPreset[] = [
  {
    id: 'engineer', label: 'Engineer (brand)', y: 0.2,
    style: {
      font: 'IBM Plex Mono', size: 64, weight: 700, color: '#f2eee4', highlight: '#7fb4e6',
      stroke: '#0d2137', strokeWidth: 0, background: '#0d2137', uppercase: true,
      align: 'center', maxWidth: 0.72, animation: 'karaoke',
    },
  },
  {
    id: 'bold', label: 'Bold pop', y: 0.18,
    style: {
      font: 'Inter', size: 84, weight: 800, color: '#ffffff', highlight: '#ffe14d',
      stroke: '#000000', strokeWidth: 7, background: null, uppercase: true,
      align: 'center', maxWidth: 0.72, animation: 'pop',
    },
  },
  {
    id: 'anton', label: 'Anton', y: 0.18,
    style: {
      font: 'Anton', size: 104, weight: 400, color: '#ffffff', highlight: '#7fb4e6',
      stroke: '#000000', strokeWidth: 8, background: null, uppercase: true,
      align: 'center', maxWidth: 0.72, animation: 'karaoke',
    },
  },
  {
    id: 'clean', label: 'Clean', y: 0.3,
    style: {
      font: 'Inter', size: 54, weight: 600, color: '#ffffff', highlight: '#ffffff',
      stroke: '#000000', strokeWidth: 4, background: null, uppercase: false,
      align: 'center', maxWidth: 0.72, animation: 'none',
    },
  },
];

export const TACK_COLORS = { silence: '#2bb3a8', filler: '#c9a227', note: '#7fb4e6', question: '#b48ce0' };

export function defaultCanvas(): Canvas {
  return { width: 1080, height: 1920, fps: 30, background: '#000000', preset: 'vertical' };
}

export function newProject(id: string, name = 'Untitled project'): Project {
  return {
    schema: 1,
    id,
    name,
    canvas: defaultCanvas(),
    assets: {},
    tracks: [
      { id: 'track_text', kind: 'text', name: 'Text', muted: false, hidden: false, locked: false },
      { id: 'track_main', kind: 'video', name: 'Main', muted: false, hidden: false, locked: false },
      { id: 'track_audio', kind: 'audio', name: 'Audio', muted: false, hidden: false, locked: false },
    ],
    clips: {},
    tacks: {},
  };
}
