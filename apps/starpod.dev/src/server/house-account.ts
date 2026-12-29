// The one account every agent-made site belongs to until a podcaster claims
// it. It is an ordinary account row with no sign-in: nobody can receive mail
// at a `.invalid` address (RFC 2606), and it is never staff, so the agent
// caps in limits.ts apply to it in full. Kept in its own module so limits.ts
// and agents.ts can both name it.
export const HOUSE_ACCOUNT = {
  id: 'starpod-agents',
  name: 'Sites made by AI assistants',
  email: 'agents@starpod.invalid'
};

/** Whether this is the house account: its sites are the agents', with their own caps. */
export const isAgentAccount = (id: string) => id === HOUSE_ACCOUNT.id;
