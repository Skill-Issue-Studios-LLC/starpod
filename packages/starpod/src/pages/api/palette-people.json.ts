import type { APIRoute } from 'astro';
import starpodConfig from 'virtual:starpod/config';
import type { PalettePerson } from '../../components/SearchDialog';
import { loadPeople } from '../../components/explorer/archive';
import { hostVoices } from '../../lib/cast';
import { personHrefs } from '../../lib/person-pages';

export const prerender = true;

// The palette's people: the explorer's With filter choices. The show's first
// two hosts wear their transcript voices' colors, as on the About posters.
export const GET: APIRoute = async () => {
  const [everyone, hrefOf] = await Promise.all([loadPeople(), personHrefs()]);
  const voices = hostVoices(
    starpodConfig.hosts.map((host) => host.name),
    everyone.map((person) => person.label)
  );
  const people: PalettePerson[] = everyone.map((person) => {
    const voice = voices.get(person.label);
    return {
      ...person,
      href: hrefOf(person.value),
      ...(voice !== undefined && { voice })
    };
  });

  return new Response(JSON.stringify(people), {
    headers: {
      'Content-Type': 'application/json'
    }
  });
};
