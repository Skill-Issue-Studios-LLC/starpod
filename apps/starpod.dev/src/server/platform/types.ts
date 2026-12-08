// One interface per external system. ./index.ts picks the real or fake
// implementation of each from the environment; nothing else knows which.
import type * as v from 'valibot';

import type { HostLookup } from '../../lib/dns-check';
import type { ContactSchema, DnsRecord, Target, Usd } from '../model';
import type { PlanEvent } from '../plan';

/** A file of a site, as Vercel's createDeployment takes it. */
export type SiteFile = { file: string; data: string | Uint8Array };

export type DeploymentStatus =
  | { state: 'building' }
  | { state: 'ready'; url: string }
  | { state: 'error'; message: string };

export type DomainStatus = {
  verified: boolean;
  misconfigured: boolean;
  /** What to set at the domain's DNS host for it to point at the site. */
  records: DnsRecord[];
};

export interface Hosting {
  /** Gets or creates the show's project, public, with `<slug>.<SITES_DOMAIN>`. */
  ensureProject(slug: string): Promise<string>;
  deploy(
    projectId: string,
    files: SiteFile[],
    target: Target
  ): Promise<{ id: string; url: string }>;
  deploymentStatus(id: string): Promise<DeploymentStatus>;
  /** Adds the domain; with `redirectTo`, it 308-redirects there instead of serving. */
  addDomain(projectId: string, name: string, redirectTo?: string): Promise<void>;
  removeDomain(projectId: string, name: string): Promise<void>;
  domainStatus(projectId: string, name: string): Promise<DomainStatus>;
}

export type DomainQuote =
  | { name: string; available: true; price: Usd; renewalPrice: Usd }
  | { name: string; available: false };

/** The registrant: the customer, as the registrar needs them. */
export type Contact = v.InferOutput<typeof ContactSchema>;

export type BuyResult =
  | { ok: true; orderId: string }
  | {
      ok: false;
      reason: 'price_mismatch' | 'unavailable' | 'rejected';
      message: string;
    };

export type OrderStatus =
  | { state: 'pending' }
  | { state: 'completed' }
  | { state: 'failed'; reason: string };

export interface Registrar {
  search(names: string[]): Promise<DomainQuote[]>;
  buy(
    name: string,
    years: number,
    expectedPrice: Usd,
    contact: Contact
  ): Promise<BuyResult>;
  orderStatus(orderId: string): Promise<OrderStatus>;
}

export type Checkout = { id: string; url: string };

/** What a Stripe webhook means to us; everything else is dropped. */
export type BillingEvent =
  | { type: 'subscription'; showId: string; change: PlanEvent }
  | {
      type: 'domain_paid';
      showId: string;
      domain: string;
      paymentId: string;
      contact: Contact;
    };

export interface Billing {
  checkoutSubscription(input: {
    showId: string;
    email: string;
    successUrl: string;
    cancelUrl: string;
  }): Promise<Checkout>;
  checkoutDomain(input: {
    showId: string;
    domain: string;
    price: Usd;
    email: string;
    /** Carried through checkout to the payment event, for the registrar. */
    contact: Contact;
    successUrl: string;
    cancelUrl: string;
  }): Promise<Checkout>;
  refund(paymentId: string): Promise<void>;
  /** The event a webhook request carries, or null for ones we ignore. */
  parseWebhook(request: Request): Promise<BillingEvent | null>;
  portalUrl(stripeSubscriptionId: string, returnUrl: string): Promise<string>;
}

/** Public DNS as any resolver sees it, to tell people what is in the way. */
export interface Dns {
  /** Never throws: an unreachable resolver answers nothing. */
  lookup(host: string, types: ('A' | 'AAAA' | 'TXT')[]): Promise<HostLookup>;
  nameservers(apex: string): Promise<string[]>;
}

export interface Mailer {
  sendSignInLink(email: string, url: string): Promise<void>;
}

export interface Storage {
  putImage(name: string, data: Uint8Array, contentType: string): Promise<string>;
}

export type Platform = {
  hosting: Hosting;
  registrar: Registrar;
  dns: Dns;
  billing: Billing;
  mailer: Mailer;
  storage: Storage;
};
