import { describe, expect, test } from 'bun:test';

import { isNonPagePath, localizedPathname } from './routing';

describe('locale routing', () => {
  test('maps public paths onto the [locale] segment', () => {
    expect(localizedPathname('en', '/')).toBe('/en');
    expect(localizedPathname('de', '/pricing')).toBe('/de/pricing');
    expect(localizedPathname('en', '/de/workspaces')).toBe('/en/de/workspaces');
  });

  test('never rewrites Route Handlers, rewrite sources, files, or docs', () => {
    for (const path of [
      '/api/health',
      '/v1/accounts',
      '/scim/v2/Users',
      '/ingest/e',
      '/blog',
      '/blog/some-post',
      '/blog/rss.xml',
      '/blog/some-post.md',
      '/docs',
      '/docs/quickstart',
      '/mcp',
      '/mcp/server-card',
      '/markdown-negotiation',
      '/markdown/pricing.md',
      '/install',
      '/download/macos',
      '/download/cli/linux-x64',
      '/robots.txt',
      '/.well-known/api-catalog',
    ]) {
      expect(isNonPagePath(path)).toBe(true);
    }
    for (const path of [
      '/',
      '/pricing',
      '/download',
      '/logout',
      '/cli/authorize',
      '/workspaces',
      '/docsearch',
      '/blogroll',
    ]) {
      expect(isNonPagePath(path)).toBe(false);
    }
  });
});
