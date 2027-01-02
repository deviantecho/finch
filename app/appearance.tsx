'use client';

import { useSyncExternalStore } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';

const themes = [
  { value: 'system', name: 'System', Icon: Monitor },
  { value: 'light', name: 'Light', Icon: Sun },
  { value: 'dark', name: 'Dark', Icon: Moon },
] as const;
const key = 'finch-theme';

function applyTheme(value: string | null) {
  document.documentElement.dataset.theme = value === 'light' || value === 'dark' ? value : 'system';
  document.documentElement.dataset.palette = value === 'light' || value === 'dark' ? value
    : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  window.dispatchEvent(new Event(key));
}

function subscribe(update: () => void) {
  const preference = matchMedia('(prefers-color-scheme: dark)');
  const follow = () => {
    if (document.documentElement.dataset.theme === 'system') applyTheme('system');
  };
  preference.addEventListener('change', follow);
  const sync = (event: StorageEvent) => {
    if (event.key === key || event.key === null) applyTheme(event.newValue);
  };
  window.addEventListener(key, update);
  window.addEventListener('storage', sync);
  return () => {
    preference.removeEventListener('change', follow);
    window.removeEventListener(key, update);
    window.removeEventListener('storage', sync);
  };
}

function select(value: string) {
  applyTheme(value);
  try { localStorage.setItem(key, value); } catch { /* Keep the choice for this tab. */ }
}

export function Appearance({ compact = false }: { compact?: boolean }) {
  const current = useSyncExternalStore(subscribe, () => document.documentElement.dataset.theme, () => 'system');
  const { Icon, name } = themes.find(theme => theme.value === current) ?? themes[0];
  if (compact) return (
    <label className="theme-picker" title={'Appearance · ' + name}>
      <Icon size={17} aria-hidden="true" />
      <select aria-label="Appearance" value={current} onChange={event => select(event.target.value)}>
        {themes.map(theme => <option key={theme.value} value={theme.value}>{theme.name}</option>)}
      </select>
    </label>
  );
  return (
    <div className="settings-row">
      <span>Appearance</span>
      <div className="workspace-toggle" role="group" aria-label="Appearance">
        {themes.map(({ value, name, Icon }) => <button type="button" key={value} aria-pressed={value === current}
          className={'workspace-choice theme-option' + (value === current ? ' active' : '')}
          onClick={() => select(value)}><Icon size={14} aria-hidden="true" />{name}</button>)}
      </div>
    </div>
  );
}
