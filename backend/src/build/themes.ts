/**
 * AppFactory Theme Library — simplified to two clean, polished themes:
 *   1) "dark-glass" : Dark glass / Aurora Violet-Cyan (default)
 *   2) "light"      : Clean light palette (independent light scheme)
 * Every app ships both palettes with a persisted toggle; themeId selects the default.
 * No noisy background patterns, no theme names displayed in UI, centered bottom navigation.
 */

export interface ThemePalette {
  id: string;
  faName: string;
  primary: string;
  secondary: string;
}

export interface ThemeLayout {
  id: string;
  faName: string;
  actionPlacement: 'hero' | 'inline';
  navStyle: 'bottom_dock';
  headerStyle: 'compact';
  density: 'comfortable';
  preferredMotifs: string[];
  preferredCards: string[];
  cornerBase: number;
  blueprint: string;
}

export interface AppTheme {
  id: string;
  name: string;
  layout: ThemeLayout;
  palette: ThemePalette;
  mood: string;
  motif: string;
  cardStyle: string;
  cornerRadius: number;
  defaultDark: boolean;
}

const VIOLET_CYAN: ThemePalette = { id: 'violet-cyan', faName: 'بنفش-فیروزه‌ای', primary: '#8B5CF6', secondary: '#00D9FF' };

const BASE_LAYOUT: ThemeLayout = {
  id: 'simple', faName: 'ساده و تمیز', actionPlacement: 'inline', navStyle: 'bottom_dock', headerStyle: 'compact', density: 'comfortable',
  preferredMotifs: ['aurora'], preferredCards: ['glass'], cornerBase: 24,
  blueprint: 'چیدمان ساده و تمیز: هدر فشرده با نام اپ و کلید تم، محتوای تک‌ستونه با کارت‌های شیشه‌ای آرام، دکمهٔ اصلی تمام‌عرض داخل جریان صفحه، و یک نوار ناوبری پایین solid با آیتم‌های وسط‌چین و فاصله‌گذاری مساوی. بدون شلوغی، بدون افکت‌های سنگین، بدون دکمهٔ شناور روی محتوا.',
};

export const THEME_LAYOUTS: ThemeLayout[] = [BASE_LAYOUT];
export const THEME_PALETTES: ThemePalette[] = [VIOLET_CYAN];

export const THEMES: AppTheme[] = [
  {
    id: 'dark-glass', name: 'دارک شیشه‌ای', layout: BASE_LAYOUT, palette: VIOLET_CYAN,
    mood: 'آرام، تیره و شیشه‌ای', motif: 'aurora', cardStyle: 'glass', cornerRadius: 24, defaultDark: true,
  },
  {
    id: 'light', name: 'لایت', layout: BASE_LAYOUT, palette: VIOLET_CYAN,
    mood: 'روشن، تمیز و مینیمال', motif: 'aurora', cardStyle: 'glass', cornerRadius: 24, defaultDark: false,
  },
];

export function allThemes(): AppTheme[] {
  return THEMES;
}

export function findTheme(themeId: string | null | undefined): AppTheme | null {
  const id = String(themeId || '').trim().toLowerCase();
  if (!id) return null;
  if (id === 'light' || id === 'lite' || id.includes('light')) return THEMES[1];
  if (id === 'dark-glass' || id === 'dark' || id.includes('dark')) return THEMES[0];
  // Backward compatibility: old 144-theme ids collapse to the clean dark-glass theme.
  if (THEME_LAYOUTS.some(layout => id.startsWith(layout.id + '-')) || id.includes('-')) return THEMES[0];
  return null;
}

export function fallbackTheme(seed: string): AppTheme {
  const text = String(seed || '');
  return /light|روشن|لایت/i.test(text) ? THEMES[1] : THEMES[0];
}

export function resolveTheme(themeId: string | null | undefined, fallbackSeed: string): AppTheme {
  return findTheme(themeId) || fallbackTheme(fallbackSeed);
}

export function themeCatalogPrompt(): string {
  return `THEME OPTIONS (only two clean themes — do NOT use weird/multi-color themes):
- "dark-glass": dark glass / aurora violet-cyan (default, #090B14 base, glass cards, soft violet/cyan accents)
- "light": clean light theme (#F7F8FC background, white cards, violet/cyan accents)
Choose themeId "dark-glass" for most apps, or "light" if a bright/clean look fits the product better. Every app still ships BOTH palettes with a persisted dark/light toggle. Design must stay simple, centered, uncluttered: one column, inline full-width primary button, solid bottom navigation with evenly centered items, no theme/motif/layout names visible in UI.`;
}

export function themeBlueprintText(theme: AppTheme): string {
  return [
    `# App Design`,
    '',
    `- Theme: ${theme.name} (${theme.id}) — default ${theme.defaultDark ? 'dark' : 'light'}, includes both dark glass & light palettes with toggle`,
    `- Style: ${theme.mood}`,
    `- Palette: ${theme.palette.primary} + ${theme.palette.secondary} on clean dark/light surfaces`,
    '',
    '## Layout rules (simple, clean, centered)',
    BASE_LAYOUT.blueprint,
    '',
    'Use ThemeHeader, ThemeNavBar, ThemeActionHost and AppInfoHeader from ui/components/ThemeShells.kt.',
  ].join('\n');
}
