import * as fc from 'fast-check';

// Await every fc.assert, even of a plain fc.property: it answers with a
// promise, and a test that doesn't wait for it passes whatever it finds.
//
// The same cases every time, so that a pull request never fails for a case
// it didn't add. To look for new ones:
//   PROPERTY_RUNS=5000 PROPERTY_SEED=$RANDOM pnpm --filter starpod-studio test tests/changing-hands.test.ts
const numRuns = Number(process.env.PROPERTY_RUNS ?? 200);
fc.configureGlobal({ seed: Number(process.env.PROPERTY_SEED ?? 1), numRuns });

/** For a test of one property: far more than it needs, even on a busy machine. */
export const TIMEOUT = Math.max(120_000, numRuns * 600);

export { fc };
