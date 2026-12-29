// Who makes Starpod, written once and rendered twice: as the /about page and
// as its markdown copy.
import { CONTACT, GITHUB, PRICE } from './product';

export const ABOUT_TITLE = 'About Starpod';
export const ABOUT_DESCRIPTION =
  'Starpod is made by Skill Issue Studios, the folks behind the podcast Whiskey Web and Whatnot: Adam Argyle and ' +
  'Robbie Wagner. It started as that show’s own website.';

/** Adam Argyle's page on the show's site. */
export const ADAM = 'https://whiskey.fm/people/argyleink';
/** Robbie Wagner's page on the show's site. */
export const ROBBIE = 'https://whiskey.fm/people/robbiethewagner';

/** The page, as markdown inline: `code`, [links](url) and **bold**. */
export const ABOUT_PARAGRAPHS = [
  `Starpod is made by Skill Issue Studios, the folks behind the podcast [Whiskey Web and Whatnot](https://whiskey.fm): [Adam Argyle](${ADAM}) and [Robbie Wagner](${ROBBIE}).`,
  `It started as [whiskey.fm](https://whiskey.fm), that show’s own website. Robbie Wagner originally built all of the functionality just for that show, but general enough for other podcasts to use. Much of the look and feel comes from Adam Argyle, a CSS wizard.`,
  `Whiskey Web and Whatnot still runs on it: the video, the transcript that follows along, and the player that keeps playing between pages.`,
  `There are two ways to use it. The code is [open source under the MIT license](${GITHUB}): take it, host it, change it, keep it. Or let us host it for you, at $${PRICE} a month, and skip the part where you keep a build running.`,
  `Write to [${CONTACT}](mailto:${CONTACT}).`
];

/** The page as markdown. */
export const aboutMarkdown = (site: URL) => `# ${ABOUT_TITLE}

> ${ABOUT_DESCRIPTION}

${ABOUT_PARAGRAPHS.join('\n\n')}

- [Starpod, and what it costs](${new URL('/index.html.md', site)})
- [What an AI assistant can do here](${new URL('/agents.html.md', site)})
`;
