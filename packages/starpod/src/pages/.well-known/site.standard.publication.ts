import type { APIRoute } from 'astro';
import { generatePublicationWellKnown } from '@bryanguffey/astro-standard-site';

export const GET: APIRoute = () => {
  const did = import.meta.env.STANDARD_SITE_DID;
  const publicationRkey = import.meta.env.STANDARD_SITE_PUBLICATION_RKEY;

  if (!did || !publicationRkey) {
    return new Response(
      'standard.site is not set up for this site. To set it up, set STANDARD_SITE_DID and STANDARD_SITE_PUBLICATION_RKEY, then build again.',
      { status: 404 }
    );
  }

  return new Response(
    generatePublicationWellKnown({ did, publicationRkey }),
    { headers: { 'Content-Type': 'text/plain' } }
  );
};
