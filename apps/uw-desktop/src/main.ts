import './jitless.ts';
import { offlineConfigOf, type OfflineConfig } from '@uw/offline-ui/offline-config';
import { startDesktop } from './app.ts';
import { tauriBridge } from './bridge.ts';
import { openSqliteStore } from './store/sqlite-store.ts';
import { tauriSqlPort } from './store/tauri-sql.ts';

function configOf(document: Document): OfflineConfig {
  const meta = document.querySelector('meta[name="uw-offline-config"]');
  try {
    return offlineConfigOf(JSON.parse(meta?.getAttribute('content') ?? 'null'));
  } catch {
    return offlineConfigOf(null);
  }
}

function failed(): void {
  const main = document.getElementById('main');
  if (main !== null)
    main.textContent = 'This copy could not be opened. Close the app and open it again.';
}

async function boot(): Promise<void> {
  const store = await openSqliteStore(tauriSqlPort());
  await startDesktop({
    window,
    bridge: tauriBridge(),
    store,
    config: configOf(document),
    now: () => new Date(),
    uuid: () => crypto.randomUUID(),
    every: (ms, run) => {
      window.setInterval(run, ms);
    },
  });
}

boot().catch(failed);
