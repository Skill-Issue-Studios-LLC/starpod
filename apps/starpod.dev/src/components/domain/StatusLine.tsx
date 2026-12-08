/** @jsxImportSource preact */
import type { Status } from '../../lib/dns-check';

function Mark({ tone }: { tone: Status['tone'] }) {
  switch (tone) {
    case 'waiting':
      return (
        <span class="relative mt-1.5 flex size-3 shrink-0" aria-hidden="true">
          <span class="bg-aqua/50 absolute inset-0 rounded-full motion-safe:animate-ping" />
          <span class="bg-aqua relative size-3 rounded-full" />
        </span>
      );
    case 'done':
      return (
        <svg
          viewBox="0 0 20 20"
          class="mt-0.5 size-5 shrink-0"
          aria-hidden="true"
        >
          <circle cx="10" cy="10" r="10" class="fill-aqua" />
          <path
            d="m6 10.5 2.5 2.5L14 7.5"
            class="stroke-deep fill-none stroke-2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      );
    case 'action':
      return (
        <svg
          viewBox="0 0 20 20"
          class="mt-0.5 size-5 shrink-0"
          aria-hidden="true"
        >
          <circle cx="10" cy="10" r="10" class="fill-iris" />
          <path
            d="M10 5.5v5.5M10 14v.5"
            class="stroke-deep fill-none stroke-2"
            stroke-linecap="round"
          />
        </svg>
      );
    case 'failed':
      return (
        <svg
          viewBox="0 0 20 20"
          class="mt-0.5 size-5 shrink-0"
          aria-hidden="true"
        >
          <circle cx="10" cy="10" r="10" class="fill-iris" />
          <path
            d="m7 7 6 6m0-6-6 6"
            class="stroke-deep fill-none stroke-2"
            stroke-linecap="round"
          />
        </svg>
      );
  }
}

/** The one sentence that says how a domain is doing, and the one after it that says what to do. */
export default function StatusLine({ status }: { status: Status }) {
  return (
    <div class="flex gap-3">
      <Mark tone={status.tone} />
      <div class="min-w-0 space-y-1">
        <p class="text-ink font-semibold" data-testid="domain-status">
          {status.title}
        </p>
        <p class="text-muted text-[15px] leading-relaxed">{status.detail}</p>
      </div>
    </div>
  );
}
