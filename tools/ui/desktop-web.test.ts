import { describe, expect, it } from 'vitest';
import { appCssPath } from '../../packages/ui/generated/app-css.ts';
import { fontFiles } from '../../packages/ui/generated/fonts.ts';
import { desktopFiles, indexHtml, MAIN_PATH } from './desktop-web.ts';

function attributeOf(html: string, tag: RegExp, name: string): string | null {
  const element = html.match(tag)?.[0] ?? '';
  const start = element.indexOf(`${name}="`);
  if (start === -1) return null;
  const from = start + name.length + 2;
  return element.slice(from, element.indexOf('"', from));
}

function unescaped(text: string): string {
  return text.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&amp;', '&');
}

describe('the desktop front end the shell bundles', () => {
  it('loads one module script and the app stylesheet, with no inline script for the CSP to refuse', () => {
    const html = indexHtml();
    expect(html.match(/<script[^>]*>[^<]*<\/script>/g)).toEqual([
      `<script type="module" src="${MAIN_PATH}"></script>`,
    ]);
    expect(attributeOf(html, /<link rel="stylesheet"[^>]*>/, 'href')).toBe(appCssPath);
    expect(html).toContain('<meta name="color-scheme" content="light dark">');
  });

  it('carries the offline settings the screens draw with', () => {
    const content = attributeOf(indexHtml(), /<meta name="uw-offline-config"[^>]*>/, 'content');
    expect(JSON.parse(unescaped(content ?? 'null'))).toMatchObject({
      appCssPath,
      islandsPath: '',
      offline: true,
    });
  });

  it('bundles the app with zod made jitless, the stylesheet, the fonts and the marks', async () => {
    const files = await desktopFiles();
    const main = String(files.get(MAIN_PATH) ?? '');
    expect(main).toContain('jitless');
    expect(files.get(appCssPath)).toContain('tailwindcss');
    for (const font of fontFiles) expect(files.has(font.path)).toBe(true);
    expect([...files.keys()].every((path) => path.startsWith('/'))).toBe(true);
  });
});
