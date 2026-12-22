import { inspect } from 'node:util';

import { expect, test, vi } from 'vitest';

import { onFirstCall } from '../src/server/platform/on-first-call';

type Greeter = { greet(name: string): Promise<string> };

function realGreeter() {
  const greeter = {
    prefix: 'Hi',
    async greet(this: { prefix: string }, name: string) {
      return `${this.prefix}, ${name}`;
    }
  };
  return greeter;
}

test('awaiting the system resolves without loading it', async () => {
  const load = vi.fn(async () => realGreeter() as Greeter);
  const system = onFirstCall(load);
  expect(await system).toBe(system);
  expect(load).not.toHaveBeenCalled();
});

test('printing or logging the system does not load it', () => {
  const load = vi.fn(async () => realGreeter() as Greeter);
  const system = onFirstCall(load);
  expect(`${String(system)}`).toBe('[object Object]');
  expect(inspect(system)).toBe('{}');
  expect(JSON.stringify(system)).toBe('{}');
  expect(load).not.toHaveBeenCalled();
});

test('concurrent first calls load once and forward arguments and this', async () => {
  const load = vi.fn(async () => realGreeter() as Greeter);
  const system = onFirstCall(load);
  expect(await Promise.all([system.greet('Ada'), system.greet('Grace')])).toEqual(['Hi, Ada', 'Hi, Grace']);
  expect(load).toHaveBeenCalledOnce();
});

test('a failed load rejects the call and the next call tries again', async () => {
  const load = vi
    .fn<() => Promise<Greeter>>()
    .mockRejectedValueOnce(new Error('no SDK'))
    .mockResolvedValue(realGreeter() as Greeter);
  const system = onFirstCall(load);
  await expect(system.greet('Ada')).rejects.toThrow('no SDK');
  expect(await system.greet('Ada')).toBe('Hi, Ada');
  expect(load).toHaveBeenCalledTimes(2);
});
