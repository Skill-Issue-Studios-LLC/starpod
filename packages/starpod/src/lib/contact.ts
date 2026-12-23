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
