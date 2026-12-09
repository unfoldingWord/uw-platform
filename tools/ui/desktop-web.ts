import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type Plugin } from 'esbuild';
import { appCss, appCssPath } from '../../packages/ui/generated/app-css.ts';
import { fontFiles } from '../../packages/ui/generated/fonts.ts';
import {
  markBase64,
  markPath,
  wordmarkBase64,
  wordmarkPath,
} from '../../packages/ui/generated/mark.ts';

const entry = fileURLToPath(new URL('../../apps/uw-desktop/src/main.ts', import.meta.url));

export const MAIN_PATH = '/main.js';

const englishMessagesOnly: Plugin = {
  name: 'zod-english-messages-only',
  setup(builder) {
    builder.onLoad({ filter: /[\\/]zod[\\/]v4[\\/]locales[\\/]index\.js$/ }, (args) => ({
      contents: "export { default as en } from './en.js';",
      resolveDir: dirname(args.path),
      loader: 'js',
    }));
  },
};

async function mainJs(): Promise<string> {
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    minify: true,
    write: false,
    legalComments: 'none',
    target: 'es2022',
    format: 'esm',
    jsx: 'automatic',
    jsxImportSource: 'hono/jsx',
    logLevel: 'silent',
    plugins: [englishMessagesOnly],
  });
  return result.outputFiles[0]?.text ?? '';
}

function escaped(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

export function indexHtml(): string {
  const config = { appCssPath, islandsPath: '', wordmarkPath, markPath, offline: true };
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    `<meta name="uw-offline-config" content="${escaped(JSON.stringify(config))}">`,
    '<title>unfoldingWord</title>',
    `<link rel="stylesheet" href="${appCssPath}">`,
    `<script type="module" src="${MAIN_PATH}"></script>`,
    '</head>',
    '<body class="min-h-dvh bg-surface font-sans text-base text-text">',
    '<main id="main"><p>Opening your offline copy.</p></main>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

function bytes(base64: string): Uint8Array {
  return Uint8Array.from(Buffer.from(base64, 'base64'));
}

export async function desktopFiles(): Promise<ReadonlyMap<string, string | Uint8Array>> {
  return new Map<string, string | Uint8Array>([
    ['/index.html', indexHtml()],
    [MAIN_PATH, await mainJs()],
    [appCssPath, appCss],
    [markPath, bytes(markBase64)],
    [wordmarkPath, bytes(wordmarkBase64)],
    ...fontFiles.map((font) => [font.path, bytes(font.base64)] as const),
  ]);
}
