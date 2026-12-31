// Checks model/Builds.tla with TLC, and that it still describes the code.
//   node .claude/skills/verify-studio-builds/check.mjs            everything (about a minute)
//   node .claude/skills/verify-studio-builds/check.mjs --drift    only what changed in the covered code
//   node .claude/skills/verify-studio-builds/check.mjs --confirm  records that the model describes the code as it is
//   node .claude/skills/verify-studio-builds/check.mjs order      the checks named
// Exit: 0 all as expected, 1 a check is not as expected, 2 it could not run,
// 3 the checks are fine but the covered code changed since the model was confirmed.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = execFileSync('git', ['-C', HERE, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const TLC = {
  url: 'https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar',
  sha256: '936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88'
};
const JRE_IMAGE = 'eclipse-temurin:21-jre@sha256:29a28010cbba870b62ada5c495c258393aef8476c9ba886059de4901024bbd6b';

const AT_REST = ['NeverStuckWrong', 'NewestPublishKept', 'RebuildsEnd'];
const SCENARIOS = {
  publishes: { Publishes: 2, PlanChanges: 1, Updates: 1, Faults: 1, rules: AT_REST },
  plan: { Publishes: 1, PlanChanges: 2, Episodes: 1, Faults: 1, rules: AT_REST },
  order: { Publishes: 2, Updates: 1, Faults: 2, SendsLandInLease: true, rules: ['NoPublishOvertaken', 'NewestPublishKept'] },
  once: { Publishes: 1, Updates: 1, rules: ['OneBuildEach'] },
  settles: { Publishes: 1, PlanChanges: 1, Episodes: 1, Faults: 1, eventually: 'SettlesRight' }
};
/** `fails`: the rule that must break. */
const CHECKS = {
  publishes: { in: 'publishes' },
  plan: { in: 'plan' },
  order: { in: 'order' },
  once: { in: 'once' },
  settles: { in: 'settles' },
  // One deliberate break of the code each: a rule that can't fail proves nothing.
  'break:resend-published': { in: 'once', fails: 'OneBuildEach' },
  // The upload's timeout is shorter than the lease; this is what that keeps from happening.
  'break:send-outlives-lease': {
    with: { Publishes: 2, Updates: 1, Faults: 1, rules: ['NoPublishOvertaken'] },
    fails: 'NoPublishOvertaken'
  },
  'break:publish-any': { in: 'publishes', fails: 'NewestPublishKept' },
  'break:settle-before-publish': { in: 'publishes', fails: 'NewestPublishKept' },
  'break:delete-on-throw': { in: 'publishes', fails: 'NewestPublishKept' },
  'break:trust-own-records': { in: 'publishes', fails: 'NeverStuckWrong' },
  'break:lease-never-lapses': { in: 'settles', fails: 'SettlesRight' },
  'break:no-ahead-check': { in: 'order', fails: 'NoPublishOvertaken' },
  'break:publication-before-builds': { in: 'order', fails: 'NoPublishOvertaken' },
  'break:no-renewal': { in: 'order', fails: 'NoPublishOvertaken' }
};

function config(name, check) {
  const s = check.with ?? SCENARIOS[check.in];
  const bool = (on) => (on ? 'TRUE' : 'FALSE');
  return [
    `SPECIFICATION ${s.eventually ? 'FairSpec' : 'Spec'}`,
    'CONSTANTS',
    ...['Publishes', 'PlanChanges', 'Episodes', 'Updates', 'Faults'].map((key) => `  ${key} = ${s[key] ?? 0}`),
    `  SendsLandInLease = ${bool(s.SendsLandInLease)}`,
    `  Broken = "${check.in && name.startsWith('break:') ? name.slice('break:'.length) : ''}"`,
    ...(s.rules ? [`INVARIANTS ${s.rules.join(' ')}`] : []),
    ...(s.eventually ? [`PROPERTY ${s.eventually}`] : []),
    'CHECK_DEADLOCK FALSE',
    ''
  ].join('\n');
}

class CannotRun extends Error {}

async function tlcJar() {
  const dir = join(homedir(), '.cache', 'starpod-tla');
  const jar = join(dir, `tla2tools-${TLC.sha256.slice(0, 12)}.jar`);
  const right = (bytes) => createHash('sha256').update(bytes).digest('hex') === TLC.sha256;
  if (existsSync(jar) && right(readFileSync(jar))) return jar;
  const response = await fetch(TLC.url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new CannotRun(`${TLC.url} answered ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!right(bytes)) throw new CannotRun('tla2tools.jar is not the pinned one');
  mkdirSync(dir, { recursive: true });
  writeFileSync(jar, bytes);
  return jar;
}

/** Runs Java 11 or later here, else in Docker. */
function javaRunner(jar) {
  const local = process.env.JAVA ?? 'java';
  const version = spawnSync(local, ['-version'], { encoding: 'utf8' });
  if (version.status === 0 && Number(/version "(\d+)/.exec(version.stderr)?.[1]) >= 11) {
    // TLC unpacks its own modules into the temp folder and deletes them, so checks that run at once can't share one.
    return (dir, args) => ({ command: local, args: [`-Djava.io.tmpdir=${dir}`, '-Xmx1500m', '-XX:+UseParallelGC', '-cp', jar, 'tlc2.TLC', ...args], cwd: dir });
  }
  if (spawnSync('docker', ['info'], { stdio: 'ignore' }).status === 0) {
    return (dir, args) => ({
      command: 'docker',
      args: ['run', '--rm', '--network', 'none', '-v', `${dir}:/model`, '-v', `${jar}:/tlc.jar:ro`, '-w', '/model', JRE_IMAGE,
        'java', '-Xmx1500m', '-XX:+UseParallelGC', '-cp', '/tlc.jar', 'tlc2.TLC', '-metadir', '/tmp/tlc', ...args],
      cwd: dir
    });
  }
  throw new CannotRun('TLC needs Java 11 or later (brew install openjdk, then JAVA=/path/to/java) or a running Docker');
}

const run = ({ command, args, cwd }) =>
  new Promise((done) => {
    let output = '';
    const child = spawn(command, args, { cwd });
    child.stdout.on('data', (data) => (output += data));
    child.stderr.on('data', (data) => (output += data));
    child.on('error', (error) => done(String(error)));
    child.on('close', () => done(output));
  });

async function check(name, java, out) {
  const dir = join(out, name.replace(':', '-'));
  mkdirSync(dir);
  copyFileSync(join(HERE, 'model', 'Builds.tla'), join(dir, 'Builds.tla'));
  writeFileSync(join(dir, 'Builds.cfg'), config(name, CHECKS[name]));
  const output = await run(java(dir, ['-workers', '3', '-config', 'Builds.cfg', 'Builds.tla']));
  writeFileSync(join(dir, 'tlc.out'), output);
  const states = /([\d,]+) distinct states found, 0 states left/.exec(output)?.[1] ?? 'not all';
  const broke = /Invariant (\w+) is violated/.exec(output)?.[1] ?? (/Temporal properties were violated/.test(output) ? CHECKS[name].in && SCENARIOS[CHECKS[name].in].eventually : undefined);
  const passed = output.includes('No error has been found');
  if (!passed && !broke) return { name, ok: false, said: `TLC stopped: ${/^Error: .*$/m.exec(output)?.[0] ?? 'see its output'}`, dir };
  const { fails } = CHECKS[name];
  return {
    name,
    ok: fails === broke,
    said: passed ? `holds (${states} states)${fails ? `, but ${fails} should break` : ''}` : `${broke} breaks${fails === broke ? ', as it should' : ''}`,
    dir
  };
}

/** Three at a time: each has three workers and 1.5 GB. */
async function checkAll(names, java, out) {
  const queue = [...names];
  const results = [];
  await Promise.all(
    [1, 2, 3].map(async () => {
      for (let name = queue.shift(); name; name = queue.shift()) {
        const result = await check(name, java, out);
        console.log(`${result.ok ? 'ok  ' : 'FAIL'} ${name}: ${result.said}${result.ok ? '' : `\n     ${join(result.dir, 'tlc.out')}`}`);
        results.push(result);
      }
    })
  );
  return results.every((result) => result.ok);
}

// covered.json has a hash of each function the model describes, as it was when someone last
// confirmed that it does. Hashes, not a commit: a squash merge would leave that commit behind.
const RECORD = join(HERE, 'covered.json');
const record = JSON.parse(readFileSync(RECORD, 'utf8'));

/**
 * A function's or constant's text: its first line and all that is indented
 * under it, with the lines that close it. It goes by indentation, as brackets
 * may be in strings; so the next declaration ends it, not a count.
 */
function textOf(source, name) {
  const lines = source.split('\n');
  const start = lines.findIndex((line) => new RegExp(`^\\s*(export )?((async )?function ${name}\\b|const ${name}\\b|async ${name}\\()`).test(line));
  if (start < 0) return undefined;
  const indentOf = (line) => line.search(/\S/);
  const own = indentOf(lines[start]);
  const after = lines.slice(start + 1);
  const end = after.findIndex((line) => line.trim() && (indentOf(line) < own || (indentOf(line) === own && !/^\s*[)\]}]/.test(line))));
  return [lines[start], ...(end < 0 ? after : after.slice(0, end))].join('\n');
}

/** Without indentation and the comments that begin a line, so that only code counts. Code after one stays. */
function codeOf(text) {
  let inComment = false;
  return text
    .split('\n')
    .map((raw) => {
      const line = raw.trim();
      inComment ||= line.startsWith('/*');
      if (!inComment) return line.startsWith('//') ? '' : line;
      const end = line.indexOf('*/');
      if (end === -1) return '';
      inComment = false;
      return line.slice(end + 2).trim();
    })
    .filter(Boolean)
    .join('\n');
}
const hashOf = (text) => createHash('sha256').update(codeOf(text)).digest('hex').slice(0, 16);

/** Code that sends production builds, or writes the deployment table: in a new file it is outside the model. */
const CALLS = String.raw`hosting\.(deploy|takeOffline)\(|(saveDeployment|recordSubmitted|moveDeployment|deleteDeployment|publishIfNewer|rebuildPublished|takeOffline|syncWithPlan|redeployIfStale|[^.[:alnum:]_]deploy)\(|\(t\.deployment\)`;

/** The code as it is now, in the shape of covered.json. */
function codeNow() {
  const covered = Object.fromEntries(
    Object.entries(record.covered).map(([file, names]) => {
      const path = join(ROOT, file);
      const source = existsSync(path) ? readFileSync(path, 'utf8') : '';
      return [file, Object.fromEntries(Object.keys(names).map((name) => {
        const text = textOf(source, name);
        return [name, text === undefined ? null : hashOf(text)];
      }))];
    })
  );
  const { stdout, status, stderr } = spawnSync('git', ['-C', ROOT, 'grep', '-lE', '--untracked', CALLS, '--', 'apps/starpod.dev/src'], { encoding: 'utf8' });
  if (status !== 0) throw new CannotRun(`git grep failed: ${stderr}`);
  return { covered, callers: stdout.split('\n').filter(Boolean).sort() };
}

function drift() {
  const now = codeNow();
  const changed = Object.entries(record.covered).flatMap(([file, names]) =>
    Object.entries(names).flatMap(([name, hash]) => {
      const is = now.covered[file][name];
      return is === hash ? [] : [`${file}: ${name} ${is === null ? 'is gone' : 'changed'}`];
    })
  );
  for (const file of now.callers) if (!record.callers.includes(file)) changed.push(`${file}: new code that sends builds or writes their rows`);
  if (changed.length === 0) {
    console.log('ok   the model was confirmed against the covered code as it is');
    return false;
  }
  console.log(`CHANGED since the model was last confirmed, so it may not describe the code:\n${changed.map((line) => `     ${line}`).join('\n')}`);
  console.log('     Follow "When the covered code changed" in .claude/skills/verify-studio-builds/SKILL.md.');
  return true;
}

function confirm() {
  const now = codeNow();
  for (const [file, names] of Object.entries(now.covered)) {
    for (const [name, hash] of Object.entries(names)) if (hash === null) throw new CannotRun(`${file} has no ${name}: correct covered.json by hand first`);
  }
  writeFileSync(RECORD, `${JSON.stringify(now, null, 2)}\n`);
  Object.assign(record, now);
  console.log('Recorded: the model describes the covered code as it is now.');
}

try {
  const args = process.argv.slice(2);
  const unknown = args.filter((arg) => !['--drift', '--confirm'].includes(arg) && !CHECKS[arg]);
  if (unknown.length > 0) throw new CannotRun(`No check ${unknown.join(', ')}. There are: ${Object.keys(CHECKS).join(', ')}`);
  if (args.includes('--confirm')) confirm();
  const drifted = drift();
  let ok = true;
  if (!args.some((arg) => arg.startsWith('--'))) {
    const out = mkdtempSync(join(tmpdir(), 'verify-studio-builds-'));
    ok = await checkAll(args.length > 0 ? args : Object.keys(CHECKS), javaRunner(await tlcJar()), out);
  }
  process.exitCode = ok ? (drifted ? 3 : 0) : 1;
} catch (error) {
  console.error(error instanceof CannotRun ? error.message : error);
  process.exitCode = 2;
}
