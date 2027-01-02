// One interface per external system. ./index.ts picks the real or fake
// implementation of each from the environment; nothing else knows which.
import type { HostLookup } from '../../lib/dns-check';
import type { Span, Visits } from '../../lib/visits';
import type { Checkout, DnsRecord, Target } from '../model';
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
  /**
   * Gets or creates the show's project, public, with `<slug>.<SITES_DOMAIN>`.
   * A new project's placeholder goes to production only if `mayDeploy`
   * still says yes just before it is sent. Throws if the project by that
   * name can't be the show's, such as one from before the show.
   */
  ensureProject(show: { slug: string; createdAt: Date }, mayDeploy: () => Promise<boolean>): Promise<string>;
  /**
   * Deletes the show's project with its builds and domains: `projectId`, or
   * the one ensureProject made for `slug` and never answered for. One
   * already gone is fine. Throws if it can't be the show's, if it was found
   * by its name and its newest deployment isn't Studio's, or if `fence`,
   * called right before the deletion, does.
   */
  deleteProject(
    show: { slug: string; projectId: string | null; createdAt: Date },
    fence: () => Promise<void>
  ): Promise<void>;
  /**
   * Turns visit counting on for the project; on already is fine. The builds
   * sent after it can count, if their pages load the counting script.
   */
  countVisits(projectId: string): Promise<void>;
  /** The visits counted on the project's production site; null if counting was never turned on. */
  visits(projectId: string, span: Span): Promise<Visits | null>;
  /** Starts a build; `ref`, when given, tags it so findDeployment can find it again. */
  deploy(
    projectId: string,
    files: SiteFile[],
    target: Target,
    ref?: string
  ): Promise<{ id: string; url: string }>;
  /**
   * The build `deploy` tagged with `ref`, made since `since` (ms), if the
   * host has it: for a submission whose answer was lost.
   */
  findDeployment(projectId: string, ref: string, since: number): Promise<{ id: string } | null>;
  /** How the build is doing; null when the host has no such build (any more, or yet). */
  deploymentStatus(id: string): Promise<DeploymentStatus | null>;
  /**
   * Production's target deployment and where it stands: still building,
   * ready, or failed (errored or canceled); null when the project has none.
   */
  productionDeployment(
    projectId: string
  ): Promise<{ id: string; state: 'building' | 'ready' | 'failed' } | null>;
  /** Sends production a page saying the site is offline, tagged with `ref` as `deploy` does. */
  takeOffline(projectId: string, ref: string): Promise<{ id: string }>;
  /** Adds the domain; with `redirectTo`, it 308-redirects there instead of serving. */
  addDomain(projectId: string, name: string, redirectTo?: string): Promise<void>;
  removeDomain(projectId: string, name: string): Promise<void>;
  /** Every domain on the project, its own `*.vercel.app` ones included. */
  listDomains(projectId: string): Promise<string[]>;
  domainStatus(projectId: string, name: string): Promise<DomainStatus>;
}

/** What a payment event does to a show's plan: its changes, in order. */
export type BillingEvent = {
  showId: string;
  /**
   * Who started the checkout, from its metadata. Subscriptions from before
   * it was recorded have none, and count as the show's creator's: they
   * were opened before any show could change hands.
   */
  ownerId?: string;
  /** The subscription the event is about. */
  subscriptionId: string;
  /** Who bought the show's current subscription as Polar has it, the last in `changes`, where its checkout recorded it. */
  boughtBy?: string;
  changes: PlanEvent[];
};

export type HeldSubscription = {
  id: string;
  /** Who bought it, where its checkout recorded it. */
  ownerId?: string;
  /** In ms; this never changes. */
  boughtAt: number;
  /** Now, or once it resumes: it has not ended, and isn't set to end with its period. */
  willBill: boolean;
  /** Its checkout was opened as the show's only one. One sold before shows had that is never revoked. */
  revocableAsSecond: boolean;
  changes: PlanEvent[];
};

/**
 * `payable` includes one whose payment is under way: Polar's page shows that,
 * and lets the customer try again. `taken` is paid, or may have been being
 * paid when its time ran out.
 */
export type CheckoutState = 'payable' | 'taken' | 'over';

/** The request is not signed by the billing provider: whoever sent it, it is not an event. */
export class BadSignature extends Error {}

export interface Billing {
  checkoutSubscription(input: {
    showId: string;
    /** The owner buying it, recorded on the subscription. */
    ownerId: string;
    email: string;
    successUrl: string;
    cancelUrl: string;
    /** Days free before the first payment. Polar asks for the card at once. */
    freeDays?: number;
  }): Promise<Omit<Checkout, 'ownerId' | 'freeDays'>>;
  /** Changes the free trial an open checkout offers, or takes it away. False if the checkout is being paid, or is over. */
  setFreeDays(checkout: Checkout, freeDays: number | undefined): Promise<boolean>;
  checkoutState(checkout: Checkout): Promise<CheckoutState>;
  /** The subscription this checkout sold for the show, as an event read now; null while there is none. */
  boughtWith(showId: string, checkout: Checkout): Promise<BillingEvent | null>;
  /**
   * The event a webhook request carries, or null for ones we ignore. Throws
   * BadSignature when the billing provider didn't sign it; any other error
   * is ours or the provider's, and the event is still to be handled.
   */
  parseWebhook(request: Request): Promise<BillingEvent | null>;
  /**
   * Where the customer manages their card, receipts and cancellation; null
   * when `email`, verified by signing in, isn't the customer's: having
   * bought the subscription doesn't show whose customer record it is on.
   */
  portalUrl(subscriptionId: string, email: string, returnUrl: string): Promise<string | null>;
  /** All the show's subscriptions that bill, or can start to again, whoever bought them. */
  openSubscriptions(showId: string): Promise<string[]>;
  /** These subscriptions as they stand now. Throws if one can't be read. */
  readSubscriptions(ids: string[]): Promise<HeldSubscription[]>;
  /** Ends the subscription now, without charging again. */
  revokeSubscription(subscriptionId: string): Promise<void>;
}

/** Public DNS as any resolver sees it, to tell people what is in the way. */
export interface Dns {
  /** Never throws: an unreachable resolver answers nothing. */
  lookup(host: string, types: ('A' | 'AAAA' | 'TXT')[]): Promise<HostLookup>;
  nameservers(apex: string): Promise<string[]>;
}

export type RebuildFailing = {
  /** Names the notice: sent again under the same name, it arrives once. */
  id: string;
  show: string;
  /** Visitors get the offline page, not an older build. */
  offline: boolean;
  settingsUrl: string;
};

export type FeedDown = {
  /** Names the notice, as a RebuildFailing's does. */
  id: string;
  /** Which of the outage's emails this is. */
  stage: 'first' | 'again' | 'last';
  show: string;
  feedUrl: string;
  /** What is wrong, as a sentence of ours about the address, where it is known. */
  found?: string;
  settingsUrl: string;
};

/** What a visitor wrote in the contact form of a show's site. */
export type ContactMessage = {
  /** Names the message: sent again under the same name, it arrives once. */
  id: string;
  show: string;
  /** On one line. */
  name: string;
  /** The visitor's address, which a reply goes to. */
  replyTo: string;
  message: string;
  /** The owner has a webhook, and it didn't take this message. */
  webhookFailed?: boolean;
};

/** The same message is still being sent by an earlier request, so whether it arrives isn't known yet. */
export class StillSending extends Error {}

export interface Mailer {
  sendSignInLink(email: string, url: string): Promise<void>;
  /** The show's site isn't updating. */
  sendRebuildFailing(email: string, notice: RebuildFailing): Promise<void>;
  /** The show's feed can't be read, so its site, which is online, isn't updating. */
  sendFeedDown(email: string, notice: FeedDown): Promise<void>;
  /** Passes a visitor's message on to the show's owner, at `email`. Throws StillSending if an earlier try is under way. */
  sendContactMessage(email: string, message: ContactMessage): Promise<void>;
}

export interface Storage {
  putImage(name: string, data: Uint8Array, contentType: string): Promise<string>;
  /** The URLs of the pictures whose name starts with `prefix`. */
  listImages(prefix: string): Promise<string[]>;
  /** Deletes the pictures at these URLs; ones already gone are fine. */
  deleteImages(urls: string[]): Promise<void>;
}

/** A show as Apple Podcasts lists it. */
export type ListedShow = {
  appleId: string;
  title: string;
  author?: string;
  /** A small cover, about 100 pixels. */
  artwork?: string;
  /** As Apple last heard: a show that moved hosts may have left it. */
  feedUrl?: string;
};

/** Apple Podcasts' directory. Both reject when it can't be asked. */
export interface Directory {
  /** Shows by that name, best match first. */
  search(name: string): Promise<ListedShow[]>;
  /** The show with that id, looked for in one country's store (the US by default). */
  lookup(appleId: string, country?: string): Promise<ListedShow | undefined>;
}

export type Platform = {
  hosting: Hosting;
  dns: Dns;
  billing: Billing;
  mailer: Mailer;
  storage: Storage;
  directory: Directory;
};
