import { useId, type CSSProperties, type ReactNode } from 'react';

/** Focus ring shared by every control in the settings panel. The ring color follows the theme accent. */
export const FOCUS_RING = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)';

export interface OverrideProps {
  /** True when the per-book layer sets this field. The control shows an accent dot and a reset action. */
  overridden?: boolean;
  onReset?: () => void;
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="text-[11px] font-semibold tracking-wider uppercase" style={{ color: 'var(--muted)' }}>
        {title}
      </h3>
      {children}
    </section>
  );
}

/** Accent dot and reset button for a field with a per-book override. Renders nothing otherwise. */
export function OverrideMark({ label, overridden, onReset }: OverrideProps & { label: string }) {
  if (!overridden) return null;
  return (
    <>
      <span aria-hidden="true" className="inline-block h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: 'var(--accent)' }} />
      <button
        type="button"
        onClick={onReset}
        aria-label={`Reset ${label} to global`}
        className={`${FOCUS_RING} shrink-0 rounded px-1 hover:underline`}
        style={{ color: 'var(--muted)' }}
      >
        reset
      </button>
    </>
  );
}

interface FieldHeaderProps extends OverrideProps {
  label: string;
  /** Id of the control the label describes. Without it the label is plain text, for groups that use aria-labelledby. */
  htmlFor?: string;
  id?: string;
  /** Rendered at the right edge, usually the current value. */
  trailing?: ReactNode;
}

export function FieldHeader({ label, htmlFor, id, trailing, overridden, onReset }: FieldHeaderProps) {
  const text = htmlFor ? (
    <label id={id} htmlFor={htmlFor} className="min-w-0 truncate">
      {label}
    </label>
  ) : (
    <span id={id} className="min-w-0 truncate">
      {label}
    </span>
  );
  return (
    <div className="flex items-center gap-2 text-xs">
      {text}
      <OverrideMark label={label} overridden={overridden} onReset={onReset} />
      {trailing !== undefined && (
        <span className="ml-auto shrink-0 tabular-nums" style={{ color: 'var(--muted)' }}>
          {trailing}
        </span>
      )}
    </div>
  );
}

export function decimalsOf(step: number): number {
  const text = String(step);
  const dot = text.indexOf('.');
  return dot < 0 ? 0 : text.length - dot - 1;
}

/**
 * Moves value one step in direction and clamps it to [min, max]. The result is rounded to the step's
 * precision, so repeated presses never accumulate float error such as 1.7000000000000002.
 */
export function stepValue(value: number, step: number, min: number, max: number, direction: 1 | -1): number {
  const next = Math.min(max, Math.max(min, value + direction * step));
  return Number(next.toFixed(decimalsOf(step)));
}

export function formatValue(value: number, step: number, unit?: string): string {
  const text = value.toFixed(decimalsOf(step));
  return unit ? `${text} ${unit}` : text;
}

interface SliderProps extends OverrideProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** Suffix after the number, for example "px" or "em". */
  unit?: string;
  disabled?: boolean;
  /** Replaces the default "value unit" text, for example "Off" at zero or a percent. */
  format?: (value: number) => string;
  onChange: (value: number) => void;
}

const STEP_BUTTON = `${FOCUS_RING} h-6 w-6 shrink-0 rounded text-sm leading-none disabled:opacity-40`;

/** Range slider with the current value beside the label and one-step buttons at each end. */
export function Slider({ label, value, min, max, step, unit, disabled, format, onChange, overridden, onReset }: SliderProps) {
  const id = useId();
  const text = format ? format(value) : formatValue(value, step, unit);
  return (
    <div className="space-y-1">
      <FieldHeader label={label} htmlFor={id} trailing={text} overridden={overridden} onReset={onReset} />
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label={`Decrease ${label}`}
          disabled={disabled || value <= min}
          onClick={() => onChange(stepValue(value, step, min, max, -1))}
          className={STEP_BUTTON}
          style={{ background: 'var(--bg)' }}
        >
          {'−'}
        </button>
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          aria-valuetext={text}
          onChange={(e) => onChange(Number(e.target.value))}
          className={`${FOCUS_RING} min-w-0 flex-1 disabled:opacity-40`}
          style={{ accentColor: 'var(--accent)' }}
        />
        <button
          type="button"
          aria-label={`Increase ${label}`}
          disabled={disabled || value >= max}
          onClick={() => onChange(stepValue(value, step, min, max, 1))}
          className={STEP_BUTTON}
          style={{ background: 'var(--bg)' }}
        >
          +
        </button>
      </div>
    </div>
  );
}

interface ToggleProps extends OverrideProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

/** On/off switch. The button carries aria-pressed and takes its name from the visible label. */
export function Toggle({ label, checked, onChange, overridden, onReset }: ToggleProps) {
  const id = useId();
  return (
    <div className="flex items-center gap-2 text-xs">
      <label htmlFor={id} className="min-w-0 flex-1 truncate">
        {label}
      </label>
      <OverrideMark label={label} overridden={overridden} onReset={onReset} />
      <button
        id={id}
        type="button"
        aria-pressed={checked}
        onClick={() => onChange(!checked)}
        className={`${FOCUS_RING} relative h-4 w-7 shrink-0 rounded-full transition-colors`}
        style={{ background: checked ? 'var(--accent)' : 'var(--muted)' }}
      >
        <span
          aria-hidden="true"
          className="absolute top-0.5 left-0.5 h-3 w-3 rounded-full transition-transform"
          style={{ background: 'var(--bg)', transform: checked ? 'translateX(12px)' : 'none' }}
        />
      </button>
    </div>
  );
}

interface ChoiceButtonProps {
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}

/** One option in a small set. Accent border and text mark the pressed option. */
export function ChoiceButton({ pressed, onClick, children, className = '', style }: ChoiceButtonProps) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`${FOCUS_RING} rounded border px-2 py-1 text-xs ${className}`}
      style={{ borderColor: pressed ? 'var(--accent)' : 'var(--border)', color: pressed ? 'var(--accent)' : 'inherit', ...style }}
    >
      {children}
    </button>
  );
}

interface SwatchProps {
  label: string;
  background: string;
  text: string;
  /** Ring color when not pressed. Defaults to the theme border. */
  border?: string;
  pressed: boolean;
  onClick: () => void;
  /** Shows the label under the circle. Without it the label is the accessible name only. */
  caption?: boolean;
}

/** Round color sample with "Aa" in the text color. Pressed swatches get an accent ring. */
export function Swatch({ label, background, text, border = 'var(--border)', pressed, onClick, caption }: SwatchProps) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={caption ? undefined : label}
      onClick={onClick}
      className={`${FOCUS_RING} flex flex-col items-center gap-1 rounded py-1 text-xs`}
      style={{ color: pressed ? 'var(--accent)' : 'inherit' }}
    >
      <span
        aria-hidden="true"
        className="flex h-8 w-8 items-center justify-center rounded-full text-[11px]"
        style={{ background, color: text, boxShadow: pressed ? '0 0 0 2px var(--accent)' : `0 0 0 1px ${border}` }}
      >
        Aa
      </span>
      {caption && label}
    </button>
  );
}

interface ColorFieldProps extends OverrideProps {
  label: string;
  /** Six-digit hex color, the only form the native color input accepts. */
  value: string;
  onChange: (value: string) => void;
}

export function ColorField({ label, value, onChange, overridden, onReset }: ColorFieldProps) {
  const id = useId();
  return (
    <div className="flex items-center gap-2 text-xs">
      <label htmlFor={id} className="min-w-0 flex-1 truncate">
        {label}
      </label>
      <OverrideMark label={label} overridden={overridden} onReset={onReset} />
      <span className="tabular-nums" style={{ color: 'var(--muted)' }}>
        {value}
      </span>
      <input
        id={id}
        type="color"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${FOCUS_RING} h-6 w-8 shrink-0 cursor-pointer rounded border bg-transparent p-0`}
        style={{ borderColor: 'var(--border)' }}
      />
    </div>
  );
}
