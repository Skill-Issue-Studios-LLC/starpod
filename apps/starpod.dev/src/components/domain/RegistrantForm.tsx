/** @jsxImportSource preact */
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';

import { ApiError, dollars, type Contact, type DomainsApi } from './api';
import {
  COUNTRIES,
  countryName,
  guessCountry,
  sortedCountries,
  toE164
} from './countries';
import type { Choice } from './DomainSearch';

const field =
  'w-full rounded-xl bg-night px-4 py-3 text-ink ring-1 ring-hair-strong transition outline-none placeholder:text-faint focus:ring-2 focus:ring-aqua';

type Draft = Omit<Contact, 'phone'> & { phone: string };

function Field({
  id,
  label,
  wide,
  children
}: {
  id: string;
  label: string;
  wide?: boolean;
  children: ComponentChildren;
}) {
  return (
    <div class={`space-y-2 ${wide ? 'sm:col-span-2' : ''}`}>
      <label for={id} class="text-muted block text-[15px]">
        {label}
      </label>
      {children}
    </div>
  );
}

/** The registrant's details, then off to pay. */
export default function RegistrantForm({
  api,
  choice,
  email,
  onBack
}: {
  api: DomainsApi;
  choice: Choice;
  email: string;
  onBack: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => ({
    firstName: '',
    lastName: '',
    email,
    phone: '',
    address1: '',
    city: '',
    state: '',
    zip: '',
    country: guessCountry()
  }));
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set =
    (key: keyof Draft) => (event: { currentTarget: { value: string } }) =>
      setDraft((d) => ({ ...d, [key]: event.currentTarget.value }));

  const phone = toE164(draft.phone, draft.country);

  const submit = async (event: Event) => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    if (!form.reportValidity()) return;
    if (!phone) {
      setProblem(
        'Check the phone number: the registrar needs one it can call.'
      );
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const returnTo = location.pathname + location.search;
      const { url } = await api.checkout(
        choice.name,
        { ...draft, phone },
        returnTo
      );
      location.assign(url);
    } catch (error) {
      setProblem(
        error instanceof ApiError
          ? error.message
          : 'Could not start the payment. Try again.'
      );
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      class="space-y-6"
      aria-labelledby="registrant-title"
    >
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="space-y-1">
          <h3
            id="registrant-title"
            class="font-display text-2xl font-semibold tracking-tight"
          >
            Register{' '}
            <span class="block font-mono text-xl break-all sm:inline">
              {choice.name}
            </span>
          </h3>
          <p class="text-muted text-[15px]">
            {dollars(choice.price)} for the first year, then{' '}
            {dollars(choice.renewalPrice)} a year. Billed by Starpod at the
            registrar’s price, nothing added.
          </p>
        </div>
        <button
          type="button"
          onClick={onBack}
          class="text-muted ring-hair-strong hover:text-ink hover:ring-aqua rounded-full px-4 py-1.5 text-[13px] font-semibold ring-1 transition"
        >
          ← Other names
        </button>
      </div>

      <p class="bg-night text-soft ring-hair rounded-xl px-4 py-3 text-[15px] ring-1">
        Domains are registered to you, so these are your details. The registrar
        may email you to confirm them.
      </p>

      <div class="grid gap-4 sm:grid-cols-2">
        <Field id="reg-first" label="First name">
          <input
            id="reg-first"
            required
            autoComplete="given-name"
            value={draft.firstName}
            onInput={set('firstName')}
            class={field}
          />
        </Field>
        <Field id="reg-last" label="Last name">
          <input
            id="reg-last"
            required
            autoComplete="family-name"
            value={draft.lastName}
            onInput={set('lastName')}
            class={field}
          />
        </Field>
        <Field id="reg-email" label="Email">
          <input
            id="reg-email"
            type="email"
            required
            autoComplete="email"
            value={draft.email}
            onInput={set('email')}
            class={field}
          />
        </Field>
        <Field id="reg-phone" label="Phone">
          <div class="bg-night ring-hair-strong focus-within:ring-aqua flex rounded-xl ring-1 transition focus-within:ring-2">
            <span
              class="text-muted grid place-items-center pl-4 font-mono"
              aria-hidden="true"
            >
              +{COUNTRIES[draft.country]}
            </span>
            <input
              id="reg-phone"
              type="tel"
              required
              autoComplete="tel-national"
              inputMode="tel"
              placeholder="415 555 0123"
              value={draft.phone}
              onInput={set('phone')}
              aria-describedby="reg-phone-hint"
              aria-invalid={draft.phone && !phone ? true : undefined}
              class="text-ink placeholder:text-faint min-w-0 flex-1 rounded-xl bg-transparent px-3 py-3 font-mono outline-none focus-visible:outline-none"
            />
          </div>
          <p id="reg-phone-hint" class="text-faint text-[13px]">
            {phone
              ? `We will send ${phone}.`
              : `Country code from ${countryName(draft.country)}; type +… for another.`}
          </p>
        </Field>
        <Field id="reg-address" label="Street address" wide>
          <input
            id="reg-address"
            required
            autoComplete="address-line1"
            value={draft.address1}
            onInput={set('address1')}
            class={field}
          />
        </Field>
        <Field id="reg-city" label="City">
          <input
            id="reg-city"
            required
            autoComplete="address-level2"
            value={draft.city}
            onInput={set('city')}
            class={field}
          />
        </Field>
        <Field id="reg-state" label="State or region">
          <input
            id="reg-state"
            autoComplete="address-level1"
            value={draft.state}
            onInput={set('state')}
            class={field}
          />
        </Field>
        <Field id="reg-zip" label="Postal code">
          <input
            id="reg-zip"
            autoComplete="postal-code"
            value={draft.zip}
            onInput={set('zip')}
            class={field}
          />
        </Field>
        <Field id="reg-country" label="Country">
          <select
            id="reg-country"
            required
            autoComplete="country"
            value={draft.country}
            onChange={set('country')}
            class={field}
          >
            {sortedCountries().map((code) => (
              <option key={code} value={code}>
                {countryName(code)}
              </option>
            ))}
          </select>
        </Field>
      </div>

      {problem && (
        <p role="alert" class="text-iris text-[15px]">
          {problem}
        </p>
      )}

      <div class="flex flex-col gap-3 sm:flex-row sm:items-center">
        <button
          type="submit"
          disabled={busy}
          class="bg-aqua text-deep hover:bg-ink rounded-full px-6 py-3 font-semibold transition disabled:opacity-60"
        >
          {busy
            ? 'Opening checkout…'
            : `Pay ${dollars(choice.price)} and register`}
        </button>
        <p class="text-faint text-[13px]">
          We buy it only after you pay. If the price changes before we can, you
          get a full refund.
        </p>
      </div>
    </form>
  );
}
