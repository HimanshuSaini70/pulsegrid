import { useMemo } from 'react';
import { useTheme } from './ThemeProvider';

export interface ChartTheme {
  grid: string;
  axis: string;
  text: string;
  mutedText: string;
  tooltipBg: string;
  tooltipBorder: string;
  series: string[];
  surfaceBg: string;
  elevatedBg: string;
}

const DARK_CHART_THEME: ChartTheme = {
  grid: 'rgba(255, 255, 255, 0.06)',
  axis: '#71717a',
  text: '#f4f4f5',
  mutedText: '#a1a1aa',
  tooltipBg: '#09090b',
  tooltipBorder: 'rgba(255, 255, 255, 0.12)',
  series: ['#10b981', '#22d3ee', '#f59e0b', '#f43f5e', '#6366f1', '#8b5cf6'],
  surfaceBg: '#0f1117',
  elevatedBg: '#161b26',
};

const LIGHT_CHART_THEME: ChartTheme = {
  grid: 'rgba(15, 23, 42, 0.08)',
  axis: '#64748b',
  text: '#0f172a',
  mutedText: '#475569',
  tooltipBg: '#ffffff',
  tooltipBorder: 'rgba(15, 23, 42, 0.14)',
  series: ['#059669', '#0284c7', '#d97706', '#e11d48', '#4f46e5', '#7c3aed'],
  surfaceBg: '#ffffff',
  elevatedBg: '#f1f5f9',
};

export function useChartTheme(): ChartTheme {
  const { resolved } = useTheme();
  return useMemo(
    () => (resolved === 'light' ? LIGHT_CHART_THEME : DARK_CHART_THEME),
    [resolved]
  );
}
