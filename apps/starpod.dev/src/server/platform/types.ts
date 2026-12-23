// One interface per external system. ./index.ts picks the real or fake
// implementation of each from the environment; nothing else knows which.
import type { HostLookup } from '../../lib/dns-check';
import type { DnsRecord, Target } from '../model';
import type { PlanEvent } from '../plan';

/** A file of a site, as Vercel's createDeployment takes it. */
export type SiteFile = { file: string; data: string | Uint8Array };

export type DeploymentStatus =
  | { state: 'building' }
  | { state: 'ready'; url: string }
  | { state: 'error'; message: string };

/** A build on a project, as the host lists it. Times are in milliseconds. */
export type HostBuild = {
  id: string;
  target: Target;
  state: 'building' | 'ready' | 'failed';
  createdAt: number;
  readyAt?: number;
  /** What `deploy` tagged it with. */
  ref?: string;
};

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
   * still says yes just before it is sent.
   */
  ensureProject(slug: string, mayDeploy: () => Promise<boolean>): Promise<string>;
  /**
   * Deletes the show's project with its builds and domains: `projectId`, or
   * the one ensureProject made for `slug` and never answered for. One
   * already gone is fine. Throws rather than delete a project that can't be
   * the show's, such as one by that name from before the show.
   */
  deleteProject(show: { slug: string; projectId: string | null; createdAt: Date }): Promise<void>;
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
  deploymentStatus(id: string): Promise<DeploymentStatus>;
  /**
   * Production's target deployment and where it stands: still building,
   * ready, or failed (errored or canceled); null when the project has none.
   * While a rollback or promotion is moving production, it is building.
   */
  productionDeployment(
    projectId: string
  ): Promise<{ id: string; state: 'building' | 'ready' | 'failed' } | null>;
  /** Every build on the project, the pages sent by ensureProject and takeOffline included. */
  listDeployments(projectId: string): Promise<HostBuild[]>;
  /** Deletes a build and its address; one already gone is fine. */
  deleteDeployment(id: string): Promise<void>;
  /** Sends production a page saying the site is offline. */
  takeOffline(projectId: string): Promise<{ id: string }>;
  /** Adds the domain; with `redirectTo`, it 308-redirects there instead of serving. */
  addDomain(projectId: string, name: string, redirectTo?: string): Promise<void>;
  removeDomain(projectId: string, name: string): Promise<void>;
  /** Every domain on the project, its own `*.vercel.app` ones included. */
  listDomains(projectId: string): Promise<string[]>;
  domainStatus(projectId: string, name: string): Promise<DomainStatus>;
}

export type Checkout = { id: string; url: string };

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
  /** Who bought the subscription `changes` make the plan's, where its checkout recorded it. */
  boughtBy?: string;
  changes: PlanEvent[];
};

export interface Billing {
  checkoutSubscription(input: {
    showId: string;
    /** The owner buying it, recorded on the subscription. */
    ownerId: string;
    email: string;
    successUrl: string;
    cancelUrl: string;
  }): Promise<Checkout>;
  /**
   * The event a webhook request carries, or null for ones we ignore. Throws
   * when the request is not signed by the billing provider.
   */
  parseWebhook(request: Request): Promise<BillingEvent | null>;
  /**
   * Where the customer manages their card, receipts and cancellation; null
   * when `email`, verified by signing in, isn't the customer's: having
   * bought the subscription doesn't show whose customer record it is on.
   */
  portalUrl(subscriptionId: string, email: string, returnUrl: string): Promise<string | null>;
  /** Ends the subscription now, without charging again. */
  revokeSubscription(subscriptionId: string): Promise<void>;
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

/** An uploaded picture: its size in bytes, and when it was uploaded (ms). */
export type StoredImage = { url: string; size: number; uploadedAt: number };

export interface Storage {
  putImage(name: string, data: Uint8Array, contentType: string): Promise<string>;
  /** Every picture whose name starts with `prefix`. */
  listImages(prefix: string): Promise<StoredImage[]>;
  /** Deletes the pictures at these URLs; ones already gone are fine. */
  deleteImages(urls: string[]): Promise<void>;
}

export type Platform = {
  hosting: Hosting;
  dns: Dns;
  billing: Billing;
  mailer: Mailer;
  storage: Storage;
};
