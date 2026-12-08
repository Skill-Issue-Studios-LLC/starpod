/** @jsxImportSource preact */
import type { RecordCheck } from '../../lib/dns-check';
import CopyButton from './CopyButton';

function Found({ found }: { found: boolean }) {
  return found ? (
    <span class="text-aqua inline-flex items-center gap-1.5 text-[13px] font-semibold">
      <svg
        viewBox="0 0 16 16"
        class="size-3.5 fill-none stroke-current stroke-2"
        aria-hidden="true"
      >
        <path
          d="m3.5 8.5 3 3 6-7"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
      Found
    </span>
  ) : (
    <span class="text-faint text-[13px]">Not yet</span>
  );
}

const nameHint = (record: RecordCheck) =>
  record.name === '@' ? `${record.host} itself` : record.host;

/**
 * The records to add, each with copy buttons. A table where there is room,
 * one card per record on a phone.
 */
export default function RecordsTable({ records }: { records: RecordCheck[] }) {
  return (
    <div>
      <table class="hidden w-full text-left text-[15px] sm:table">
        <thead>
          <tr class="text-faint text-[13px] tracking-wide uppercase">
            <th scope="col" class="py-2 pr-4 font-medium">
              Type
            </th>
            <th scope="col" class="py-2 pr-4 font-medium">
              Name
            </th>
            <th scope="col" class="py-2 pr-4 font-medium">
              Value
            </th>
            <th scope="col" class="py-2 font-medium">
              <span class="sr-only">Status</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {records.map((record) => (
            <tr
              key={`${record.type}-${record.name}`}
              class="border-hair border-t align-middle"
            >
              <td class="text-soft py-3 pr-4 font-mono">{record.type}</td>
              <td class="py-3 pr-4">
                <div class="flex items-center gap-2">
                  <code class="text-ink font-mono">{record.name}</code>
                  <CopyButton
                    value={record.name}
                    label={`${record.type} name`}
                  />
                </div>
                <p class="text-faint mt-1 text-[13px]">{nameHint(record)}</p>
              </td>
              <td class="py-3 pr-4">
                <div class="flex items-center gap-2">
                  <code class="text-ink font-mono break-all">
                    {record.value}
                  </code>
                  <CopyButton
                    value={record.value}
                    label={`${record.type} value`}
                  />
                </div>
              </td>
              <td class="py-3 text-right whitespace-nowrap">
                <Found found={record.found} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <ul class="space-y-3 sm:hidden">
        {records.map((record) => (
          <li
            key={`${record.type}-${record.name}`}
            class="bg-night ring-hair space-y-3 rounded-xl p-4 ring-1"
          >
            <div class="flex items-center justify-between">
              <span class="text-soft font-mono text-[13px]">
                {record.type} record
              </span>
              <Found found={record.found} />
            </div>
            <dl class="space-y-3">
              {(
                [
                  ['Name', record.name, `${record.type} name`],
                  ['Value', record.value, `${record.type} value`]
                ] as const
              ).map(([term, value, label]) => (
                <div key={term}>
                  <dt class="text-faint flex items-center justify-between gap-3 text-[13px]">
                    {term}
                    <CopyButton value={value} label={label} />
                  </dt>
                  <dd class="mt-1">
                    <code class="text-ink font-mono break-all">{value}</code>
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}
