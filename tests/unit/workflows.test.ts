// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const DIR = join(import.meta.dirname, '../../.github/workflows');

// Several of these jobs hold deploy tokens, so what they run changes only
// when a commit here changes it.
describe.each(readdirSync(DIR).filter((file) => /\.ya?ml$/.test(file)))(
  '%s',
  (file) => {
    const lines = readFileSync(join(DIR, file), 'utf-8').split(/\r?\n/);

    it('names every action by its full commit', () => {
      const actions = lines.flatMap(
        (line) => /^\s*(?:-\s+)?uses:\s*(\S+)/.exec(line)?.[1] ?? []
      );
      expect(
        actions.filter(
          (action) => !action.startsWith('./') && !/@[0-9a-f]{40}$/.test(action)
        )
      ).toEqual([]);
    });

    it('names the exact version of each command-line tool it downloads', () => {
      const tools = lines.flatMap((line) => {
        const command =
          /\b(?:npx|pnpm dlx|npm (?:install|i) (?:-g|--global))((?:\s+-\S+)*)\s+([^\s"')]+)/.exec(
            line.replace(/^\s*#.*/, '')
          );
        return command?.[2] ?? [];
      });
      expect(tools.filter((tool) => !/.@\d+\.\d+\.\d+$/.test(tool))).toEqual(
        []
      );
    });
  }
);
