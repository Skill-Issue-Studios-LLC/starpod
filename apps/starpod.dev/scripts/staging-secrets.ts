// `pnpm staging:secrets`: copies every filled-in value of .env.staging into
// the GitHub repository's `staging` environment, which the staging workflow
// (.github/workflows/starpod-dev-staging.yml) reads. Rerun it after changing
// a value. Values go to `gh` on stdin, never on the command line.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const ENV_FILE = '.env.staging';
const ENVIRONMENT = 'staging';
// Named, not left to gh's current repository: the one whose workflow may run
// with these values (the repository check in starpod-dev-staging.yml).
const REPO = 'Skill-Issue-Studios-LLC/starpod';

if (!existsSync(ENV_FILE)) {
  console.error(`${ENV_FILE} not found: copy .env.staging.example and fill it in.`);
  process.exit(1);
}

const values = Object.entries(parseEnv(readFileSync(ENV_FILE, 'utf8'))).filter(([, value]) => value !== '');
// The port is only for running the suite beside another dev server.
const secrets = values.filter(([name]) => name !== 'STAGING_PORT');

// Nothing is written unless that repository has the environment.
const found = spawnSync('gh', ['api', `repos/${REPO}/environments/${ENVIRONMENT}`, '--jq', '.name'], {
  encoding: 'utf8'
});
if (found.status !== 0 || found.stdout.trim() !== ENVIRONMENT) {
  console.error(`${REPO} has no ${ENVIRONMENT} environment you can reach: ${found.stderr.trim()}`);
  process.exit(1);
}

for (const [name, value] of secrets) {
  const result = spawnSync('gh', ['secret', 'set', name, '--repo', REPO, '--env', ENVIRONMENT], {
    input: value,
    encoding: 'utf8'
  });
  if (result.status !== 0) {
    console.error(`${name}: ${result.stderr.trim()}`);
    process.exit(1);
  }
  console.log(`  set ${name}`);
}
console.log(`${secrets.length} secrets in ${REPO}'s ${ENVIRONMENT} environment.`);
