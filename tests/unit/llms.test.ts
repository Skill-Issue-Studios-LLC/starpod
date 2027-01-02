import { describe, expect, it, vi } from 'vitest';
import {
  formatDate,
  cleanTranscript,
  htmlToMarkdown,
  generateLlmsTxt,
  generateEpisodeMarkdown,
  generateEpisodesIndex,
  generateForLlmsMarkdown,
  generateAboutMarkdown,
  generateWhenToUseSection,
  generateDeveloperResourcesSection,
  generateHomeMarkdown,
  generateContactMarkdown,
  generateLlmsFullTxt,
  generateHowToCiteSection,
  linkTranscriptTimes,
  transcriptCoverage
} from 'starpod/src/lib/llms';
import type { EpisodeRecord } from 'starpod/src/lib/episode-record';
import type { Episode, Show } from 'starpod/src/lib/rss';
import { formatClock } from 'starpod/src/lib/seek-chip.mjs';
import type { StarpodConfig } from 'starpod/src/utils/config';
import { truncate } from 'starpod/src/utils/truncate';

const host = vi.hoisted(() => ({ vercel: false }));
vi.mock('virtual:starpod/config', () => ({
  get vercel() {
    return host.vercel;
  }
}));

const credit = (name: string, isHost: boolean) => ({ id: name, img: null, isHost, name });
const transcriptOf = (text: string): EpisodeRecord['transcript'] => ({
  from: 'feed',
  paragraphs: [{ text }],
  text
});

describe('LLM Utilities', () => {
  describe('formatClock', () => {
    it('formats seconds to MM:SS when less than an hour', () => {
      expect(formatClock(125)).toBe('2:05');
      expect(formatClock(60)).toBe('1:00');
      expect(formatClock(0)).toBe('0:00');
    });

    it('formats seconds to HH:MM:SS when an hour or more', () => {
      expect(formatClock(3661)).toBe('1:01:01');
      expect(formatClock(3600)).toBe('1:00:00');
      expect(formatClock(7384)).toBe('2:03:04');
    });

    it('handles edge cases', () => {
      expect(formatClock(59)).toBe('0:59');
      expect(formatClock(3599)).toBe('59:59');
    });
  });

  describe('formatDate', () => {
    it('formats Unix timestamp to readable date', () => {
      const timestamp = new Date('2024-01-15T12:00:00Z').getTime();
      const result = formatDate(timestamp);
      expect(result).toContain('2024');
      expect(result).toContain('January');
    });

    it('handles different months correctly', () => {
      const timestamp = new Date('2023-12-25T12:00:00Z').getTime();
      const result = formatDate(timestamp);
      expect(result).toContain('2023');
      expect(result).toContain('December');
    });
  });

  describe('cleanTranscript', () => {
    it('removes timestamp patterns like [00:34]', () => {
      const input = '[00:34] Hello world\n[01:23] This is a test';
      const result = cleanTranscript(input);
      expect(result).not.toContain('[00:34]');
      expect(result).not.toContain('[01:23]');
      expect(result).toContain('Hello world');
      expect(result).toContain('This is a test');
    });

    it('removes timestamp patterns like [01:23:45]', () => {
      const input = '[01:23:45] Long format timestamp\n[00:01:02] Another one';
      const result = cleanTranscript(input);
      expect(result).not.toContain('[01:23:45]');
      expect(result).not.toContain('[00:01:02]');
      expect(result).toContain('Long format timestamp');
    });

    it('preserves speaker labels', () => {
      const input =
        '**Robbie Wagner:** [00:34] Hello\n**Chuck Carpenter:** [01:23] Hi there';
      const result = cleanTranscript(input);
      expect(result).toContain('**Robbie Wagner:**');
      expect(result).toContain('**Chuck Carpenter:**');
    });

    it('removes extra whitespace while preserving paragraphs', () => {
      const input = '[00:01] Line 1\n\n\n\n[00:02] Line 2\n\n[00:03] Line 3';
      const result = cleanTranscript(input);
      expect(result).not.toMatch(/\n{3,}/);
      expect(result).toContain('\n\n');
    });

    it('trims leading and trailing whitespace', () => {
      const input = '  \n\n[00:01] Content\n\n  ';
      const result = cleanTranscript(input);
      expect(result).toBe('Content');
    });
  });

  describe('linkTranscriptTimes', () => {
    const page = 'https://podcast.example.com/my-episode';

    it('links the first time of each minute and leaves the rest alone', () => {
      const text = '[00:00:05] One\n\n[00:00:40] Two\n\n[00:01:10] Three';

      expect(linkTranscriptTimes(text, page)).toBe(
        `[00:00:05](${page}?t=5) One\n\n[00:00:40] Two\n\n[00:01:10](${page}?t=70) Three`
      );
    });

    it('reads [MM:SS] as minutes and seconds', () => {
      expect(linkTranscriptTimes('[12:34] Said', page)).toBe(
        `[12:34](${page}?t=754) Said`
      );
    });

    it('leaves a transcript with no times untouched', () => {
      expect(linkTranscriptTimes('Just words.', page)).toBe('Just words.');
    });
  });

  describe('transcriptCoverage', () => {
    it('says how many episodes have one', () => {
      expect(transcriptCoverage(3, 10)).toBe('3 of the 10 episodes have a transcript.');
      expect(transcriptCoverage(10, 10)).toBe('All 10 episodes have a transcript.');
      expect(transcriptCoverage(1, 1)).toBe('The one episode has a transcript.');
      expect(transcriptCoverage(0, 10)).toBe('No episode has a transcript yet.');
      expect(transcriptCoverage(0, 0)).toBe('The show has no episodes yet.');
    });
  });

  describe('truncate', () => {
    it('truncates text longer than specified length', () => {
      const text = 'This is a long description that needs to be truncated';
      const result = truncate(text, 20);
      expect(result.length).toBeLessThanOrEqual(23); // 20 + '...'
      expect(result).toContain('...');
    });

    it('cuts at a word boundary, on one line', () => {
      const text = 'This is a long\ndescription that needs to be truncated';
      expect(truncate(text, 20)).toBe('This is a long...');
    });

    it('returns original text if shorter than length', () => {
      const text = 'Short text';
      const result = truncate(text, 50);
      expect(result).toBe(text);
    });

    it('removes HTML tags before truncating', () => {
      const text = '<p>This is <strong>HTML</strong> content</p>';
      const result = truncate(text, 20);
      expect(result).not.toContain('<p>');
      expect(result).not.toContain('<strong>');
    });
  });

  describe('htmlToMarkdown', () => {
    it('converts HTML paragraphs to plain text', () => {
      const html = '<p>Hello world</p><p>Second paragraph</p>';
      const result = htmlToMarkdown(html);
      expect(result).not.toContain('<p>');
      expect(result).toContain('Hello world');
      expect(result).toContain('Second paragraph');
    });

    it('writes a link as markdown, so a reader can follow it', () => {
      const html = '<p>See <a href="https://example.com/x">Click here</a> now</p>';

      expect(htmlToMarkdown(html)).toBe('See [Click here](https://example.com/x) now');
    });

    it('wraps an address that would end the link early', () => {
      const html = '<a href="https://example.com/a(b)">Paren</a>';

      expect(htmlToMarkdown(html)).toBe('[Paren](<https://example.com/a(b)>)');
    });

    it('keeps the text of a link that has no address', () => {
      expect(htmlToMarkdown('<a>No address</a>')).toBe('No address');
    });

    it('names a link that wraps only an image by its address', () => {
      const html = '<a href="https://example.com/x"><img src="t.jpg" alt="Art"></a>';

      expect(htmlToMarkdown(html)).toBe(
        '[https://example.com/x](https://example.com/x)'
      );
    });

    it('escapes a bracket in link text that would end the link early', () => {
      const html = '<a href="https://example.com/x">Read [this] now</a>';

      expect(htmlToMarkdown(html)).toBe(
        '[Read \\[this\\] now](https://example.com/x)'
      );
    });

    it('keeps a query that spells an entity, and leaves the rest alone', () => {
      expect(htmlToMarkdown('<a href="https://example.com/?x=1&amp;copy;=2">Next</a>')).toBe(
        '[Next](https://example.com/?x=1\\&copy;=2)'
      );
      expect(htmlToMarkdown('<a href="https://example.com/?x=1&amp;b=2">Next</a>')).toBe(
        '[Next](https://example.com/?x=1&b=2)'
      );
    });

    it('escapes a backslash that would undo the end of the link', () => {
      expect(htmlToMarkdown('<a href="https://example.com/x">C:\\</a>')).toBe(
        '[C:\\\\](https://example.com/x)'
      );
    });

    it('keeps a link whose text and address both hold a backtick', () => {
      expect(htmlToMarkdown('<a href="https://example.com/?q=`a">the `a</a>')).toBe(
        '[the \\`a](https://example.com/?q=%60a)'
      );
    });

    it('keeps a link right after an exclamation mark from becoming an image', () => {
      expect(htmlToMarkdown('<p>Join us!<a href="https://example.com/x">Here</a></p>')).toBe(
        'Join us\\![Here](https://example.com/x)'
      );
    });

    it('leaves an exclamation mark that is already escaped before a link', () => {
      expect(htmlToMarkdown('<p>Join us\\!<a href="https://example.com/x">Here</a></p>')).toBe(
        'Join us\\![Here](https://example.com/x)'
      );
    });

    it('leaves an exclamation mark before a bracket that opens no link', () => {
      expect(htmlToMarkdown('<p>Use `foo![0]` here</p>')).toBe('Use `foo![0]` here');
    });

    it.each(['\uE000', '\0', '&#0;'])('keeps its own mark for a link out of text that holds %j', (odd) => {
      const kept = odd === '\uE000' ? odd : odd === '&#0;' ? '\uFFFD' : '';
      expect(htmlToMarkdown(`<p>x${odd}[0] and y!${odd}[1]</p>`)).toBe(`x${kept}[0] and y!${kept}[1]`);
      expect(htmlToMarkdown(`<a href="https://example.com/?q=${odd}[0]">Here</a>`)).toBe(
        `[Here](https://example.com/?q=${kept}[0])`
      );
    });

    it('removes images', () => {
      const html = '<img src="test.jpg" alt="Test"> Text content';
      const result = htmlToMarkdown(html);
      expect(result).not.toContain('img');
      expect(result).toContain('Text content');
    });
  });

  describe('generateLlmsTxt', () => {
    const mockShow: Show = {
      title: 'Test Podcast',
      description: 'A test podcast description',
      image: 'https://example.com/image.jpg',
      link: 'https://example.com'
    };

    const mockConfig: StarpodConfig = {
      blurb: 'Test blurb',
      description: 'Test description',
      hosts: [
        {
          name: 'Host One',
          bio: 'Bio one',
          img: 'host1.jpg',
          twitter: 'https://twitter.com/host1'
        }
      ],
      platforms: {
        apple: 'https://apple.com/podcast',
        spotify: 'https://spotify.com/show'
      },
      rssFeed: 'https://example.com/rss.xml'
    };

    const mockEpisodes: Episode[] = [
      {
        id: 'ep1',
        title: 'Episode 1',
        published: Date.now(),
        description: 'First episode description',
        duration: 3600,
        content: 'Episode content',
        episodeSlug: 'episode-1',
        episodeNumber: '1',
        audio: { src: 'https://example.com/ep1.mp3', type: 'audio/mpeg' }
      }
    ];

    it('generates valid llms.txt with required sections', () => {
      const result = generateLlmsTxt(mockShow, mockEpisodes, mockConfig);

      expect(result).toContain('# Test Podcast');
      expect(result).toContain('> Test blurb');
      expect(result).toContain('Test description');
      expect(result).toContain('Hosted by: Host One');
      expect(result).toContain('## Main Documentation');
      expect(result).toContain('## Recent Episodes');
      expect(result).toContain('## Optional');
    });

    it('includes all platform links', () => {
      const result = generateLlmsTxt(mockShow, mockEpisodes, mockConfig);

      expect(result).toContain('https://apple.com/podcast');
      expect(result).toContain('https://spotify.com/show');
      expect(result).toContain('https://example.com/rss.xml');
    });

    it('includes recent episodes with truncated descriptions', () => {
      const result = generateLlmsTxt(mockShow, mockEpisodes, mockConfig);

      expect(result).toContain('Episode 1');
      expect(result).toContain('episode-1.html.md');
    });

    it('links to where listeners can support the show, as plain words', () => {
      const funding = { label: 'Join [the] club', url: 'https://example.com/join' };

      expect(generateLlmsTxt({ ...mockShow, funding }, [], mockConfig)).toContain(
        '- [Join \\[the\\] club](https://example.com/join)\n'
      );
    });

    it('keeps the whole address of a support link with parentheses', () => {
      const funding = { label: 'Join', url: 'https://example.com/join(us)?a=)' };

      expect(generateLlmsTxt({ ...mockShow, funding }, [], mockConfig)).toContain(
        '- [Join](https://example.com/join\\(us\\)?a=\\))\n'
      );
    });

    it('keeps a support link whose query would read as an entity', () => {
      const funding = { label: 'Join', url: 'https://example.com/join?a=1&b=2&copy;=3' };

      expect(generateLlmsTxt({ ...mockShow, funding }, [], mockConfig)).toContain(
        '- [Join](https://example.com/join?a=1&b=2\\&copy;=3)\n'
      );
    });

    it('uses site URL when provided', () => {
      const siteUrl = new URL('https://podcast.example.com');
      const result = generateLlmsTxt(
        mockShow,
        mockEpisodes,
        mockConfig,
        siteUrl
      );

      expect(result).toContain('https://podcast.example.com');
      expect(result).toContain('/about.html.md');
    });

    it('includes when-to-use guidance and developer resources', () => {
      const result = generateLlmsTxt(mockShow, mockEpisodes, mockConfig);

      expect(result).toContain('## When To Use This Site');
      expect(result).toContain('## Developer Resources');
      expect(result).toContain('/openapi.json');
      expect(result).toContain('/contact.html.md');
    });
  });

  describe('generateWhenToUseSection', () => {
    const mockShow: Show = {
      title: 'Test Podcast',
      description: 'A test podcast',
      image: 'https://example.com/image.jpg',
      link: 'https://example.com'
    };

    it('names best-fit use cases for the show', () => {
      const result = generateWhenToUseSection(mockShow);

      expect(result).toContain('## When To Use This Site');
      expect(result).toContain('Use Test Podcast (this site) when you need');
      expect(result).toContain('transcripts');
      expect(result).toContain('Do not use this site');
    });

    it('explains how to fetch machine-readable content', () => {
      const siteUrl = new URL('https://podcast.example.com');
      const result = generateWhenToUseSection(mockShow, siteUrl);

      expect(result).toContain('https://podcast.example.com/about.html.md');
      expect(result).toContain('https://podcast.example.com/llms.txt');
      expect(result).toContain('https://podcast.example.com/openapi.json');
    });

    it('offers Accept negotiation only on Vercel, which serves it', () => {
      const siteUrl = new URL('https://podcast.example.com');

      expect(generateWhenToUseSection(mockShow, siteUrl)).not.toContain(
        'Accept: text/markdown'
      );

      host.vercel = true;
      try {
        expect(generateWhenToUseSection(mockShow, siteUrl)).toContain(
          'Accept: text/markdown'
        );
      } finally {
        host.vercel = false;
      }
    });
  });

  describe('generateHowToCiteSection', () => {
    const mockShow: Show = {
      title: 'Test Podcast',
      description: 'A test podcast',
      image: 'https://example.com/image.jpg',
      link: 'https://example.com'
    };

    it('names the moment link a citation needs', () => {
      const siteUrl = new URL('https://podcast.example.com');
      const result = generateHowToCiteSection(mockShow, siteUrl);

      expect(result).toContain('## How to Cite');
      expect(result).toContain('https://podcast.example.com/EPISODE-SLUG?t=754');
    });

    it('promises a time only on the transcript paragraphs that have one', () => {
      const result = generateHowToCiteSection(mockShow);

      expect(result).toContain('every transcript paragraph that has one');
    });
  });

  describe('generateDeveloperResourcesSection', () => {
    const mockShow: Show = {
      title: 'Test Podcast',
      description: 'A test podcast',
      image: 'https://example.com/image.jpg',
      link: 'https://example.com'
    };

    const mockConfig: StarpodConfig = {
      blurb: 'Test blurb',
      description: 'Test description',
      hosts: [{ name: 'Host One', bio: 'Bio', img: 'host.jpg' }],
      platforms: {},
      rssFeed: 'https://example.com/rss.xml'
    };

    it('lists machine-readable endpoints by name', () => {
      const siteUrl = new URL('https://podcast.example.com');
      const result = generateDeveloperResourcesSection(
        mockShow,
        mockConfig,
        siteUrl
      );

      expect(result).toContain('## Developer Resources');
      expect(result).toContain('Test Podcast API');
      expect(result).toContain('https://podcast.example.com/openapi.json');
      expect(result).toContain(
        'https://podcast.example.com/api/episodes/search.json'
      );
      expect(result).toContain('https://podcast.example.com/sitemap-index.xml');
      expect(result).toContain('https://example.com/rss.xml');
    });
  });

  describe('generateEpisodeMarkdown', () => {
    const mockShow: Show = {
      title: 'Test Podcast',
      description: 'A test podcast',
      image: 'https://example.com/image.jpg',
      link: 'https://example.com'
    };

    const people = [credit('Host One', true), credit('Host Two', true)];
    const withGuests = (...names: Array<string>) => [
      ...people,
      ...names.map((name) => credit(name, false))
    ];

    const mockEpisode: Episode = {
      id: 'ep1',
      title: 'Test Episode',
      published: new Date('2024-01-15T12:00:00Z').getTime(),
      description: 'Episode description',
      duration: 3661,
      content: '<p>Episode HTML content</p>',
      episodeSlug: 'test-episode',
      episodeNumber: '42',
      audio: { src: 'https://example.com/ep.mp3', type: 'audio/mpeg' }
    };
    const record: EpisodeRecord = { episode: mockEpisode, people, transcript: null };

    it('generates episode markdown with all metadata', () => {
      const result = generateEpisodeMarkdown(record, mockShow);

      expect(result).toContain('# Episode 42: Test Episode');
      expect(result).toContain('**Show**: Test Podcast');
      expect(result).toContain('**Published**:');
      expect(result).toContain('2024');
      expect(result).toContain('**Duration**: 1:01:01');
      expect(result).toContain('**Episode Number**: 42');
    });

    describe('with a citation', () => {
      const page = 'https://podcast.example.com/test-episode';
      const cite = {
        page,
        personUrl: (id: string) =>
          id === 'Host One' ? 'https://podcast.example.com/people/host-one' : undefined,
        chapters: {
          chapters: [
            { start: 0, title: 'Cold open' },
            { start: 754, title: 'The main thing' }
          ],
          notes: '<p>Notes without the chapter list</p>'
        }
      };

      it('names the episode page a quote should credit', () => {
        expect(generateEpisodeMarkdown(record, mockShow, cite)).toContain(
          `**Episode page**: ${page}`
        );
      });

      it('links each person who has a page', () => {
        expect(generateEpisodeMarkdown(record, mockShow, cite)).toContain(
          '## Hosts\n\n[Host One](https://podcast.example.com/people/host-one), Host Two\n'
        );
      });

      it('lists the chapters, each linked to its moment', () => {
        const result = generateEpisodeMarkdown(record, mockShow, cite);

        expect(result).toContain(`- [0:00](${page}?t=0) Cold open\n`);
        expect(result).toContain(`- [12:34](${page}?t=754) The main thing\n`);
        expect(result).toContain('Notes without the chapter list');
      });

      it('times the transcript and says how to cite a line of it', () => {
        const transcript = transcriptOf('[00:00:05] One\n\n[00:02:00] Two');
        const result = generateEpisodeMarkdown({ ...record, transcript }, mockShow, cite);

        expect(result).toContain(`${page}?t=`);
        expect(result).toContain(`[00:00:05](${page}?t=5) One`);
        expect(result).toContain(`[00:02:00](${page}?t=120) Two`);
        expect(result).toContain(
          'Each paragraph names the `[HH:MM:SS]` it is spoken at.'
        );
      });

      it('promises a time on no paragraph of a transcript that has none', () => {
        const transcript = transcriptOf('One thing.\n\nAnother thing.');
        const result = generateEpisodeMarkdown({ ...record, transcript }, mockShow, cite);

        expect(result).toContain('## Transcript\n\nOne thing.\n\nAnother thing.\n');
        expect(result).not.toContain('HH:MM:SS');
      });

      it('promises a time on some paragraphs when only some have one', () => {
        const transcript = transcriptOf('[00:00:05] One\n\nTwo, said later.');
        const result = generateEpisodeMarkdown({ ...record, transcript }, mockShow, cite);

        expect(result).toContain(
          'Some paragraphs name the `[HH:MM:SS]` they are spoken at.'
        );
      });

      it('has no chapters section when the episode has none', () => {
        const result = generateEpisodeMarkdown(record, mockShow, {
          page,
          chapters: { chapters: [], notes: mockEpisode.content }
        });

        expect(result).not.toContain('## Chapters');
      });
    });

    it('takes no record that leaves out its people', () => {
      // @ts-expect-error A page can't forget who is on the episode.
      const forgetful: EpisodeRecord = { episode: mockEpisode, transcript: null };

      expect(forgetful).not.toHaveProperty('people');
    });

    it('includes host names', () => {
      const result = generateEpisodeMarkdown(record, mockShow);

      expect(result).toContain('## Hosts');
      expect(result).toContain('Host One, Host Two');
    });

    it('has no hosts section when the episode names none', () => {
      const guest = { ...record, people: [credit('Casey Archer', false)] };
      const result = generateEpisodeMarkdown(guest, mockShow);

      expect(result).not.toContain('## Hosts');
      expect(result).toContain('**Episode Number**: 42\n\n## Guests\n\n- Casey Archer\n');
    });

    it('converts HTML content to markdown', () => {
      const result = generateEpisodeMarkdown(record, mockShow);

      expect(result).toContain('## Description');
      expect(result).not.toContain('<p>');
      expect(result).toContain('Episode HTML content');
    });

    it('includes audio link', () => {
      const result = generateEpisodeMarkdown(record, mockShow);

      expect(result).toContain('## Audio');
      expect(result).toContain('https://example.com/ep.mp3');
    });

    it('includes transcript when provided', () => {
      const transcript = transcriptOf('**Speaker:** This is a transcript');
      const result = generateEpisodeMarkdown({ ...record, transcript }, mockShow);

      expect(result).toContain('## Transcript');
      expect(result).toContain('This is a transcript');
    });

    it('shows not available message when no transcript', () => {
      const result = generateEpisodeMarkdown(record, mockShow);

      expect(result).toContain('## Transcript');
      expect(result).toContain('Transcript not available');
    });

    it('lists the guests', () => {
      const result = generateEpisodeMarkdown(
        { ...record, people: withGuests('Casey Archer', 'Devon\n  Ray') },
        mockShow
      );

      expect(result).toContain('## Guests\n\n- Casey Archer\n- Devon Ray\n');
    });

    it('writes each guest as one line of literal text', () => {
      const result = generateEpisodeMarkdown(
        { ...record, people: withGuests('# Sam *the* [Dev](x)', '1. Pat_Lee', '- Kim <b>') },
        mockShow
      );

      expect(result).toContain(
        '## Guests\n\n- \\# Sam \\*the\\* \\[Dev\\]\\(x\\)\n- 1\\. Pat\\_Lee\n- \\- Kim \\<b\\>\n'
      );
    });

    it('has no guests section without guests', () => {
      const result = generateEpisodeMarkdown(record, mockShow);

      expect(result).not.toContain('## Guests');
    });

    it('calls a bonus a bonus episode', () => {
      const result = generateEpisodeMarkdown(
        { ...record, episode: { ...mockEpisode, episodeNumber: 'Bonus' } },
        mockShow
      );

      expect(result).toContain('# Bonus episode: Test Episode');
    });

    it('gives an unnumbered episode its title and no number', () => {
      const result = generateEpisodeMarkdown(
        { ...record, episode: { ...mockEpisode, episodeNumber: undefined } },
        mockShow
      );

      expect(result).toMatch(/^# Test Episode\n/);
      expect(result).toContain('**Duration**: 1:01:01\n\n## Hosts');
      expect(result).not.toContain('Episode Number');
    });
  });

  describe('generateEpisodesIndex', () => {
    const mockShow: Show = {
      title: 'Test Podcast',
      description: 'A test podcast',
      image: 'https://example.com/image.jpg',
      link: 'https://example.com'
    };

    const mockEpisodes: Episode[] = [
      {
        id: 'ep1',
        title: 'Episode 1',
        published: Date.now(),
        description: 'First episode',
        duration: 3600,
        content: 'Content 1',
        episodeSlug: 'episode-1',
        episodeNumber: '1',
        audio: { src: 'https://example.com/ep1.mp3', type: 'audio/mpeg' }
      },
      {
        id: 'ep2',
        title: 'Episode 2',
        published: Date.now() - 86400000,
        description: 'Second episode',
        duration: 1800,
        content: 'Content 2',
        episodeSlug: 'episode-2',
        episodeNumber: '2',
        audio: { src: 'https://example.com/ep2.mp3', type: 'audio/mpeg' }
      }
    ];

    it('generates index with episode count', () => {
      const result = generateEpisodesIndex(mockShow, mockEpisodes);

      expect(result).toContain('# Test Podcast - Episodes');
      expect(result).toContain('2 episodes');
    });

    it('lists all episodes with metadata', () => {
      const result = generateEpisodesIndex(mockShow, mockEpisodes);

      expect(result).toContain('## Episode 1: Episode 1');
      expect(result).toContain('## Episode 2: Episode 2');
      expect(result).toContain('**Published**:');
      expect(result).toContain('**Duration**:');
      expect(result).toContain('**Description**:');
    });

    it('includes links to episode markdown and audio', () => {
      const result = generateEpisodesIndex(mockShow, mockEpisodes);

      expect(result).toContain('episode-1.html.md');
      expect(result).toContain('episode-2.html.md');
      expect(result).toContain('https://example.com/ep1.mp3');
      expect(result).toContain('https://example.com/ep2.mp3');
    });

    it('uses site URL when provided', () => {
      const siteUrl = new URL('https://podcast.example.com');
      const result = generateEpisodesIndex(mockShow, mockEpisodes, siteUrl);

      expect(result).toContain('https://podcast.example.com');
    });
  });

  describe('generateForLlmsMarkdown', () => {
    const mockShow: Show = {
      title: 'Test Podcast',
      description: 'A test podcast',
      image: 'https://example.com/image.jpg',
      link: 'https://example.com'
    };

    const mockConfig: StarpodConfig = {
      blurb: 'Test blurb',
      description: 'Test description',
      hosts: [
        {
          name: 'Host One',
          bio: 'Bio one',
          img: 'host1.jpg',
          github: 'https://github.com/host1',
          twitter: 'https://twitter.com/host1',
          website: 'https://host1.com'
        }
      ],
      platforms: {
        apple: 'https://apple.com/podcast'
      },
      rssFeed: 'https://example.com/rss.xml'
    };

    const mockEpisodes: Episode[] = [
      {
        id: 'ep1',
        title: 'Episode 1',
        published: Date.now(),
        description: 'First episode',
        duration: 3600,
        content: 'Content',
        episodeSlug: 'episode-1',
        episodeNumber: '1',
        audio: { src: 'https://example.com/ep1.mp3', type: 'audio/mpeg' }
      }
    ];

    it('generates comprehensive for-llms page', () => {
      const result = generateForLlmsMarkdown(
        mockShow,
        mockEpisodes,
        mockConfig,
        undefined,
        1
      );

      expect(result).toContain('# Test Podcast - Guide for AI Assistants');
      expect(result).toContain('## Podcast Overview');
      expect(result).toContain('## Hosts');
      expect(result).toContain('## Episode Information');
      expect(result).toContain('## Recent Episodes');
      expect(result).toContain('## Transcript Availability');
      expect(result).toContain('## How to Listen');
      expect(result).toContain('## RSS Feed');
    });

    it('says how to cite in the same words as llms.txt', () => {
      const section = generateHowToCiteSection(mockShow, undefined);

      expect(
        generateForLlmsMarkdown(mockShow, mockEpisodes, mockConfig, undefined, 1)
      ).toContain(section);
    });

    it('offers no transcript to read when the show has none', () => {
      const result = generateForLlmsMarkdown(
        mockShow,
        mockEpisodes,
        mockConfig,
        undefined,
        0
      );

      expect(result).toContain('No episode has a transcript yet.');
      expect(result).not.toContain('Each one is in');
    });

    it('includes host information with all links', () => {
      const result = generateForLlmsMarkdown(
        mockShow,
        mockEpisodes,
        mockConfig,
        undefined,
        1
      );

      expect(result).toContain('### Host One');
      expect(result).toContain('Bio one');
      expect(result).toContain('https://github.com/host1');
      expect(result).toContain('https://twitter.com/host1');
      expect(result).toContain('https://host1.com');
    });

    it('calculates episode statistics', () => {
      const result = generateForLlmsMarkdown(
        mockShow,
        mockEpisodes,
        mockConfig,
        undefined,
        1
      );

      expect(result).toContain('**Total Episodes**: 1');
      expect(result).toContain('**Average Episode Duration**:');
    });

    it('says how many episodes really have a transcript', () => {
      const coverage = (count: number) =>
        generateForLlmsMarkdown(mockShow, mockEpisodes, mockConfig, undefined, count);

      expect(coverage(1)).toContain('The one episode has a transcript.');
      expect(coverage(0)).toContain('No episode has a transcript yet.');
      expect(coverage(1)).not.toContain('many episodes');
    });

    it('says how to cite the show', () => {
      const result = generateForLlmsMarkdown(
        mockShow,
        mockEpisodes,
        mockConfig,
        undefined,
        1
      );

      expect(result).toContain('## How to Cite');
      expect(result).toContain('?t=754');
    });

    it('gives a publishing frequency only where the dates have one', () => {
      const frequency = (...days: Array<string>) =>
        generateForLlmsMarkdown(
          mockShow,
          days.map((day) => ({ ...mockEpisodes[0]!, published: Date.parse(day) })),
          mockConfig,
          undefined,
          0
        ).match(/Frequency\*\*: (.*)/)?.[1];

      expect(frequency('2024-01-01', '2024-01-01')).toBeUndefined();
      expect(frequency('2024-01-15', '2024-01-08', '2024-01-01')).toBe(
        'Approximately 1.5 episodes per week'
      );
      // Some feeds list the oldest first.
      expect(frequency('2024-01-01', '2024-01-15')).toBe('Approximately 1.0 episodes per week');
    });
  });

  describe('generateAboutMarkdown', () => {
    const mockShow: Show = {
      title: 'Test Podcast',
      description: 'A test podcast',
      image: 'https://example.com/image.jpg',
      link: 'https://example.com'
    };

    const mockConfig: StarpodConfig = {
      blurb: 'Test blurb',
      description: 'Test description',
      hosts: [
        {
          name: 'Host One',
          bio: 'Bio one',
          img: 'host1.jpg',
          twitter: 'https://twitter.com/host1'
        }
      ],
      platforms: {
        spotify: 'https://spotify.com/show'
      },
      rssFeed: 'https://example.com/rss.xml'
    };

    it('generates about page with show info', () => {
      const result = generateAboutMarkdown(mockShow, mockConfig);

      expect(result).toContain('# About Test Podcast');
      expect(result).toContain('Test description');
    });

    it('includes host information', () => {
      const result = generateAboutMarkdown(mockShow, mockConfig);

      expect(result).toContain('## Meet the Hosts');
      expect(result).toContain('### Host One');
      expect(result).toContain('Bio one');
      expect(result).toContain('https://twitter.com/host1');
    });

    it('includes platform links', () => {
      const result = generateAboutMarkdown(mockShow, mockConfig);

      expect(result).toContain('## Listen to the Show');
      expect(result).toContain('https://spotify.com/show');
    });
  });

  describe('generateHomeMarkdown', () => {
    const mockShow: Show = {
      title: 'Test Podcast',
      description: 'A test podcast',
      image: 'https://example.com/image.jpg',
      link: 'https://example.com'
    };

    const mockConfig: StarpodConfig = {
      blurb: 'Test blurb',
      description: 'Test description',
      hosts: [{ name: 'Host One', bio: 'Bio', img: 'host.jpg' }],
      platforms: {
        spotify: 'https://spotify.com/show'
      },
      rssFeed: 'https://example.com/rss.xml'
    };

    const mockEpisodes: Episode[] = [
      {
        id: 'ep1',
        title: 'Episode 1',
        published: Date.now(),
        description: 'First episode',
        duration: 3600,
        content: 'Content',
        episodeSlug: 'episode-1',
        episodeNumber: '1',
        audio: { src: 'https://example.com/ep1.mp3', type: 'audio/mpeg' }
      }
    ];

    it('generates homepage markdown with show overview and episodes', () => {
      const siteUrl = new URL('https://podcast.example.com');
      const result = generateHomeMarkdown(
        mockShow,
        mockEpisodes,
        mockConfig,
        siteUrl
      );

      expect(result).toContain('# Test Podcast');
      expect(result).toContain('> Test blurb');
      expect(result).toContain('## Latest Episodes');
      expect(result).toContain('https://podcast.example.com/episode-1.html.md');
      expect(result).toContain('## Explore');
      expect(result).toContain('/episodes-index.html.md');
      expect(result).toContain('/openapi.json');
      expect(result).toContain('## Listen');
      expect(result).toContain('https://spotify.com/show');
    });
  });

  describe('generateContactMarkdown', () => {
    const mockShow: Show = {
      title: 'Test Podcast',
      description: 'A test podcast',
      image: 'https://example.com/image.jpg',
      link: 'https://example.com'
    };

    const mockConfig: StarpodConfig = {
      blurb: 'Test blurb',
      description: 'Test description',
      hosts: [
        {
          name: 'Host One',
          bio: 'Bio',
          img: 'host.jpg',
          twitter: 'https://twitter.com/host1',
          github: 'https://github.com/host1',
          website: 'https://host1.com'
        }
      ],
      platforms: {
        apple: 'https://apple.com/podcast'
      },
      rssFeed: 'https://example.com/rss.xml'
    };

    it('points at the contact form and API endpoint', () => {
      const siteUrl = new URL('https://podcast.example.com');
      const result = generateContactMarkdown(mockShow, mockConfig, siteUrl);

      expect(result).toContain('# Contact Test Podcast');
      expect(result).toContain('https://podcast.example.com/contact');
      expect(result).toContain('/api/contact');
      expect(result).toContain('`name`');
    });

    it('includes host links and platforms', () => {
      const result = generateContactMarkdown(mockShow, mockConfig);

      expect(result).toContain('### Host One');
      expect(result).toContain('https://twitter.com/host1');
      expect(result).toContain('https://github.com/host1');
      expect(result).toContain('https://apple.com/podcast');
    });
  });

  describe('generateLlmsFullTxt', () => {
    const show: Show = {
      title: 'Test Podcast',
      description: 'A test podcast description',
      image: 'https://example.com/image.jpg',
      link: 'https://example.com'
    };
    const config: StarpodConfig = {
      blurb: 'Test blurb',
      description: 'Test description',
      hosts: [{ name: 'Host One', bio: 'Bio', img: 'host.jpg' }],
      platforms: {},
      rssFeed: 'https://example.com/rss.xml'
    };
    const episode = (number: string, published: string): Episode => ({
      id: `ep${number}`,
      title: `Title ${number}`,
      published: new Date(published).getTime(),
      description: `Description ${number}`,
      duration: 600,
      content: `<p>Show notes ${number}</p>`,
      episodeSlug: `episode-${number}`,
      episodeNumber: number,
      audio: { src: `https://example.com/${number}.mp3`, type: 'audio/mpeg' }
    });
    const records: Array<EpisodeRecord> = [
      {
        episode: episode('2', '2024-02-01T12:00:00Z'),
        people: [credit('Guest Host', true), credit('Grace Hopper', false)],
        transcript: transcriptOf('Words said.')
      },
      { episode: episode('1', '2024-01-01T12:00:00Z'), people: [], transcript: null }
    ];
    const site = new URL('https://podcast.example.com');
    const result = generateLlmsFullTxt(show, records, config, site);

    it("links each person to their page and each episode to its own", () => {
      const linked = generateLlmsFullTxt(show, records, config, site, (id) =>
        id === 'Grace Hopper' ? 'https://podcast.example.com/people/grace-hopper' : undefined
      );

      expect(linked).toContain(
        '- [Grace Hopper](https://podcast.example.com/people/grace-hopper)'
      );
      expect(linked).toContain('**Episode page**: https://podcast.example.com/episode-2');
      // Someone with no page of their own stays a plain name.
      expect(linked).toContain('## Hosts\n\nGuest Host\n');
    });

    it('starts with the llms.txt header and no recent-episodes list', () => {
      expect(result.startsWith(generateLlmsTxt(show, [], config, site))).toBe(
        true
      );
      expect(result).not.toContain('## Recent Episodes');
    });

    it('includes every episode markdown twin in the order given', () => {
      for (const record of records) {
        const twin = generateEpisodeMarkdown(record, show, {
          page: `${site.origin}/${record.episode.episodeSlug}`
        });
        expect(result).toContain(
          twin.slice(0, twin.lastIndexOf('## Transcript'))
        );
      }
      expect(result.indexOf('# Episode 2: Title 2')).toBeLessThan(
        result.indexOf('# Episode 1: Title 1')
      );
      expect(result).toContain('Show notes 1');
    });

    it("names each episode's own people", () => {
      expect(result).toContain('## Hosts\n\nGuest Host\n\n## Guests\n\n- Grace Hopper\n');
    });

    it('links transcripts instead of including them', () => {
      expect(result).toContain(
        '[Full transcript](https://podcast.example.com/episode-2.html.md)'
      );
      expect(result).not.toContain('episode-1.html.md)');
      expect(result).not.toContain('Words said.');
      expect(result.match(/Transcript not available/g)).toHaveLength(1);
    });

    it('is linked from llms.txt', () => {
      expect(generateLlmsTxt(show, [], config, site)).toContain(
        '(https://podcast.example.com/llms-full.txt)'
      );
    });
  });
});
