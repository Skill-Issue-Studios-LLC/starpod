import { inspect } from 'node:util';

import { expect, test, vi } from 'vitest';

import { loaded, onFirstCall } from '../src/server/platform/on-first-call';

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

test('loaded resolves once the system loads, and the call after it loads nothing more', async () => {
  const load = vi.fn(async () => realGreeter() as Greeter);
  const system = onFirstCall(load);
  await loaded(system);
  expect(load).toHaveBeenCalledTimes(1);
  expect(await system.greet('Ada')).toBe('Hi, Ada');
  expect(load).toHaveBeenCalledTimes(1);
});

test('loaded rejects when the system fails to load, and a later call retries', async () => {
  const load = vi
    .fn<() => Promise<Greeter>>()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(realGreeter() as Greeter);
  const system = onFirstCall(load);
  await expect(loaded(system)).rejects.toThrow('offline');
  expect(await system.greet('Ada')).toBe('Hi, Ada');
});

test('loaded resolves at once for a system onFirstCall did not make', async () => {
  await expect(loaded(realGreeter())).resolves.toBeUndefined();
});
