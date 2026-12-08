// Countries a registrant can pick, with their calling codes, so a phone
// number typed the local way becomes E.164.
export const COUNTRIES: Record<string, string> = {
  US: '1',
  CA: '1',
  GB: '44',
  IE: '353',
  AU: '61',
  NZ: '64',
  DE: '49',
  FR: '33',
  ES: '34',
  IT: '39',
  NL: '31',
  BE: '32',
  CH: '41',
  AT: '43',
  SE: '46',
  NO: '47',
  DK: '45',
  FI: '358',
  PL: '48',
  CZ: '420',
  PT: '351',
  GR: '30',
  IS: '354',
  EE: '372',
  LT: '370',
  LV: '371',
  HU: '36',
  RO: '40',
  IL: '972',
  AE: '971',
  ZA: '27',
  NG: '234',
  KE: '254',
  IN: '91',
  SG: '65',
  JP: '81',
  KR: '82',
  HK: '852',
  TW: '886',
  PH: '63',
  MY: '60',
  ID: '62',
  TH: '66',
  VN: '84',
  BR: '55',
  MX: '52',
  AR: '54',
  CL: '56',
  CO: '57',
  PE: '51'
};

const names =
  typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames(['en'], { type: 'region' })
    : null;

export const countryName = (code: string) => names?.of(code) ?? code;

export const sortedCountries = () =>
  Object.keys(COUNTRIES).sort((a, b) =>
    countryName(a).localeCompare(countryName(b))
  );

/** The visitor's country from their browser language, if we list it. */
export function guessCountry(): string {
  const region = (navigator.languages?.[0] ?? navigator.language ?? '')
    .split('-')[1]
    ?.toUpperCase();
  return region && region in COUNTRIES ? region : 'US';
}

/**
 * A phone number as typed, in E.164: `(415) 555-0123` in the US becomes
 * `+14155550123`; `020 7123 4567` in the UK drops its trunk 0. A number
 * typed with + keeps its own country code. Null when it cannot be one.
 */
export function toE164(typed: string, country: string): string | null {
  const digits = typed.replace(/[^\d+]/g, '');
  const full = digits.startsWith('+')
    ? digits
    : digits.startsWith('00')
      ? `+${digits.slice(2)}`
      : `+${COUNTRIES[country] ?? ''}${digits.replace(/^0+/, '')}`;
  return /^\+[1-9]\d{6,14}$/.test(full) ? full : null;
}
