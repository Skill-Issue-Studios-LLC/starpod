// Who makes Starpod, written once and rendered twice: as the /about page and
// as its markdown copy.
import { CONTACT, GITHUB, PRICE } from './product';

export const ABOUT_TITLE = 'About Starpod';
export const ABOUT_DESCRIPTION =
  'Starpod is made by Robbie Wagner and Adam Argyle of Skill Issue Studios, two veteran web developers who host the ' +
  'podcast Whiskey Web and Whatnot and wanted a better website for it.';

/** Adam Argyle's page on the show's site. */
export const ADAM = 'https://whiskey.fm/people/argyleink';
/** Robbie Wagner's page on the show's site. */
export const ROBBIE = 'https://whiskey.fm/people/robbiethewagner';

const PROP_FLIP = 'https://nerdy.dev/prop-flip';
const GL_FLIP = 'https://github.com/argyleink/gl-flip';

/** The page, as markdown inline: `code`, [links](url) and **bold**. */
export const ABOUT_PARAGRAPHS = [
  `We’re [Robbie Wagner](${ROBBIE}) and [Adam Argyle](${ADAM}), the two veteran web developers behind Skill Issue Studios. We also host [Whiskey Web and Whatnot](https://whiskey.fm), the world’s most important web development and AI podcast, according to its own website.`,
  `The show is more than 260 episodes in, so we have some opinions about podcast websites. The video should play right there on the page, the transcript should follow along, and wandering off to another page should never stop the episode. Robbie (who used to work at Netflix, btw) wanted full control over our site so we could keep adding features whenever we needed them, and built it general enough that any podcast could use it. That’s Starpod, and whiskey.fm still runs on it.`,
  `Much of the look and feel comes from Adam, a CSS wizard who is a member of the CSS Working Group and created Open Props and VisBug. So yes, somebody who helps decide how CSS works also worked on your podcast website.`,
  `Adam is also why everything moves so nicely. [PropFLIP](${PROP_FLIP}) is Adam’s way of animating layout with four custom properties and plain CSS transitions, and it’s what flies the video into the mini player and shuffles the episodes around when you filter them. [gl-flip](${GL_FLIP}) is the wilder experiment, with WebGL, spring physics and page curls. We skipped the page curls, but we shamelessly borrowed the momentum, so if you grab the mini player and throw it, it keeps the speed you gave it.`,
  `We also talk about AI on the show pretty much constantly, so of course AI assistants can read every page of a Starpod site, and one can even build yours for you.`,
  `The code is [open source under the MIT license](${GITHUB}), so take it, host it and change whatever you like.`,
  `If you’d rather spend that time recording, we’ll host it for you at $${PRICE} a month, and new episodes show up on their own. We’re constantly iterating on Starpod and adding features, and hosted sites get all of it automatically, so your website keeps getting better while you do nothing at all.`,
  `Questions, feature requests and whiskey recommendations all go to [${CONTACT}](mailto:${CONTACT}).`
];

/** The page as markdown. */
export const aboutMarkdown = (site: URL) => `# ${ABOUT_TITLE}

> ${ABOUT_DESCRIPTION}

${ABOUT_PARAGRAPHS.join('\n\n')}

- [Starpod, and what it costs](${new URL('/index.html.md', site)})
- [What an AI assistant can do here](${new URL('/agents.html.md', site)})
`;
