import type { FullConfig } from '@playwright/test';

// Vite compiles on the first request, and reloads pages opened meanwhile.
export default async function warmUp({ projects }: FullConfig) {
  await (await fetch(projects[0].use.baseURL!)).text();
}
