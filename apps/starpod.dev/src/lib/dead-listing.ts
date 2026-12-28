/** Apple can hold an old address after a show moves hosts: whose feed failed, and how. */
export const deadListing = (title: string, reason: string) =>
  `The feed Apple Podcasts lists for ${title} could not be read. ${reason}`;
