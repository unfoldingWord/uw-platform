import { inApp } from './register.ts';

export function wireFreshOnRestore(view: Window, reload: () => void): void {
  if (!inApp(view)) return;
  view.addEventListener('pageshow', (event) => {
    if (event.persisted) reload();
  });
}
