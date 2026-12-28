/** Fails a pattern for a timestamp where what follows makes it a time of day (`10:30 am`). */
export const NOT_TIME_OF_DAY = String.raw`(?!\s*[ap]\.?m\b)`;
