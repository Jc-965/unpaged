import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Slider, Toggle, formatValue, stepValue } from './settings-controls.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(ui: ReactNode) {
  act(() => root.render(ui));
}

function click(selector: string) {
  const el = container.querySelector(selector);
  if (!el) throw new Error(`No element matches ${selector}`);
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('stepValue', () => {
  it('rounds to the step precision', () => {
    expect(stepValue(1.65, 0.05, 1.2, 2.2, 1)).toBe(1.7);
    expect(stepValue(0.7, 0.1, 0, 2.5, 1)).toBe(0.8);
    expect(stepValue(0.03, 0.01, -0.05, 0.2, -1)).toBe(0.02);
  });

  it('clamps at both ends', () => {
    expect(stepValue(36, 1, 12, 36, 1)).toBe(36);
    expect(stepValue(-0.05, 0.01, -0.05, 0.2, -1)).toBe(-0.05);
    expect(stepValue(1190, 20, 420, 1200, 1)).toBe(1200);
  });
});

describe('formatValue', () => {
  it('shows the step precision and the unit', () => {
    expect(formatValue(18, 1, 'px')).toBe('18 px');
    expect(formatValue(1.65, 0.05)).toBe('1.65');
    expect(formatValue(0.2, 0.1, 'em')).toBe('0.2 em');
  });
});

describe('Slider', () => {
  it('labels the range input and shows the value', () => {
    render(<Slider label="Font size" value={18} min={12} max={36} step={1} unit="px" onChange={() => {}} />);
    const input = container.querySelector<HTMLInputElement>('input[type="range"]');
    const label = container.querySelector<HTMLLabelElement>('label');
    expect(input).not.toBeNull();
    expect(label?.htmlFor).toBe(input?.id);
    expect(label?.textContent).toBe('Font size');
    expect(input?.getAttribute('aria-valuetext')).toBe('18 px');
    expect(container.textContent).toContain('18 px');
  });

  it('steps by one unit from the buttons and from the input', () => {
    const onChange = vi.fn();
    render(<Slider label="Line height" value={1.65} min={1.2} max={2.2} step={0.05} onChange={onChange} />);
    click('[aria-label="Increase Line height"]');
    expect(onChange).toHaveBeenLastCalledWith(1.7);
    click('[aria-label="Decrease Line height"]');
    expect(onChange).toHaveBeenLastCalledWith(1.6);
  });

  it('uses the format callback for the displayed value', () => {
    render(<Slider label="Max line length" value={0} min={0} max={120} step={5} format={(v) => (v === 0 ? 'Off' : `${v} chars`)} onChange={() => {}} />);
    const input = container.querySelector<HTMLInputElement>('input[type="range"]');
    expect(input?.getAttribute('aria-valuetext')).toBe('Off');
    expect(container.textContent).toContain('Off');
  });

  it('disables the button at the matching bound', () => {
    render(<Slider label="Font size" value={36} min={12} max={36} step={1} unit="px" onChange={() => {}} />);
    expect(container.querySelector<HTMLButtonElement>('[aria-label="Increase Font size"]')?.disabled).toBe(true);
    expect(container.querySelector<HTMLButtonElement>('[aria-label="Decrease Font size"]')?.disabled).toBe(false);
  });

  it('shows the override mark and resets only when overridden', () => {
    const onReset = vi.fn();
    render(<Slider label="Font size" value={18} min={12} max={36} step={1} onChange={() => {}} />);
    expect(container.querySelector('[aria-label="Reset Font size to global"]')).toBeNull();
    render(<Slider label="Font size" value={18} min={12} max={36} step={1} onChange={() => {}} overridden onReset={onReset} />);
    click('[aria-label="Reset Font size to global"]');
    expect(onReset).toHaveBeenCalledTimes(1);
  });
});

describe('Toggle', () => {
  it('reports the flipped value and exposes aria-pressed', () => {
    const onChange = vi.fn();
    render(<Toggle label="Hyphenation" checked={false} onChange={onChange} />);
    const button = container.querySelector<HTMLButtonElement>('button[aria-pressed]');
    expect(button?.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('label')?.htmlFor).toBe(button?.id);
    click('button[aria-pressed]');
    expect(onChange).toHaveBeenCalledWith(true);
  });
});
