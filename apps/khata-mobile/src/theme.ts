export interface ThemePalette {
  mode: 'light' | 'dark';
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  borderStrong: string;
  text: string;
  textMuted: string;
  accent: string;
  accentSoft: string;
  accentText: string;
  danger: string;
  dangerSoft: string;
  warning: string;
  warningSoft: string;
  warningText: string;
  info: string;
  infoSoft: string;
  tabBg: string;
}

export const LIGHT_THEME: ThemePalette = {
  mode: 'light',
  bg: '#F1F5F9',
  surface: '#FFFFFF',
  surfaceAlt: '#F8FAFC',
  border: '#CBD5E1',
  borderStrong: '#94A3B8',
  text: '#0F172A',
  textMuted: '#475569',
  accent: '#059669',
  accentSoft: '#D1FAE5',
  accentText: '#065F46',
  danger: '#DC2626',
  dangerSoft: '#FEE2E2',
  warning: '#D97706',
  warningSoft: '#FEF3C7',
  warningText: '#92400E',
  info: '#0284C7',
  infoSoft: '#E0F2FE',
  tabBg: '#FFFFFF',
};

export const DARK_THEME: ThemePalette = {
  mode: 'dark',
  bg: '#020617',
  surface: '#0F172A',
  surfaceAlt: '#1E293B',
  border: '#334155',
  borderStrong: '#475569',
  text: '#F8FAFC',
  textMuted: '#94A3B8',
  accent: '#10B981',
  accentSoft: '#064E3B',
  accentText: '#6EE7B7',
  danger: '#F87171',
  dangerSoft: '#450A0A',
  warning: '#FBBF24',
  warningSoft: '#451A03',
  warningText: '#FDE68A',
  info: '#38BDF8',
  infoSoft: '#0C4A6E',
  tabBg: '#0F172A',
};
