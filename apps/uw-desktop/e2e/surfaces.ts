import { until } from './stack.ts';
import type { Driver, Rect } from './webdriver.ts';

export type Surface = 'live' | 'local';

export type Surfaces = { readonly live: string; readonly local: string };

const BUNDLED_PAGE =
  "return location.protocol === 'tauri:' || location.hostname === 'tauri.localhost';";

async function bundled(driver: Driver, handle: string): Promise<boolean> {
  await driver.switchTo(handle);
  return driver.run<boolean>(BUNDLED_PAGE);
}

export async function findSurfaces(driver: Driver): Promise<Surfaces> {
  return until(async () => {
    const handles = await driver.handles();
    if (handles.length !== 2) return null;
    const local: string[] = [];
    for (const handle of handles) if (await bundled(driver, handle)) local.push(handle);
    const live = handles.find((handle) => !local.includes(handle));
    return local.length === 1 && live !== undefined && local[0] !== undefined
      ? { live, local: local[0] }
      : null;
  }, 'the live and local webviews');
}

export async function on(driver: Driver, surfaces: Surfaces, surface: Surface): Promise<Driver> {
  await driver.switchTo(surfaces[surface]);
  return driver;
}

export async function shown(driver: Driver, surfaces: Surfaces): Promise<Surface | null> {
  await on(driver, surfaces, 'live');
  const state = await driver.run<string>('return document.visibilityState;').catch(() => null);
  if (state === 'visible') return 'live';
  return state === 'hidden' ? 'local' : null;
}

export async function untilShown(
  driver: Driver,
  surfaces: Surfaces,
  surface: Surface,
  what: string,
  ms?: number,
): Promise<void> {
  await until(async () => ((await shown(driver, surfaces)) === surface ? true : null), what, ms);
  await on(driver, surfaces, surface);
}

export async function oneWindow(driver: Driver, surfaces: Surfaces): Promise<boolean> {
  const handles = await driver.handles();
  const rects: Rect[] = [];
  for (const handle of [surfaces.live, surfaces.local]) {
    await driver.switchTo(handle);
    rects.push(await driver.rect());
  }
  const [live, local] = rects;
  const same =
    live !== undefined &&
    local !== undefined &&
    (['x', 'y', 'width', 'height'] as const).every((side) => live[side] === local[side]);
  return handles.length === 2 && same;
}

export function pathOf(driver: Driver): Promise<string> {
  return driver.run<string>('return location.pathname;');
}
