import type { Host, Work } from './host.ts';
import { SETTINGS_PATH } from './screens/paths.ts';

export type RouterDeps = {
  readonly window: Host;
  readonly work: Work;
  readonly draw: (url: URL) => Promise<string>;
  readonly drawn: (url: URL) => Promise<void>;
};

export type Router = {
  readonly go: (href: string) => Promise<void>;
  readonly redraw: () => Promise<void>;
  readonly url: () => URL;
};

const aliases: ReadonlyMap<string, string> = new Map([
  ['/index.html', '/'],
  ['/cdn-cgi/access/logout', SETTINGS_PATH],
]);

function localUrl(window: Host, href: string): URL | null {
  const base = new URL(window.location.href);
  let url: URL;
  try {
    url = new URL(href, base);
  } catch {
    return null;
  }
  if (url.protocol !== base.protocol || url.host !== base.host) return null;
  const alias = aliases.get(url.pathname);
  return alias === undefined ? url : new URL(alias, base);
}

function remember(window: Host, url: URL, replace: boolean): void {
  const path = `${url.pathname}${url.search}`;
  try {
    if (replace) window.history.replaceState(null, '', path);
    else window.history.pushState(null, '', path);
  } catch {
    return;
  }
}

function swap(window: Host, html: string): void {
  const parsed = new window.DOMParser().parseFromString(html, 'text/html');
  for (const script of parsed.querySelectorAll('script')) script.remove();
  const { document } = window;
  document.title = parsed.title;
  document.body.replaceWith(document.importNode(parsed.body, true));
}

export function createRouter(deps: RouterDeps): Router {
  const { window } = deps;
  let current = localUrl(window, window.location.href) ?? new URL('/', window.location.href);
  let drawing = 0;
  const show = async (url: URL): Promise<boolean> => {
    const mine = ++drawing;
    const html = await deps.draw(url);
    if (mine !== drawing) return false;
    swap(window, html);
    current = url;
    await deps.drawn(url);
    return true;
  };
  const go = async (href: string): Promise<void> => {
    const url = localUrl(window, href);
    if (url === null) return;
    remember(window, url, false);
    if (await show(url)) window.document.getElementById('main')?.focus();
  };
  const redraw = async (): Promise<void> => {
    remember(window, current, true);
    await show(current);
  };
  window.addEventListener('popstate', () => {
    const url = localUrl(window, window.location.href);
    if (url !== null) void deps.work.track(show(url));
  });
  return { go, redraw, url: () => current };
}

function plainClick(event: MouseEvent): boolean {
  if (event.defaultPrevented || event.button !== 0) return false;
  return !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
}

function linkOf(event: MouseEvent): Element | null {
  const link = plainClick(event) ? (event.target as Element | null)?.closest?.('a[href]') : null;
  if (link === null || link === undefined || link.hasAttribute('download')) return null;
  return (link.getAttribute('target') ?? '') === '' ? link : null;
}

export function wireLinks(window: Host, router: Router, work: Work): void {
  window.document.addEventListener('click', (event) => {
    const link = linkOf(event);
    const href = link?.getAttribute('href') ?? '';
    if (link === null || href.startsWith('#')) return;
    if (localUrl(window, href) === null) return;
    event.preventDefault();
    void work.track(router.go(href));
  });
}
