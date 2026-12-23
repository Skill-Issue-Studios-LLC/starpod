export function dasherize(string: string) {
  return (
    string
      .replace(
        /[\u2000-\u206F\u2E00-\u2E7F\\'!"#$%&()*+,.\/:;<=>?@\[\]^_`{|}~]/g,
        ''
      )
      .replace(/[\s_]+/g, '-')
      .toLowerCase()
      // Astro writes a route's file under its NFC name, so a slug is one too.
      .normalize()
  );
}
