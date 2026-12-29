/**
 * Shares one load among every caller in the process, concurrent ones
 * included. A failed load is forgotten so the next call tries again.
 */
export function once<Args extends Array<unknown>, T>(
  load: (...args: Args) => Promise<T>
): (...args: Args) => Promise<T> {
  let pending: Promise<T> | undefined;
  return (...args) => {
    if (!pending) {
      pending = load(...args);
      pending.catch(() => (pending = undefined));
    }
    return pending;
  };
}
