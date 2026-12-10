const browsers: readonly (readonly [RegExp, string])[] = [
  [/\bEdg\//, 'Edge'],
  [/\bFirefox\//, 'Firefox'],
  [/\bChrome\//, 'Chrome'],
  [/\bSafari\//, 'Safari'],
];

const systems: readonly (readonly [RegExp, string])[] = [
  [/\bAndroid\b/, 'Android'],
  [/\b(?:iPhone|iPad)\b/, 'iOS'],
  [/\bMac OS X\b/, 'macOS'],
  [/\bWindows\b/, 'Windows'],
  [/\b(?:Linux|CrOS)\b/, 'Linux'],
];

function firstOf(agent: string, known: readonly (readonly [RegExp, string])[]): string | null {
  return known.find(([pattern]) => pattern.test(agent))?.[1] ?? null;
}

export function replicaLabel(agent: string): string {
  const browser = firstOf(agent, browsers);
  if (browser === null) return 'This browser';
  const system = firstOf(agent, systems);
  return system === null ? browser : `${browser} on ${system}`;
}

const MOST_LABEL = 80;
const DESKTOP = 'Desktop';

export function desktopLabel(hostname: string): string {
  const host = hostname.trim();
  if (host === '') return DESKTOP;
  return `${DESKTOP} on ${host}`.slice(0, MOST_LABEL);
}
