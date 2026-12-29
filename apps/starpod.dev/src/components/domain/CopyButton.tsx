/** @jsxImportSource preact */
import { useEffect, useState } from 'preact/hooks';

/** Copies `value`; says so for a moment. `label` names what is copied, for screen readers. */
export default function CopyButton({
  value,
  label
}: {
  value: string;
  label: string;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <>
      {/* Beside the button, not on it: a name that changed under a screen
          reader's cursor would say what the button does, not what it did. */}
      <span role="status" class="sr-only">
        {copied ? `Copied ${label}` : ''}
      </span>
      <button
        type="button"
        onClick={async () => {
          await navigator.clipboard.writeText(value);
          setCopied(true);
        }}
        aria-label={`Copy ${label}`}
        class="text-muted ring-hair-strong hover:text-ink hover:ring-aqua inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[13px] font-semibold ring-1 transition"
      >
        {copied ? (
          <svg
            viewBox="0 0 16 16"
            class="stroke-aqua size-3.5 fill-none stroke-2"
            aria-hidden="true"
          >
            <path
              d="m3.5 8.5 3 3 6-7"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        ) : (
          <svg
            viewBox="0 0 16 16"
            class="size-3.5 fill-none stroke-current stroke-[1.5]"
            aria-hidden="true"
          >
            <rect x="5" y="5" width="8.5" height="8.5" rx="2" />
            <path d="M10.5 3.5v-.5A1.5 1.5 0 0 0 9 1.5H3A1.5 1.5 0 0 0 1.5 3v6A1.5 1.5 0 0 0 3 10.5h.5" />
          </svg>
        )}
        <span aria-hidden="true">{copied ? 'Copied' : 'Copy'}</span>
      </button>
    </>
  );
}
