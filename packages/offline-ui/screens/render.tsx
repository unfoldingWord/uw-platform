import { jsx } from 'hono/jsx';
import { Shell } from '@uw/ui/components/shell.tsx';
import { contextOf, type OfflineDeps } from './context.ts';
import { offlineFrame, statusRole } from './frame.ts';
import { homeScreen } from './home.tsx';
import { matchScreen } from './registry.ts';

export async function renderOffline(url: URL, deps: OfflineDeps): Promise<string> {
  const context = await contextOf(deps);
  const { screen, params } = matchScreen(url.pathname);
  const shown = context.erased ? await homeScreen(context) : await screen.show(context, params);
  const html = await jsx(Shell, {
    title: shown.title,
    frame: offlineFrame(context.meta, deps.config, await statusRole(context), deps.nav),
    current: shown.current,
    crumbs: shown.crumbs,
    stylesheet: deps.config.appCssPath,
    script: deps.config.islandsPath,
    children: shown.body,
  }).toString();
  return `<!DOCTYPE html>${html}`;
}
