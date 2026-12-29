// Select at build time only. An unconfigured environment must never show demo records as live.
export function selectSource<T>(mode: string, providers: {
  mock: () => T; isolated: () => T; remote?: () => T
}): T {
  switch (mode) {
    case 'mock': return providers.mock();
    case 'isolated': return providers.isolated();
    case 'remote': if (providers.remote) return providers.remote();
  }
  throw new Error('Unavailable data source: ' + mode);
}

const namespace = selectSource(import.meta.env.VITE_DATA_SOURCE ?? 'mock', {
  mock: () => 'icon-ai',
  isolated: () => 'icon-ai.isolated',
});
export const storageKey = (part: 'device' | 'session' | 'nav' | 'db' | 'rev') => namespace + '.' + part;
