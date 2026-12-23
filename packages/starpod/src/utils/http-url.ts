/** Whether a string is a web address, so safe to link to (not `javascript:`). */
export const isHttpUrl = (value: string) =>
  URL.canParse(value) && /^https?:$/.test(new URL(value).protocol);
