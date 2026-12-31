// The settings page's controls, in the landing page's language: dark
// panels, hairline rings, aqua only on what you can act on.
import type { ButtonHTMLAttributes, ComponentChildren, JSX, Ref } from 'preact';
import { useId } from 'preact/hooks';

export const inputClass =
  'w-full rounded-xl bg-panel px-3.5 py-2.5 text-[15px] text-ink ring-1 ring-hair-strong outline-none transition placeholder:text-faint focus:ring-2 focus:ring-aqua aria-[invalid=true]:ring-iris';

export const primaryButton =
  'inline-flex items-center justify-center gap-2 rounded-full bg-aqua px-5 py-2.5 text-[15px] font-semibold text-deep transition hover:bg-ink off:cursor-not-allowed off:opacity-45 off:hover:bg-aqua';

export const quietButton =
  'inline-flex items-center justify-center gap-2 rounded-full px-4 py-2 text-[15px] font-semibold text-soft ring-1 ring-hair-strong transition hover:text-ink hover:ring-aqua off:cursor-not-allowed off:opacity-45 off:hover:ring-hair-strong';

export const textButton =
  'inline-flex items-center gap-1.5 rounded-md text-[14px] text-aqua underline-offset-4 transition hover:underline';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { off?: boolean; buttonRef?: Ref<HTMLButtonElement> };

/**
 * A button that can be out of use for a moment, while what it asked for is on
 * its way: not `disabled`, which would drop the focus it has to the page.
 */
export function Button({ off = false, buttonRef, onClick, ...rest }: ButtonProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
      {...rest}
      aria-disabled={off}
      onClick={(event) => {
        // Pressing it, or Enter in its form, does nothing.
        if (off) event.preventDefault();
        else onClick?.(event);
      }}
    />
  );
}

/** Whether focus is on `pressed`, or was on something now gone: an owner who has gone on to another field is left there. */
export const focusIsFree = (pressed?: Element | null) =>
  document.activeElement === document.body || document.activeElement === pressed;

export function Section(props: {
  id: string;
  title: string;
  lede: string;
  children: ComponentChildren;
}) {
  return (
    <section id={props.id} aria-labelledby={`${props.id}-title`} class="scroll-mt-32 border-t border-hair py-10 first:border-t-0">
      {/* A tab stop of its own: coming back from a person's or sponsor's page
          lands focus here, where what was pressed used to be. */}
      <h2 id={`${props.id}-title`} tabIndex={-1} class="display text-2xl outline-none">
        {props.title}
      </h2>
      <p class="mt-1.5 max-w-prose text-[15px] text-muted">{props.lede}</p>
      <div class="mt-7 space-y-7">{props.children}</div>
    </section>
  );
}

type FieldProps = {
  label: string;
  hint?: ComponentChildren;
  error?: string | null;
  aside?: ComponentChildren;
  children: (control: { id: string; describedBy: string | undefined; invalid: boolean }) => ComponentChildren;
};

/** A label, its control, and the hint or problem beneath, wired for screen readers. */
export function Field({ label, hint, error, aside, children }: FieldProps) {
  const id = useId();
  const note = error || hint ? `${id}-note` : undefined;
  return (
    <div class="space-y-2">
      <div class="flex min-h-6 items-baseline justify-between gap-3">
        <label for={id} class="text-[15px] font-medium text-soft">
          {label}
        </label>
        {aside}
      </div>
      {children({ id, describedBy: note, invalid: Boolean(error) })}
      {error ? (
        <p id={note} class="text-[14px] text-iris">
          {error}
        </p>
      ) : (
        hint && (
          <p id={note} class="text-[14px] text-muted">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

export function Toggle(props: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div class="flex items-start justify-between gap-6">
      <div>
        <label for={id} class="text-[15px] font-medium text-soft">
          {props.label}
        </label>
        <p id={`${id}-d`} class="mt-0.5 max-w-prose text-[14px] text-muted">
          {props.description}
        </p>
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={props.checked}
        aria-describedby={`${id}-d`}
        onClick={() => props.onChange(!props.checked)}
        class="group relative mt-0.5 h-7 w-12 shrink-0 rounded-full bg-raised ring-1 ring-hair-strong transition aria-checked:bg-aqua aria-checked:ring-aqua"
      >
        <span class="absolute top-1 left-1 size-5 rounded-full bg-soft shadow transition-transform duration-200 group-aria-checked:translate-x-5 group-aria-checked:bg-deep motion-reduce:transition-none" />
      </button>
    </div>
  );
}

/** A small label for where a value came from. */
export function Pill(props: { children: ComponentChildren }) {
  return (
    <span class="inline-flex items-center gap-1 rounded-full bg-raised px-2.5 py-0.5 text-[13px] text-muted ring-1 ring-hair">
      {props.children}
    </span>
  );
}

/** "From your feed" while a value is the feed's, else a way back to it. */
export function FeedOrigin(props: { fromFeed: boolean; onReset: () => void }) {
  return props.fromFeed ? (
    <Pill>
      <FeedIcon /> From your feed
    </Pill>
  ) : (
    <button type="button" class={textButton} onClick={props.onReset}>
      Reset to your feed’s
    </button>
  );
}

export const FeedIcon = (props: JSX.SVGAttributes<SVGSVGElement>) => (
  <svg viewBox="0 0 16 16" class="size-3.5" fill="currentColor" aria-hidden="true" {...props}>
    <circle cx="3.5" cy="12.5" r="1.5" />
    <path d="M2 7.5a6.5 6.5 0 0 1 6.5 6.5H7A5 5 0 0 0 2 9V7.5Zm0-4.5A11 11 0 0 1 13 14h-1.5A9.5 9.5 0 0 0 2 4.5V3Z" />
  </svg>
);

export const CheckIcon = () => (
  <svg viewBox="0 0 16 16" class="size-4" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
    <path d="m3.5 8.5 3 3 6-7" stroke-linecap="round" stroke-linejoin="round" />
  </svg>
);

export const Spinner = () => (
  <svg viewBox="0 0 16 16" class="size-4 animate-spin motion-reduce:animate-none" fill="none" aria-hidden="true">
    <circle cx="8" cy="8" r="6.5" stroke="currentColor" stroke-opacity="0.25" stroke-width="2" />
    <path d="M14.5 8A6.5 6.5 0 0 0 8 1.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
  </svg>
);
