// Project document model. Everything in here is plain JSON: it is what the
// UI edits, what agents read over MCP, what undo/redo snapshots and what gets
// saved. Media bytes never live here — only asset metadata.

export type Id = string;

export type PresetId = 'vertical' | 'square' | 'portrait' | 'landscape' | 'landscape4k' | 'custom';

export interface Canvas {
  width: number;
  height: number;
  fps: number;
  background: string;
  preset: PresetId;
}

export type AssetKind = 'video' | 'audio' | 'image';

export interface Asset {
  id: Id;
  kind: AssetKind;
  name: string;
  mime: string;
  size: number;
  /** Seconds. Images report 0 (they can be stretched to any length). */
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasVideo: boolean;
  hasAudio: boolean;
  /** First presentation timestamp in the file; media time = element time + offset. */
  timeOffset: number;
}

export type TrackKind = 'video' | 'audio' | 'text';

export interface Track {
  id: Id;
  kind: TrackKind;
  name: string;
  muted: boolean;
  hidden: boolean;
  locked: boolean;
}

export type BlendMode =
  | 'source-over' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten'
  | 'color-dodge' | 'color-burn' | 'hard-light' | 'soft-light' | 'difference'
  | 'exclusion' | 'hue' | 'saturation' | 'color' | 'luminosity';

export const BLEND_MODES: BlendMode[] = [
  'source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn',
  'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity',
];

/** Position is an offset from canvas centre as a fraction of canvas width/height,
 *  so a layout survives switching between 9:16, 1:1 and 16:9. */
export interface Transform {
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
  fit: 'contain' | 'cover';
  /** Mirror the layer left-right. */
  flipX?: boolean;
}

/** Keyframe animation. `t` is seconds from the clip's start; `ease` shapes the
 *  segment from this keyframe to the next one. Outside the keyframes the
 *  nearest value holds. Animated properties override the static transform. */
export type Ease = 'linear' | 'smooth' | 'hold';
export interface Keyframe {
  t: number;
  v: number;
  ease?: Ease;
}
export type AnimProp = 'x' | 'y' | 'scale' | 'rotation' | 'opacity';
export const ANIM_PROPS: AnimProp[] = ['x', 'y', 'scale', 'rotation', 'opacity'];
export type Anim = Partial<Record<AnimProp, Keyframe[]>>;

/** Chroma key (green screen). Greenness = (g − max(r,b)) / g per pixel. */
export interface ChromaKey {
  /** Greenness at or above which a pixel is fully background (0..1). */
  threshold: number;
  /** Width of the soft ramp below the threshold (0..1). */
  softness: number;
  /** Also remove yellow-green fringes (hair, wig strands mixed with the screen). */
  fringe: boolean;
  /** 0..1: how hard green is pulled out of the edges and the subject. */
  spill: number;
  /** 0..1, optional (default 0): hold green to the mean of red and blue on every warm pixel, solid ones too. For a fast hand
   *  blurred across the screen, which the matte keeps solid but which is still yellow-green. Leave at 0 when the subject
   *  wears or holds something yellow. */
  warm?: number;
  /** Optional, px of the source (0..4, default 0): pull the matte's edge in, against a dark or coloured outline left by the screen. */
  choke?: number;
  /** Optional 0..1 (default 0): pixels within ~3 px of the silhouette that are darker than the solid subject next to them take its
   *  colour. For a dark outline left by the screen's shadow along an arm or a shoulder. */
  rim?: number;
  /** Optional holdout: up to 4 rectangles (fractions of the source, x y w h) that are always solid subject, e.g. a laptop on the lap
   *  whose bright keys the matte speckles. Only where no green screen is ever behind them. */
  solid?: { x: number; y: number; w: number; h: number }[];
  /** Garbage matte: fractions of the source cut off on each side. */
  crop: { top: number; bottom: number; left: number; right: number };
}

export interface Effects {
  brightness: number;
  contrast: number;
  saturation: number;
  blur: number;
  blend: BlendMode;
  key?: ChromaKey | null;
}

interface ClipBase {
  id: Id;
  trackId: Id;
  /** Timeline seconds. */
  start: number;
  /** Timeline seconds. */
  duration: number;
  anim?: Anim;
  /** How much a camera above moves this layer: 1 = fully (default), 0.5 = half as much (far background), 0 = not at all. */
  parallax?: number;
}

export interface MediaClip extends ClipBase {
  type: 'media';
  assetId: Id;
  /** Source seconds where the clip begins. */
  in: number;
  /** 1 = normal. Source span = duration * speed. */
  speed: number;
  /** Linear gain, 0..2. */
  volume: number;
  fadeIn: number;
  fadeOut: number;
  transform: Transform;
  effects: Effects;
  /** Auto-ducking: gain drops to `level` over these timeline ranges (speech on other tracks). */
  duck?: Duck | null;
}

export interface Duck {
  /** Linear gain multiplier while ducked, 0..1. */
  level: number;
  /** Timeline seconds [start, end]. */
  ranges: [number, number][];
}

/** A word inside a caption, timed relative to the caption clip's start. */
export interface Word {
  text: string;
  start: number;
  end: number;
  /** Start a new line before this word. */
  br?: boolean;
}

export type FontFamily = 'Inter' | 'IBM Plex Mono' | 'Anton' | 'ZY Elegant' | 'Fira Sans';

export interface TextStyle {
  font: FontFamily;
  /** Pixels at a 1080px short side; scales with the canvas. */
  size: number;
  weight: number;
  color: string;
  /** Colour of the word being spoken (captions with word timing). */
  highlight: string;
  stroke: string;
  strokeWidth: number;
  background: string | null;
  /** Box shape: corner radius as a fraction of the line height (0.5 = pill), padding in font sizes, optional outline. */
  box?: { radius?: number; padX?: number; padY?: number; stroke?: string; strokeWidth?: number; /** One box around all lines instead of one per line. */ block?: boolean } | null;
  uppercase: boolean;
  align: 'left' | 'center' | 'right';
  /** Wrap width as a fraction of canvas width. */
  maxWidth: number;
  /** karaoke = spoken word grows and changes colour; highlight = colour only. */
  animation: 'none' | 'pop' | 'karaoke' | 'highlight';
}

/** A number that counts: the clip shows prefix + value + suffix, the value following its keyframes (t = seconds from the clip's start). */
export interface Counter {
  keys: Keyframe[];
  prefix?: string;
  suffix?: string;
}

export interface TextClip extends ClipBase {
  type: 'text';
  text: string;
  counter?: Counter | null;
  words: Word[] | null;
  role: 'title' | 'caption';
  style: TextStyle;
  transform: Transform;
}

/** A virtual camera: pans and zooms every visual layer on the tracks below it.
 *  transform.x/y = the point it looks at (offset from centre, fraction of canvas), scale = zoom. */
export interface CameraClip extends ClipBase {
  type: 'camera';
  transform: Transform;
}

export type Clip = MediaClip | TextClip | CameraClip;

export type TackKind = 'note' | 'question' | 'suggestion';

/** A review marker pinned to a time range: an agent's note, question or
 *  proposed edit. It goes "outdated" when the content under it changes. */
export interface Tack {
  id: Id;
  start: number;
  end: number;
  trackId: Id | null;
  kind: TackKind;
  color: string;
  text: string;
  author: 'agent' | 'user';
  resolved: boolean;
  /** Hash of the content under the range when the tack was made. */
  fingerprint: string;
  /** Optional edit the tack proposes; applying it is one click. */
  suggestion: import('./commands').Command | null;
  createdAt: number;
}

/** The master bus of the mix. */
export interface Master {
  /** Volume of the whole mix in dB (0 = unchanged). */
  gainDb: number;
  /** Soft limiter: peaks above about -2 dBFS are bent under -0.5 dBFS instead of clipping. */
  limiter: boolean;
}

export interface Project {
  schema: 1;
  master?: Master;
  id: Id;
  name: string;
  canvas: Canvas;
  assets: Record<Id, Asset>;
  /** UI order, top to bottom. Visual layers render bottom-up. */
  tracks: Track[];
  clips: Record<Id, Clip>;
  tacks: Record<Id, Tack>;
}
