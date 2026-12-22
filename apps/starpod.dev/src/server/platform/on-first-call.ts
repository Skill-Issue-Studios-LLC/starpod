/**
 * A real system whose SDK loads on its first call. A cold start then skips
 * the SDKs a request does not use: Vercel's alone takes half a second to
 * load, and the sign-in page and the app's redirect use none of them.
 */
export function onFirstCall<T extends object>(load: () => Promise<T>): T {
  let loading: Promise<T> | undefined;
  return new Proxy({} as T, {
    get: (target, method) =>
      // Not a thenable, and logging or printing it loads nothing: symbols,
      // toString and the like come from the empty target.
      typeof method !== 'string' || method === 'then' || method === 'toJSON' || method in target
        ? Reflect.get(target, method)
        : async (...args: unknown[]) => {
            loading ??= load().catch((error: unknown) => {
              loading = undefined;
              throw error;
            });
            const system = (await loading) as Record<string, (...args: unknown[]) => unknown>;
            return system[method](...args);
          }
  });
}
