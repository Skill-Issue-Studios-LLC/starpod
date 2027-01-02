const loaders = new WeakMap<object, () => Promise<unknown>>();

/**
 * A real system whose SDK loads on its first call. A cold start then skips
 * the SDKs a request does not use: Vercel's alone takes half a second to
 * load, and the sign-in page and the app's redirect use none of them.
 */
export function onFirstCall<T extends object>(load: () => Promise<T>): T {
  let loading: Promise<T> | undefined;
  const ready = () =>
    (loading ??= load().catch((error: unknown) => {
      loading = undefined;
      throw error;
    }));
  const system = new Proxy({} as T, {
    get: (target, method) =>
      // Not a thenable, and logging or printing it loads nothing: symbols,
      // toString and the like come from the empty target.
      typeof method !== 'string' || method === 'then' || method === 'toJSON' || method in target
        ? Reflect.get(target, method)
        : async (...args: unknown[]) => {
            const loaded = (await ready()) as Record<string, (...args: unknown[]) => unknown>;
            return loaded[method](...args);
          }
  });
  loaders.set(system, ready);
  return system;
}

/**
 * Resolves once `system` is loaded, and rejects if its SDK fails to load, so
 * a caller can tell that apart from what a call itself rejects. A system
 * onFirstCall didn't make is ready at once.
 */
export async function loaded(system: object): Promise<void> {
  await loaders.get(system)?.();
}
