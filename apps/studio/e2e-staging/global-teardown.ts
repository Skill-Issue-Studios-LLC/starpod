import { cleanUp } from './cleanup';
import { staging } from './env';

/**
 * Sweeps the whole run's tag, for anything a spec's own cleanup missed. A
 * sweep that fails fails the run, so a green run means nothing was left.
 */
export default async function globalTeardown() {
  try {
    const cleaned = await cleanUp({ prefix: `stg-${staging.runId}-` });
    if (cleaned.length > 0) console.log(`Staging cleanup:\n  ${cleaned.join('\n  ')}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    console.error('Run `pnpm staging:clean` later to remove what is left.');
    throw error;
  }
}
