import { MoonIcon } from '../icons';
import { chapters } from './chapters';
import { hangFromButton } from './hang';
import { SLEEP_MINUTES, setSleep, sleepAt, sleepClock, sleepShort, type SleepAt } from './sleep';

/**
 * The sleep timer's button and its menu. While the timer runs the button
 * shows the time left. `id` names the menu: the dock's tools and its More
 * popover each hold one.
 */
export default function SleepButton({ id }: { id: string }) {
  const at = sleepAt.value;
  const choices: Array<[SleepAt, string]> = [
    ...SLEEP_MINUTES.map((minutes): [SleepAt, string] => [minutes, `${minutes} minutes`]),
    ...(chapters.value.length ? [['chapter', 'End of chapter'] as [SleepAt, string]] : []),
    ['episode', 'End of episode']
  ];
  const choose = (event: MouseEvent, choice: SleepAt | null) => {
    setSleep(choice);
    (event.currentTarget as HTMLElement).closest<HTMLElement>('[popover]')?.hidePopover?.();
  };

  return (
    <>
      <button
        aria-label={at === null ? 'Sleep timer' : `Sleep timer, ${sleepShort.value} left`}
        class="icon-button island-sleep"
        popovertarget={id}
        title="Sleep timer"
        type="button"
      >
        {at === null ? (
          <MoonIcon size={20} />
        ) : (
          <span class="bg-linear-to-b from-(--icon-a) to-(--icon-b) bg-clip-text text-sm font-demibold text-transparent tabular-nums">
            {sleepShort}
          </span>
        )}
      </button>
      <div
        aria-label="Sleep timer"
        class="fixed m-0 overflow-visible border-0 bg-transparent p-0"
        id={id}
        onBeforeToggle={hangFromButton}
        popover="auto"
        role="group"
      >
        <div class="max-h-(--room) w-60 overflow-y-auto rounded-card border border-line bg-surface p-3 text-ink shadow-float">
          <p class="m-0 flex justify-between px-3 pt-1 pb-1.5 text-sm font-semibold text-muted">
            Sleep timer
            {at !== null && <span class="text-accent-ink tabular-nums">{sleepClock}</span>}
          </p>
          {choices.map(([choice, label]) => (
            <button
              aria-pressed={at === choice}
              class="group flex min-h-11 w-full cursor-pointer items-center justify-between rounded-row border-0 bg-transparent px-3 text-start text-md font-semibold text-text transition-colors hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent aria-pressed:text-ink"
              key={choice}
              onClick={(event) => choose(event, choice)}
              type="button"
            >
              {label}
              <i
                aria-hidden="true"
                class="size-5 rounded-full border-[1.5px] border-line-strong transition-colors group-aria-pressed:border-6 group-aria-pressed:border-ink"
              />
            </button>
          ))}
          {at !== null && (
            <button class="text-button mx-3 mt-2 mb-1" onClick={(event) => choose(event, null)} type="button">
              Turn off
            </button>
          )}
        </div>
      </div>
    </>
  );
}
