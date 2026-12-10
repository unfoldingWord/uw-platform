import type { Driver } from './webdriver.ts';
import { until } from './stack.ts';

export function statusLine(driver: Driver): Promise<string> {
  return driver.run<string>(
    "return document.querySelector('[data-sync-line]')?.textContent?.trim() ?? '';",
  );
}

export function mainText(driver: Driver): Promise<string> {
  return driver.run<string>("return document.querySelector('main')?.innerText ?? '';");
}

export function heading(driver: Driver): Promise<string> {
  return driver.run<string>("return document.querySelector('h1')?.textContent?.trim() ?? '';");
}

function present(driver: Driver, selector: string): Promise<boolean> {
  return driver.run<boolean>('return document.querySelector(arguments[0]) !== null;', selector);
}

async function arrived(driver: Driver, href: string): Promise<void> {
  await until(
    async () => ((await driver.run<string>('return location.pathname;')) === href ? true : null),
    `the screen ${href}`,
  );
}

export async function within(driver: Driver, href: string): Promise<void> {
  await driver.run(
    "history.pushState(null, '', arguments[0]); dispatchEvent(new PopStateEvent('popstate'));",
    href,
  );
  await arrived(driver, href);
}

export async function go(driver: Driver, href: string): Promise<void> {
  const link = `a[href="${href}"]`;
  if (!(await present(driver, link))) return within(driver, href);
  await driver.click(link);
  await arrived(driver, href);
}

export async function fill(driver: Driver, selector: string, value: string): Promise<void> {
  await until(async () => ((await present(driver, selector)) ? true : null), selector);
  await driver.run(
    `const field = document.querySelector(arguments[0]);
     field.value = arguments[1];
     field.dispatchEvent(new Event('input', { bubbles: true }));`,
    selector,
    value,
  );
}

export async function shownText(
  driver: Driver,
  href: string,
  wanted: (text: string) => boolean,
  move = go,
) {
  return until(async () => {
    await move(driver, href);
    const text = await mainText(driver);
    return wanted(text) ? text : null;
  }, `the screen ${href} to show what is expected`);
}

export function between(text: string, from: string, to: string): string {
  const start = text.indexOf(from);
  if (start === -1) return '';
  const end = text.indexOf(to, start);
  return text.slice(start, end === -1 ? undefined : end);
}

function dumpOne(driver: Driver): Promise<string> {
  return driver
    .run<string>(
      `return [location.href, document.visibilityState,
        'busy forms: ' + document.querySelectorAll('[aria-busy]').length,
        document.querySelector('[data-sync-line]')?.textContent ?? '',
        ...[...document.querySelectorAll('[data-outcome]')].map((node) => node.textContent),
        document.querySelector('main')?.innerText ?? ''].join('\\n');`,
    )
    .catch((error: unknown) => String(error));
}

export async function screenDump(driver: Driver): Promise<string> {
  const handles = await driver.handles().catch(() => []);
  const dumps: string[] = [];
  for (const handle of handles) {
    await driver.switchTo(handle).catch(() => undefined);
    dumps.push(`--- ${handle}\n${await dumpOne(driver)}`);
  }
  return dumps.join('\n');
}
