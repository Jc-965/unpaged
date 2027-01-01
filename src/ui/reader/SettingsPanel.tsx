import { useEffect, useId, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import type { PanelProps } from './panel-types.ts';
import { importFontFile, listCustomFonts, removeCustomFont } from '../../fonts/fonts.ts';
import {
  BACKGROUND_PRESETS,
  FONT_PRESETS,
  clearBookOverrides,
  resetGlobalSettings,
  themeColors,
  updateSettings,
  useSettings,
  useSettingsState,
  type ReaderSettings,
  type Theme,
} from '../../store/settings.ts';
import { ChoiceButton, ColorField, FOCUS_RING, FieldHeader, Section, Slider, Swatch, Toggle, type OverrideProps } from './settings-controls.tsx';

const THEMES: { value: Theme; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'sepia', label: 'Sepia' },
  { value: 'custom', label: 'Custom' },
];

const FONT_ACCEPT = '.ttf,.otf,.woff,.woff2';
const DEFAULT_COLUMN_WIDTH = 720;
const TEXT_BUTTON = `${FOCUS_RING} rounded px-1 hover:underline`;

function formatScale(value: number): string {
  return `${Number(value.toFixed(2))}×`;
}

function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

/** CSS family value for an imported font. Imported names often contain spaces, so the name is quoted. */
function customFontValue(family: string): string {
  return `"${family}"`;
}

/** Reading settings. Edits one layer at a time, global or this book, and applies each change at once. */
export function SettingsPanel(_: PanelProps) {
  const settings = useSettings();
  const { book } = useSettingsState();
  const [bookOnly, setBookOnly] = useState(false);
  const themeId = useId();
  const presetId = useId();
  const alignId = useId();
  const hasOverrides = Object.keys(book).length > 0;
  const fullWidth = settings.columnWidth === 0;
  const customTheme = settings.theme === 'custom';

  const apply = (patch: Partial<ReaderSettings>) => (bookOnly ? updateSettings(patch, 'book') : updateSettings(patch));
  const mark = (key: keyof ReaderSettings): OverrideProps => ({
    overridden: key in book,
    onReset: () => clearBookOverrides([key]),
  });

  return (
    <div className="space-y-6 p-4 text-sm">
      <Toggle label="Apply to this book only" checked={bookOnly} onChange={setBookOnly} />

      <Section title="Typography">
        <FontFamilyField value={settings.fontFamily} onChange={(fontFamily) => apply({ fontFamily })} {...mark('fontFamily')} />
        <Slider label="Font size" value={settings.fontSize} min={12} max={36} step={1} unit="px" onChange={(fontSize) => apply({ fontSize })} {...mark('fontSize')} />
        <Slider label="Font weight" value={settings.fontWeight} min={300} max={700} step={100} onChange={(fontWeight) => apply({ fontWeight })} {...mark('fontWeight')} />
        <Slider label="Line height" value={settings.lineHeight} min={1.2} max={2.2} step={0.05} onChange={(lineHeight) => apply({ lineHeight })} {...mark('lineHeight')} />
        <Slider label="Letter spacing" value={settings.letterSpacing} min={-0.05} max={0.2} step={0.01} unit="em" onChange={(letterSpacing) => apply({ letterSpacing })} {...mark('letterSpacing')} />
        <Slider label="Word spacing" value={settings.wordSpacing} min={0} max={0.5} step={0.05} unit="em" onChange={(wordSpacing) => apply({ wordSpacing })} {...mark('wordSpacing')} />
        <Slider label="Paragraph spacing" value={settings.paragraphSpacing} min={0} max={2.5} step={0.1} unit="em" onChange={(paragraphSpacing) => apply({ paragraphSpacing })} {...mark('paragraphSpacing')} />
        <Slider label="First-line indent" value={settings.textIndent} min={0} max={3} step={0.25} unit="em" onChange={(textIndent) => apply({ textIndent })} {...mark('textIndent')} />
        <Slider label="Heading size" value={settings.headingScale} min={0.8} max={2} step={0.05} format={formatScale} onChange={(headingScale) => apply({ headingScale })} {...mark('headingScale')} />
        <div className="space-y-1">
          <FieldHeader id={alignId} label="Alignment" {...mark('textAlign')} />
          <div role="group" aria-labelledby={alignId} className="flex gap-1">
            <ChoiceButton pressed={settings.textAlign === 'left'} onClick={() => apply({ textAlign: 'left' })}>
              Left
            </ChoiceButton>
            <ChoiceButton pressed={settings.textAlign === 'justify'} onClick={() => apply({ textAlign: 'justify' })}>
              Justify
            </ChoiceButton>
          </div>
        </div>
        <Toggle label="Hyphenation" checked={settings.hyphenate} onChange={(hyphenate) => apply({ hyphenate })} {...mark('hyphenate')} />
      </Section>

      <Section title="Layout">
        <Toggle label="Full width" checked={fullWidth} onChange={(on) => apply({ columnWidth: on ? 0 : DEFAULT_COLUMN_WIDTH })} />
        <Slider
          label="Column width"
          value={fullWidth ? DEFAULT_COLUMN_WIDTH : settings.columnWidth}
          min={420}
          max={1200}
          step={20}
          unit="px"
          disabled={fullWidth}
          format={(v) => (fullWidth ? 'full' : `${v} px`)}
          onChange={(columnWidth) => apply({ columnWidth })}
          {...mark('columnWidth')}
        />
        <Slider
          label="Max line length"
          value={settings.maxLineChars}
          min={0}
          max={120}
          step={5}
          format={(v) => (v === 0 ? 'Off' : `${v} chars`)}
          onChange={(maxLineChars) => apply({ maxLineChars })}
          {...mark('maxLineChars')}
        />
        <Slider label="Side margin" value={settings.sideMargin} min={0} max={120} step={4} unit="px" onChange={(sideMargin) => apply({ sideMargin })} {...mark('sideMargin')} />
        <Slider label="Vertical padding" value={settings.verticalPadding} min={0} max={200} step={8} unit="px" onChange={(verticalPadding) => apply({ verticalPadding })} {...mark('verticalPadding')} />
        <Slider label="Chapter spacing" value={settings.chapterSpacing} min={0} max={300} step={8} unit="px" onChange={(chapterSpacing) => apply({ chapterSpacing })} {...mark('chapterSpacing')} />
      </Section>

      <Section title="Appearance">
        <div className="space-y-2">
          <FieldHeader id={themeId} label="Theme" {...mark('theme')} />
          <div role="group" aria-labelledby={themeId} className="grid grid-cols-4 gap-2">
            {THEMES.map((t) => {
              const colors = themeColors({ ...settings, theme: t.value });
              return (
                <Swatch
                  key={t.value}
                  label={t.label}
                  caption
                  background={colors.background}
                  text={colors.text}
                  border={colors.border}
                  pressed={settings.theme === t.value}
                  onClick={() => apply({ theme: t.value })}
                />
              );
            })}
          </div>
        </div>
        <div className="space-y-1">
          <FieldHeader id={presetId} label="Background presets" />
          <div role="group" aria-labelledby={presetId} className="flex flex-wrap gap-1">
            {BACKGROUND_PRESETS.map((p) => (
              <Swatch
                key={p.label}
                label={p.label}
                background={p.background}
                text={p.text}
                pressed={customTheme && settings.customBackground.toLowerCase() === p.background.toLowerCase()}
                onClick={() => apply({ theme: 'custom', customBackground: p.background, customText: p.text })}
              />
            ))}
          </div>
        </div>
        <ColorField label="Background" value={settings.customBackground} onChange={(customBackground) => apply({ theme: 'custom', customBackground })} {...mark('customBackground')} />
        <ColorField label="Text" value={settings.customText} onChange={(customText) => apply({ theme: 'custom', customText })} {...mark('customText')} />
        <ColorField label="Accent" value={settings.accent} onChange={(accent) => apply({ accent })} {...mark('accent')} />
      </Section>

      <Section title="Reading">
        <Toggle label="Show progress" checked={settings.showProgress} onChange={(showProgress) => apply({ showProgress })} {...mark('showProgress')} />
        <Toggle label="Show chapter headings" checked={settings.showChapterHeadings} onChange={(showChapterHeadings) => apply({ showChapterHeadings })} {...mark('showChapterHeadings')} />
        <Toggle label="Keyboard navigation" checked={settings.keyboardNavigation} onChange={(keyboardNavigation) => apply({ keyboardNavigation })} {...mark('keyboardNavigation')} />
        <Toggle label="Hide scrollbar" checked={settings.hideScrollbar} onChange={(hideScrollbar) => apply({ hideScrollbar })} {...mark('hideScrollbar')} />
        <Slider label="Dim images" value={settings.imageDim} min={0} max={1} step={0.1} format={formatPercent} onChange={(imageDim) => apply({ imageDim })} {...mark('imageDim')} />
        <Slider label="Reading speed" value={settings.readingSpeedWpm} min={100} max={600} step={10} unit="wpm" onChange={(readingSpeedWpm) => apply({ readingSpeedWpm })} {...mark('readingSpeedWpm')} />
      </Section>

      <div className="flex flex-col items-start gap-2 border-t pt-4 text-xs" style={{ borderColor: 'var(--border)' }}>
        {hasOverrides && (
          <button type="button" onClick={() => clearBookOverrides()} className={TEXT_BUTTON}>
            Reset this book to global
          </button>
        )}
        <button type="button" onClick={resetGlobalSettings} className={TEXT_BUTTON} style={{ color: 'var(--muted)' }}>
          Reset all to defaults
        </button>
      </div>
    </div>
  );
}

interface FontFamilyFieldProps extends OverrideProps {
  value: string;
  onChange: (fontFamily: string) => void;
}

/** Font presets, imported fonts, a free-text family, and the import control. */
function FontFamilyField({ value, onChange, overridden, onReset }: FontFamilyFieldProps) {
  const listId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [customFonts, setCustomFonts] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const known = FONT_PRESETS.some((f) => f.value === value) || customFonts.some((f) => customFontValue(f) === value);
  // The text field shows the current family only when no list entry matches it.
  const [draft, setDraft] = useState(known ? '' : value);

  useEffect(() => {
    listCustomFonts().then(setCustomFonts, () => setCustomFonts([]));
  }, []);

  useEffect(() => {
    setDraft(known ? '' : value);
  }, [known, value]);

  const selectCustom = async (family: string) => {
    // The reader re-anchors on every typography change. Waiting for the face means one reflow with final metrics.
    try {
      await document.fonts?.load(`16px "${family}"`);
    } catch {
      // A face that fails to load still becomes the selected family. The browser falls back until it is usable.
    }
    onChange(customFontValue(family));
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Clearing the input lets the same file fire change again after a remove.
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      const family = await importFontFile(file);
      setCustomFonts(await listCustomFonts());
      await selectCustom(family);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t import the font file. Try a different file.');
    }
  };

  const onRemove = async (family: string) => {
    await removeCustomFont(family);
    setCustomFonts(await listCustomFonts());
  };

  const commitDraft = () => {
    const next = draft.trim();
    if (next && next !== value) onChange(next);
  };

  const onDraftKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    commitDraft();
  };

  return (
    <div className="space-y-2">
      <FieldHeader id={listId} label="Font family" overridden={overridden} onReset={onReset} />
      <div role="group" aria-labelledby={listId} className="flex flex-col gap-1">
        {FONT_PRESETS.map((f) => (
          <ChoiceButton key={f.value} pressed={value === f.value} onClick={() => onChange(f.value)} className="w-full text-left" style={{ fontFamily: f.value }}>
            {f.label}
          </ChoiceButton>
        ))}
        {customFonts.map((family) => {
          const css = customFontValue(family);
          return (
            <div key={family} className="flex items-center gap-1">
              <ChoiceButton pressed={value === css} onClick={() => void selectCustom(family)} className="min-w-0 flex-1 truncate text-left" style={{ fontFamily: css }}>
                {family}
              </ChoiceButton>
              <button type="button" onClick={() => void onRemove(family)} aria-label={`Remove font ${family}`} className={`${TEXT_BUTTON} text-xs`} style={{ color: 'var(--muted)' }}>
                remove
              </button>
            </div>
          );
        })}
      </div>
      <label className="block text-xs">
        <span className="block" style={{ color: 'var(--muted)' }}>
          Any installed font
        </span>
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitDraft}
          onKeyDown={onDraftKey}
          placeholder="Palatino, serif"
          spellCheck={false}
          className={`${FOCUS_RING} mt-1 w-full rounded border bg-transparent px-2 py-1`}
          style={{ borderColor: 'var(--border)' }}
        />
      </label>
      <div className="flex items-center gap-2 text-xs">
        <button type="button" onClick={() => fileRef.current?.click()} className={`${FOCUS_RING} rounded border px-2 py-1`} style={{ borderColor: 'var(--border)' }}>
          Import font file
        </button>
        <input ref={fileRef} type="file" accept={FONT_ACCEPT} tabIndex={-1} aria-hidden="true" className="hidden" onChange={(e) => void onFile(e)} />
        <span style={{ color: 'var(--muted)' }}>.ttf .otf .woff .woff2</span>
      </div>
      {error && (
        <p role="alert" className="text-xs" style={{ color: 'var(--accent)' }}>
          {error}
        </p>
      )}
    </div>
  );
}
