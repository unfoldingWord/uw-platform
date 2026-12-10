type Registration = { readonly unregister: () => Promise<boolean> };

export type Workers = {
  readonly serviceWorker?: {
    readonly register: (url: string, options: { readonly scope: string }) => Promise<unknown>;
    readonly getRegistrations: () => Promise<readonly Registration[]>;
  };
};

export function inApp(scope: object): boolean {
  return 'isTauri' in scope && scope.isTauri === true;
}

async function unregisterAll(workers: NonNullable<Workers['serviceWorker']>): Promise<void> {
  const registrations = await workers.getRegistrations().catch(() => []);
  await Promise.all(registrations.map((one) => one.unregister().catch(() => false)));
}

export async function registerWorker(navigator: Workers, inTheApp: boolean): Promise<void> {
  const workers = navigator.serviceWorker;
  if (workers === undefined) return;
  if (inTheApp) return unregisterAll(workers);
  await workers.register('/sw.js', { scope: '/' }).catch(() => undefined);
}
