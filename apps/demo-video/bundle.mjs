import { fileURLToPath } from 'node:url';
import { bundle } from '@remotion/bundler';

/** The compositions, with the recordings linked in, not copied: they are gigabytes. */
export const bundled = () =>
  bundle({ entryPoint: fileURLToPath(new URL('src/index.ts', import.meta.url)), symlinkPublicDir: true });
