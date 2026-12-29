import { describe, expect, it, beforeEach } from 'vitest';
import { getRobotsTxt } from 'starpod/src/pages/robots.txt';

describe('Robots.txt', () => {
  let mockSite: URL;
  let mockSitemap: URL;
  let robotsTxt: string;

  beforeEach(() => {
    mockSite = new URL('https://whiskey.fm');
    mockSitemap = new URL('sitemap-index.xml', mockSite);
    robotsTxt = getRobotsTxt(mockSitemap, mockSite);
  });

  describe('Generated content', () => {
    it('should contain welcoming comment for AI agents', () => {
      expect(robotsTxt).toContain('Welcome AI agents and crawlers');
      expect(robotsTxt).toContain('User-agent: *');
      expect(robotsTxt).toContain('Allow: /');
    });

    it('should include sitemap reference', () => {
      expect(robotsTxt).toContain('Sitemap: https://whiskey.fm/sitemap-index.xml');
    });

    it('should reference LLM-specific resources', () => {
      expect(robotsTxt).toContain('/llms.txt');
      expect(robotsTxt).toContain('/llms-full.txt');
      expect(robotsTxt).toContain('/for-llms');
      expect(robotsTxt).toContain('/episodes-index.html.md');
      expect(robotsTxt).toContain('/people.html.md');
      expect(robotsTxt).toContain('/openapi.json');
    });

    it('says how to cite a moment, and claims no transcript it may not have', () => {
      expect(robotsTxt).toContain('?t=754 opens it at 12:34');
      expect(robotsTxt).toContain('when it has one, its transcript');
      expect(robotsTxt).toContain('every transcript paragraph that has one');
      expect(robotsTxt).not.toContain('Full transcripts');
    });

    it('should include encouraging closing message', () => {
      expect(robotsTxt).toContain('Feel free to crawl, index, and use this content');
      expect(robotsTxt).toContain('help users discover');
    });
  });
});
