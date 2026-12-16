import { useEffect, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react';

type Variant = 'primary' | 'ghost' | 'danger' | 'ok' | 'plain' | 'accent' | 'cta';

/** Shared look for text inputs and selects: a faint well with a cyan focus ring. */
export const FIELD =
  'rounded-md border border-line bg-white/[0.03] text-text transition-[border-color,background-color,box-shadow] duration-150 hover:border-line-strong focus:border-sky/60 focus:bg-white/[0.05] focus:shadow-[0_0_0_3px_rgb(18_181_203/0.15)] focus:outline-none';

export function Button({ variant = 'ghost', className = '', small, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; small?: boolean }) {
  const base =
    'inline-flex items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-[background-color,border-color,color,box-shadow,opacity] duration-150 disabled:opacity-35 disabled:pointer-events-none active:translate-y-px';
  const size = small ? 'h-7 px-2.5 text-[12px]' : 'h-9 px-3.5 text-[13px]';
  const v = {
    primary:
      'bg-paper text-ink font-semibold hover:bg-[#f3f4f7] shadow-[inset_0_1px_0_rgb(255_255_255/0.7),0_1px_2px_rgb(0_0_0/0.5),0_0_0_1px_rgb(0_0_0/0.2)]',
    accent: 'border border-sky/40 bg-sky/15 text-sky hover:bg-sky/25 hover:border-sky/60',
    cta: 'bg-sky text-[#03161a] font-semibold hover:bg-[#3dd3e4] shadow-[inset_0_1px_0_rgb(255_255_255/0.45),0_0_0_1px_rgb(0_0_0/0.25),0_6px_20px_-6px_rgb(31_196_216/0.6)]',
    ghost: 'border border-line-strong bg-white/[0.03] text-text hover:bg-white/[0.07] hover:border-white/20',
    danger: 'border border-bad/35 bg-bad/[0.07] text-bad hover:bg-bad/15 hover:border-bad/55',
    ok: 'border border-ok/35 bg-ok/[0.07] text-ok hover:bg-ok/15 hover:border-ok/55',
    plain: 'text-muted hover:text-text hover:bg-white/[0.06]',
  }[variant];
  return <button type="button" className={`${base} ${size} ${v} ${className}`} {...rest} />;
}

export function Section({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-4 last:border-b-0">
      <div className="mb-3 flex min-h-6 items-center justify-between gap-2">
        <h3 className="text-[12.5px] font-semibold text-text">{title}</h3>
        {right}
      </div>
      <div className="flex flex-col gap-3">{children}</div>
    </section>
  );
}

/** Inline style that drives the cyan fill of a range input. */
export const rangeFill = (v: number, min: number, max: number) =>
  ({ '--p': `${Math.max(0, Math.min(100, ((v - min) / (max - min || 1)) * 100))}%` }) as CSSProperties;

/** Slider + exact number entry. Commits on release/enter so each drag is one undo step. */
export function SliderField({
  label, value, min, max, step = 0.01, unit = '', onCommit, format,
}: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string;
  onCommit: (v: number) => void; format?: (v: number) => string;
}) {
  const [draft, setDraft] = useState(value);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(false);
  useEffect(() => setDraft(value), [value]);
  const shown = format ? format(draft) : `${Math.round(draft * 100) / 100}${unit}`;
  return (
    <label className="grid grid-cols-[84px_1fr_58px] items-center gap-2">
      <span className="text-[11.5px] text-muted">{label}</span>
      <input
        type="range" min={min} max={max} step={step} value={draft}
        style={rangeFill(draft, min, max)}
        onChange={(e) => setDraft(Number(e.target.value))}
        onPointerUp={() => draft !== value && onCommit(draft)}
        onKeyUp={() => draft !== value && onCommit(draft)}
      />
      <input
        className={`${FIELD} w-full px-1.5 py-0.5 text-right font-mono text-[11px] tabular-nums`}
        value={editing ? text : shown}
        onFocus={() => {
          setEditing(true);
          setText(String(Math.round(draft * 1000) / 1000));
        }}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          setEditing(false);
          const v = parseFloat(text);
          if (Number.isFinite(v) && v !== value) onCommit(Math.min(max, Math.max(min, v)));
        }}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
    </label>
  );
}

export function NumberField({ label, value, onCommit, step = 0.1, min = -Infinity, max = Infinity, suffix }: { label: string; value: number; onCommit: (v: number) => void; step?: number; min?: number; max?: number; suffix?: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(Math.round(value * 1000) / 1000)), [value]);
  const commit = () => {
    const v = parseFloat(text);
    if (Number.isFinite(v) && v !== value) onCommit(Math.min(max, Math.max(min, v)));
    else setText(String(Math.round(value * 1000) / 1000));
  };
  return (
    <label className="grid grid-cols-[84px_1fr] items-center gap-2">
      <span className="text-[11.5px] text-muted">{label}</span>
      <span className="flex items-center gap-1.5">
        <input
          type="number" step={step}
          className={`${FIELD} h-7 w-full px-2 font-mono text-[11.5px] tabular-nums`}
          value={text} onChange={(e) => setText(e.target.value)} onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        {suffix && <span className="w-4 font-mono text-[10.5px] text-faint">{suffix}</span>}
      </span>
    </label>
  );
}

export function SelectField<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <label className="grid grid-cols-[84px_1fr] items-center gap-2">
      <span className="text-[11.5px] text-muted">{label}</span>
      <select
        className={`${FIELD} h-7 w-full min-w-0 truncate pl-2 pr-7 text-[12px]`}
        value={value} onChange={(e) => onChange(e.target.value as T)}
      >
        {options.map(([v, l]) => (
          <option key={v} value={v}>{l}</option>
        ))}
      </select>
    </label>
  );
}

export function ColorField({ label, value, onChange, allowNone }: { label: string; value: string | null; onChange: (v: string | null) => void; allowNone?: boolean }) {
  return (
    <label className="grid grid-cols-[84px_1fr] items-center gap-2">
      <span className="text-[11.5px] text-muted">{label}</span>
      <span className="flex items-center gap-2">
        <input type="color" value={value ?? '#000000'} onChange={(e) => onChange(e.target.value)} className="h-6 w-9 cursor-pointer rounded-md border border-line-strong bg-white/[0.03]" />
        <span className="font-mono text-[11px] uppercase text-faint">{value ?? 'none'}</span>
        {allowNone && value && (
          <button type="button" className="ml-auto rounded px-1 text-[11px] text-muted hover:bg-white/[0.06] hover:text-text" onClick={() => onChange(null)}>Clear</button>
        )}
      </span>
    </label>
  );
}

export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="group flex cursor-pointer items-center gap-2 text-[12px] text-muted hover:text-text">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span
        aria-hidden="true"
        className="relative h-[16px] w-[28px] shrink-0 rounded-full border border-line-strong bg-white/[0.06] transition-colors duration-200 peer-checked:border-sky/60 peer-checked:bg-sky/35 peer-focus-visible:shadow-[0_0_0_3px_rgb(18_181_203/0.3)] after:absolute after:left-[2px] after:top-[2px] after:h-[10px] after:w-[10px] after:rounded-full after:bg-muted after:transition-transform after:duration-200 peer-checked:after:translate-x-[12px] peer-checked:after:bg-text"
      />
      {label}
    </label>
  );
}

export function Progress({ value }: { value: number | null }) {
  return (
    <div className="relative h-1 overflow-hidden rounded-full bg-white/[0.08]">
      {value === null ? (
        <div className="absolute inset-y-0 w-1/3 rounded-full bg-sky" style={{ animation: 'indeterminate 1.2s linear infinite' }} />
      ) : (
        <div className="h-full rounded-full bg-sky shadow-[0_0_8px_rgb(18_181_203/0.6)] transition-[width] duration-150" style={{ width: `${Math.round(value * 100)}%` }} />
      )}
    </div>
  );
}

/** Segmented control. */
export function Tabs<T extends string>({ value, options, onChange, className = '' }: { value: T; options: { id: T; label: string; icon?: ReactNode }[]; onChange: (v: T) => void; className?: string }) {
  return (
    <div role="tablist" className={`flex rounded-[10px] bg-black/30 p-[3px] ring-1 ring-inset ring-line ${className}`}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-[7px] px-2 py-1.5 text-[12px] font-medium transition-[background-color,color,box-shadow] duration-150 ${value === o.id ? 'bg-white/[0.1] text-text shadow-[inset_0_1px_0_rgb(255_255_255/0.08),0_1px_3px_rgb(0_0_0/0.45)]' : 'text-faint hover:text-muted'}`}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Square icon button with a tooltip. */
export function IconButton({ label, children, active, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors duration-150 disabled:pointer-events-none disabled:opacity-30 ${active ? 'bg-sky/15 text-sky' : 'text-muted hover:bg-white/[0.07] hover:text-text'} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

/** Panel header for the left column. */
export function PanelHeader({ title, subtitle, right }: { title: string; subtitle?: string; right?: ReactNode }) {
  return (
    <div className="flex min-h-14 items-center gap-3 border-b border-line px-4 py-3">
      <div className="min-w-0 flex-1">
        <h2 className="text-[15px] font-semibold tracking-tight text-text">{title}</h2>
        {subtitle && <p className="mt-0.5 truncate text-[11.5px] text-faint">{subtitle}</p>}
      </div>
      {right}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-5 py-6 text-center text-[12px] leading-relaxed text-faint">{children}</p>;
}
