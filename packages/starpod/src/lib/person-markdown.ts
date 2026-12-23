/** The markdown twins of /people and of each person's page. */
import { formatDate, literalLine } from './llms';
import { factLine, introduction, type PeopleGroup, type PersonPage } from './person-pages';
import type { Episode, Show } from './rss';
import { formatClock } from './seek-chip.mjs';

export function personMarkdown(
  person: PersonPage,
  episodes: Array<{ episode: Episode; heard?: number }>,
  show: Show,
  site?: URL
): string {
  const base = site?.origin ?? '';
  const lines = episodes.map(({ episode, heard }) => {
    const spoken = heard === undefined ? '' : `, first speaks at ${formatClock(heard)}`;
    return `- [${literalLine(episode.title)}](${base}/${episode.episodeSlug}.html.md) - ${formatDate(episode.published)}${spoken}`;
  });
  return [
    `# ${literalLine(person.name)}`,
    literalLine(introduction(person, show.title)),
    ...(person.bio ? [literalLine(person.bio)] : []),
    ...(person.links.length
      ? [person.links.map(({ href, label }) => `- [${literalLine(label)}](<${href}>)`).join('\n')]
      : []),
    '## Episodes',
    lines.join('\n')
  ].join('\n\n') + '\n';
}

export function peopleIndexMarkdown(
  groups: Array<PeopleGroup>,
  show: Show,
  site?: URL
): string {
  const base = site?.origin ?? '';
  return [
    `# People on ${literalLine(show.title)}`,
    ...groups.flatMap(({ label, people }) => [
      `## ${label}`,
      people
        .map(
          (person) =>
            `- [${literalLine(person.name)}](${base}/people/${person.slug}.html.md): ${factLine(person)}`
        )
        .join('\n')
    ])
  ].join('\n\n') + '\n';
}
