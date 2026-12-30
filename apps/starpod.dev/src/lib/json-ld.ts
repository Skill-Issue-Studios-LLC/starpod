import { CONTACT, DESCRIPTION, faqs, features, GITHUB, PRICE } from './product';

/** Items as the text of a JSON-LD script. Only `<` could end it early. */
export function jsonLd(items: object[]): string {
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': items }).replaceAll('<', '\\u003c');
}

/** Skill Issue Studios, the same node wherever a page names it. */
export const organization = (site: URL) => ({
  '@type': 'Organization',
  '@id': new URL('/#organization', site).href,
  name: 'Skill Issue Studios',
  url: site.href,
  sameAs: ['https://github.com/Skill-Issue-Studios-LLC'],
  contactPoint: {
    '@type': 'ContactPoint',
    contactType: 'customer support',
    email: CONTACT,
    availableLanguage: 'English'
  }
});

/** The landing page: who makes Starpod, what it is and costs, and its questions. */
export function landingSchema(site: URL): object[] {
  const publisher = { '@id': new URL('/#organization', site).href };
  return [
    organization(site),
    { '@type': 'WebSite', '@id': new URL('/#website', site).href, name: 'Starpod', url: site.href, publisher },
    {
      '@type': 'SoftwareApplication',
      '@id': new URL('/#software', site).href,
      name: 'Starpod',
      description: DESCRIPTION,
      url: site.href,
      applicationCategory: 'MultimediaApplication',
      operatingSystem: 'Web',
      license: 'https://opensource.org/license/mit',
      sameAs: [GITHUB, 'https://www.npmjs.com/package/starpod'],
      featureList: features.map((feature) => feature.title),
      image: new URL('/media/og.png', site).href,
      publisher,
      offers: [
        { '@type': 'Offer', name: 'Open source', price: 0, priceCurrency: 'USD', url: GITHUB },
        {
          '@type': 'Offer',
          name: 'Standard',
          price: PRICE,
          priceCurrency: 'USD',
          url: new URL('/#pricing', site).href,
          priceSpecification: {
            '@type': 'UnitPriceSpecification',
            price: PRICE,
            priceCurrency: 'USD',
            unitCode: 'MON'
          }
        }
      ]
    },
    {
      '@type': 'FAQPage',
      '@id': new URL('/#faq', site).href,
      mainEntity: faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } }))
    }
  ];
}

export type GuideData = { title: string; description: string; published: Date; updated?: Date };

export function guideSchema(site: URL, url: string, guide: GuideData): object[] {
  const publisher = { '@id': new URL('/#organization', site).href };
  return [
    organization(site),
    {
      '@type': 'Article',
      headline: guide.title,
      description: guide.description,
      datePublished: guide.published.toISOString(),
      dateModified: (guide.updated ?? guide.published).toISOString(),
      author: publisher,
      publisher,
      image: new URL('/media/og.png', site).href,
      mainEntityOfPage: url
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Guides', item: new URL('/guides', site).href },
        { '@type': 'ListItem', position: 2, name: guide.title, item: url }
      ]
    }
  ];
}
