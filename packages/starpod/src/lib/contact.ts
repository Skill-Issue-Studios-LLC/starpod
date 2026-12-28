/**
 * The longest each contact form field may be. They keep a message inside
 * one Discord embed: the message goes in its description (at most 4096
 * characters), name and email in fields (1024 each), and the whole embed
 * stays under Discord's 6000.
 */
export const CONTACT_LIMITS = {
  name: 100,
  email: 254,
  message: 4000
} as const;

const DISCORD_ANSWERS_MS = 10_000;
const UPLOAD_AND_COLD_START_MS = 15_000;

export const CONTACT_TIMEOUTS_MS = {
  serverForDiscord: DISCORD_ANSWERS_MS,
  formForServer: DISCORD_ANSWERS_MS + UPLOAD_AND_COLD_START_MS
} as const;
