import type { Plan } from '../../server/model';
import { quietButton, Section } from './ui';

const SAYS: Record<Plan['state'], string> = {
  trial: 'You’re previewing for free. Start Standard, $19 a month, to publish your site and connect your domain.',
  active: 'Standard, $19 a month. Your card, receipts and cancelling are in the billing portal.',
  past_due: 'Your last payment didn’t go through. Update your card to keep your site live.',
  canceled: 'Standard has ended, so your site is offline. Start it again and it comes back as you left it.'
};

export default function PlanSection(props: {
  showId: string;
  plan: Plan['state'];
  /** Standard's checkout, which publishes on the way back. */
  onSubscribe: () => void;
  busy: boolean;
}) {
  const subscribed = props.plan === 'active' || props.plan === 'past_due';
  return (
    <Section id="plan" title="Plan" lede="Sold by Skill Issue Studios through Polar, which handles payment and sales tax.">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <p class={`max-w-prose text-[15px] ${props.plan === 'past_due' ? 'text-iris' : 'text-soft'}`} role={props.plan === 'past_due' ? 'alert' : undefined}>
          {SAYS[props.plan]}
        </p>
        {subscribed && (
          <a class={quietButton} href={`/api/shows/${props.showId}/billing`}>
            {props.plan === 'past_due' ? 'Update your card' : 'Manage billing'}
          </a>
        )}
        {props.plan === 'canceled' && (
          <button type="button" class={quietButton} disabled={props.busy} onClick={props.onSubscribe}>
            Start Standard again
          </button>
        )}
      </div>
    </Section>
  );
}
