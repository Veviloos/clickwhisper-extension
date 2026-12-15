/** Shared by the tool files: the app's data store, filled in when the app starts. */
export const store = {
  /** Electron's userData folder. */
  dataDir: '',
  readData: (): Record<string, any> => ({}),
  writeData: (_patch: Record<string, unknown>): void => {},
  /** Screenshot runs: nothing is saved and nothing is connected. */
  shot: false,
};

const inits: (() => void)[] = [];
/** Runs f once the app is ready (e.g. to connect saved connectors). */
export const onInit = (f: () => void) => { inits.push(f); };

export function initTools(s: typeof store) {
  Object.assign(store, s);
  for (const f of inits) f();
}
