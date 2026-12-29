/**
 * The addresses off this site that `src` can mean, none for one of its own
 * files. Read alone and read against the site can differ, so both count.
 */
export function remoteAddresses(src: string, origin: string): Array<string> {
  const read = [
    URL.canParse(src) ? new URL(src) : undefined,
    URL.canParse(src, origin) ? new URL(src, origin) : undefined
  ];
  return [
    ...new Set(
      read.flatMap((url) => (url && url.origin !== origin ? [url.href] : []))
    )
  ];
}
