// Placeholder: the Domain worker replaces this file wholesale.
export default function DomainSettings(props: { showId: string; slug: string; sitesDomain: string; canGoLive: boolean }) {
  return <p class="text-[15px] text-soft">Your site is at {props.slug}.{props.sitesDomain}</p>;
}
