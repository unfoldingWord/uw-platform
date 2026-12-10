import axe from 'axe-core';
import { JSDOM } from 'jsdom';

const focusable = 'a[href], button, select, textarea, summary, input:not([type=hidden])';
const hex = /#[0-9a-f]{3,8}\b/i;

async function axeProblems(document: Document): Promise<string[]> {
  const results = await axe.run(document.documentElement, {
    runOnly: ['wcag2a', 'wcag2aa'],
    rules: { 'color-contrast': { enabled: false } },
  });
  return results.violations.map((violation) => `axe: ${violation.id}: ${violation.help}`);
}

function showsFocus(element: Element): boolean {
  const classes = element.getAttribute('class') ?? '';
  if (classes.includes('focus-visible:outline-2')) return true;
  const label = classes.split(/\s+/).includes('sr-only') ? element.closest('label') : null;
  return (label?.getAttribute('class') ?? '').includes('has-focus-visible:outline-2');
}

function focusProblems(document: Document): string[] {
  return [...document.querySelectorAll(focusable)]
    .filter((element) => element.closest('[data-page-body]') === null)
    .filter((element) => !showsFocus(element))
    .map((element) => `no visible focus: ${element.outerHTML.slice(0, 80)}`);
}

function attributeProblems(document: Document): string[] {
  const problems: string[] = [];
  for (const element of document.querySelectorAll('*')) {
    for (const attribute of element.getAttributeNames()) {
      if (attribute === 'style' || attribute.startsWith('on')) problems.push(`inline ${attribute}`);
    }
    if (hex.test(element.getAttribute('class') ?? '')) problems.push('a hex colour in a class');
  }
  return problems;
}

function headProblems(document: Document): string[] {
  const scheme = document.querySelector('meta[name="color-scheme"][content="light dark"]');
  const theme = [...document.head.querySelectorAll('script:not([src])')].some((script) =>
    (script.textContent ?? '').includes('uw-theme'),
  );
  return [...(scheme === null ? ['no color-scheme meta'] : []), ...(theme ? [] : ['no theme'])];
}

function copyProblems(document: Document): string[] {
  const body = document.body.cloneNode(true) as HTMLElement;
  for (const hidden of body.querySelectorAll('script, template, [data-page-body]')) {
    hidden.remove();
  }
  return (body.textContent ?? '').includes('!') ? ['an exclamation mark in the copy'] : [];
}

export async function offlineScreenProblems(html: string): Promise<readonly string[]> {
  const dom = new JSDOM(html);
  const { document } = dom.window;
  try {
    return [
      ...(await axeProblems(document)),
      ...focusProblems(document),
      ...attributeProblems(document),
      ...headProblems(document),
      ...copyProblems(document),
    ];
  } finally {
    dom.window.close();
  }
}

export function documentOf(html: string): Document {
  return new JSDOM(html).window.document;
}
