import { THEME_KEY } from '@uw/ui/components/inline-scripts.ts';
import type { Host } from './host.ts';

type Theme = 'light' | 'dark';

function storedTheme(window: Host): Theme | null {
  try {
    const theme = window.localStorage.getItem(THEME_KEY);
    return theme === 'light' || theme === 'dark' ? theme : null;
  } catch {
    return null;
  }
}

function keep(window: Host, theme: Theme | null): void {
  try {
    if (theme === null) window.localStorage.removeItem(THEME_KEY);
    else window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    return;
  }
}

export function applyTheme(window: Host): void {
  const theme = storedTheme(window);
  const root = window.document.documentElement;
  if (theme === null) delete root.dataset.theme;
  else root.dataset.theme = theme;
}

export function markTheme(window: Host): void {
  const value = storedTheme(window) ?? 'system';
  const input = window.document.querySelector(`#uw-theme-switch input[value="${value}"]`);
  if (input !== null) (input as HTMLInputElement).checked = true;
}

export function wireTheme(window: Host): void {
  window.document.addEventListener('change', (event) => {
    const input = (event.target as Element | null)?.closest?.('#uw-theme-switch input') ?? null;
    if (input === null) return;
    const value = (input as HTMLInputElement).value;
    keep(window, value === 'light' || value === 'dark' ? value : null);
    applyTheme(window);
  });
}
