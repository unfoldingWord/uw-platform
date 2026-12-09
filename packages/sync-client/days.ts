const DAY_MS = 86_400_000;

export function daysSince(instant: string, now: Date): number {
  return (now.getTime() - Date.parse(instant)) / DAY_MS;
}
