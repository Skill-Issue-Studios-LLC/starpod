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

/**
 * How long the server waits for Discord, and the form for the server. The
 * form's covers the upload, a cold start and the server's own wait, so it
 * doesn't give up on a message that is still being delivered.
 */
export const CONTACT_TIMEOUTS_MS = { delivery: 10_000, form: 25_000 } as const;
