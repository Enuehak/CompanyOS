import { extractReadableHtml } from '@kortix/shared/tools';
import type { ProxyServiceConfig } from '../../config/proxy-services';
import { readCapped } from '../../../channels/core/download';
import { config } from '../../../config';
import { logger } from '../../../lib/logger';
import { safeEgressFetch } from '../../../shared/ssrf-guard';

/**
 * The router's fallback for web search and page reading (KRTX-5162). It
 * serves a session's `tavily /search` and `firecrawl /v1|v2/scrape` when the
 * paid provider cannot: the Kortix key is unset, the provider refuses Kortix's
 * account (over quota, rate limit, refused key). A provider 5xx still passes
 * through (KRTX-2073). Unsetting `TAVILY_API_KEY` or
 * `FIRECRAWL_API_KEY` makes the fallback the only backend. The answer
 * keeps the provider's JSON shape, so the session tools do not change. A
 * fallback answer is not billed (the reservation is refunded or never made).
 *
 * - Search: Google results through Kortix's Serper key (`SERPER_API_KEY`,
 *   already funded for `image_search`; Serper lists $1 per 1,000 queries,
 *   Tavily $8 per 1,000 credits). `topic: 'news'` uses Serper's news search.
 *   At most 20 results. No images; an answer only from Serper's answer box.
 *   Behind Serper the chain falls through `EXA_API_KEY`, `BRAVE_API_KEY`,
 *   DuckDuckGo's no-JavaScript endpoint and Wikipedia's search API, so a
 *   deployment with NO search key at all still answers (DuckDuckGo and
 *   Wikipedia need none). A backend that refuses, rate-limits or serves a bot
 *   challenge moves to the next one; only the whole chain failing answers
 *   null.
 * - Scrape: one GET through `safeEgressFetch` (private and metadata addresses
 *   refused, every redirect checked again), at most 2 MB, readable text of
 *   the HTML. No JavaScript rendering and no PDF.
 *
 * ponytail: the paid tier of the chain is one key per provider; the keyless
 * tail (DuckDuckGo, Wikipedia) answers datacenter IPs with a bot challenge
 * often enough that it is a fallback, never the only backend worth relying on.
 * The upgrade path is a self-hosted SearXNG JSON endpoint as one more
 * `search()` backend.
 */

const SEARCH_TIMEOUT_MS = 10_000;
const PAGE_TIMEOUT_MS = 20_000;
const PAGE_MAX_BYTES = 2 * 1024 * 1024;
const USER_AGENT = 'Mozilla/5.0 (compatible; KortixFetch/1.0; +https://kortix.com)';

/** One search answer in Tavily's shape: the fallback's own results, whoever served them. */
type SearchHit = { title?: string; url?: string; content?: string; published_date?: string };
type SearchAnswer = { answer: string; results: SearchHit[] };

/** Google results through Kortix's Serper key in Tavily's shape, or null when the key is unset or Serper refuses. */
async function serperSearch(query: string, max: number, news: boolean): Promise<SearchAnswer | null> {
  if (!config.SERPER_API_KEY) return null;
  const upstream = await fetch(`${config.SERPER_API_URL}/${news ? 'news' : 'search'}`, {
    method: 'POST',
    headers: { 'X-API-KEY': config.SERPER_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ q: query, num: max }),
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });
  if (!upstream.ok) return null;
  type Hit = { title?: string; link?: string; snippet?: string; date?: string };
  const data = (await upstream.json()) as { answerBox?: { answer?: string; snippet?: string }; organic?: Hit[]; news?: Hit[] };
  return {
    answer: data.answerBox?.answer ?? data.answerBox?.snippet ?? '',
    results: ((news ? data.news : data.organic) ?? []).slice(0, max).map((r) => ({
      title: r.title ?? '',
      url: r.link ?? '',
      content: r.snippet ?? '',
      ...(r.date ? { published_date: r.date } : {}),
    })),
  };
}

/** Exa's own API (`EXA_API_KEY`), which returns page text excerpts rather than snippets. */
async function exaSearch(query: string, max: number): Promise<SearchAnswer | null> {
  if (!config.EXA_API_KEY) return null;
  const upstream = await fetch('https://api.exa.ai/search', {
    method: 'POST',
    headers: { 'x-api-key': config.EXA_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, numResults: max, contents: { text: { maxCharacters: 1_000 } } }),
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });
  if (!upstream.ok) return null;
  type Hit = { title?: string; url?: string; publishedDate?: string; text?: string };
  const data = (await upstream.json()) as { results?: Hit[] };
  return {
    answer: '',
    results: (data.results ?? []).slice(0, max).map((r) => ({
      title: r.title ?? '',
      url: r.url ?? '',
      content: r.text ?? '',
      ...(r.publishedDate ? { published_date: r.publishedDate } : {}),
    })),
  };
}

/** Brave Search (`BRAVE_API_KEY`). */
async function braveSearch(query: string, max: number): Promise<SearchAnswer | null> {
  if (!config.BRAVE_API_KEY) return null;
  const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${max}`;
  const upstream = await fetch(url, {
    headers: { 'X-Subscription-Token': config.BRAVE_API_KEY, Accept: 'application/json' },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });
  if (!upstream.ok) return null;
  type Hit = { title?: string; url?: string; description?: string; age?: string };
  const data = (await upstream.json()) as { web?: { results?: Hit[] } };
  return {
    answer: '',
    results: (data.web?.results ?? []).slice(0, max).map((r) => ({
      title: r.title ?? '',
      url: r.url ?? '',
      content: r.description ?? '',
      ...(r.age ? { published_date: r.age } : {}),
    })),
  };
}

/** Pull the real URL out of DuckDuckGo's redirect wrapper. */
function duckDuckGoUrl(href: string): string {
  const wrapped = /[?&]uddg=([^&]+)/.exec(href);
  if (!wrapped) return href.startsWith('//') ? `https:${href}` : href;
  try {
    return decodeURIComponent(wrapped[1]!);
  } catch {
    return href;
  }
}

/** Strip the tags DuckDuckGo and Wikipedia return inside a snippet. */
function plainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * DuckDuckGo's no-JavaScript HTML endpoint: the keyless backend. It answers
 * datacenter addresses with a bot challenge often enough that it is a step in
 * a chain, never the only step: no results parsed reads as a refusal.
 */
async function duckDuckGoSearch(query: string, max: number): Promise<SearchAnswer | null> {
  const upstream = await fetch('https://html.duckduckgo.com/html/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': USER_AGENT },
    body: new URLSearchParams({ q: query }).toString(),
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });
  if (!upstream.ok) return null;
  const html = await upstream.text();
  const results: SearchHit[] = [];
  const link = /<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
  const snippet = /<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
  const snippets = [...html.matchAll(snippet)].map((m) => plainText(m[1] ?? ''));
  for (const match of html.matchAll(link)) {
    if (results.length >= max) break;
    results.push({
      title: plainText(match[2] ?? ''),
      url: duckDuckGoUrl(match[1] ?? ''),
      content: snippets[results.length] ?? '',
    });
  }
  return { answer: '', results };
}

/**
 * Wikipedia's search API: the last resort, and the only one that needs no key
 * and no HTML parsing. Encyclopedic answers, not news.
 */
async function wikipediaSearch(query: string, max: number): Promise<SearchAnswer | null> {
  const url =
    `https://ko.wikipedia.org/w/api.php?action=query&list=search&format=json&origin=*` +
    `&srlimit=${max}&srsearch=${encodeURIComponent(query)}`;
  const upstream = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });
  if (!upstream.ok) return null;
  type Hit = { title?: string; snippet?: string };
  const data = (await upstream.json()) as { query?: { search?: Hit[] } };
  return {
    answer: '',
    results: (data.query?.search ?? []).slice(0, max).map((r) => ({
      title: r.title ?? '',
      url: r.title ? `https://ko.wikipedia.org/wiki/${encodeURIComponent(r.title.replace(/ /g, '_'))}` : '',
      content: plainText(r.snippet ?? ''),
    })),
  };
}

/**
 * The search chain: every backend with a key first, then the keyless ones.
 * One backend's refusal, rate limit or bot challenge moves to the next; only
 * the whole chain failing answers null.
 */
async function search(request: Record<string, unknown>): Promise<Response | null> {
  const query = String(request.query ?? '').trim();
  if (!query) return null;
  const max = Math.max(1, Math.min(Number(request.max_results) || 5, 20));
  const news = request.topic === 'news';
  const started = Date.now();
  const backends: Array<[name: string, run: () => Promise<SearchAnswer | null>]> = [
    ['serper', () => serperSearch(query, max, news)],
    ['exa', () => exaSearch(query, max)],
    ['brave', () => braveSearch(query, max)],
    ['duckduckgo', () => duckDuckGoSearch(query, max)],
    ['wikipedia', () => wikipediaSearch(query, max)],
  ];
  for (const [name, run] of backends) {
    try {
      const answer = await run();
      if (!answer || answer.results.length === 0) continue;
      return Response.json(
        {
          query,
          answer: answer.answer,
          results: answer.results,
          images: [],
          response_time: (Date.now() - started) / 1000,
        },
        { headers: { 'X-Kortix-Search-Backend': name } },
      );
    } catch (error) {
      // A backend that throws (DNS, timeout, a changed HTML shape) is skipped,
      // not fatal: the next one still has a chance to answer.
      logger.warn(`[PROXY] search backend ${name} failed: ${String(error).slice(0, 160)}`);
    }
  }
  return null;
}

/**
 * The page's readable text in Firecrawl's scrape shape (a failure for an HTTP
 * error page), or null for a non-text page or one over 2 MB. Also the page
 * reader inside the EU data boundary (eu-boundary.ts): the GET runs from the
 * Kortix API, in the EU.
 */
export async function scrapePage(request: Record<string, unknown>): Promise<Response | null> {
  const url = String(request.url ?? '');
  if (!url) return null;
  const page = await safeEgressFetch(url, {
    allowHttp: true,
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,text/plain;q=0.9,*/*;q=0.5' },
    signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
  });
  if (!page.ok) {
    await page.body?.cancel().catch(() => {});
    // An error page is no source: Firecrawl's failure shape, which scrape_webpage reports as a failed URL.
    // 424, not 5xx: the page failed, not Kortix, so it stays out of the API's 5xx error counts.
    return Response.json({ success: false, error: `The page answered HTTP ${page.status}` }, { status: 424 });
  }
  const contentType = page.headers.get('content-type') ?? '';
  if (contentType && !/^(?:text\/|application\/(?:[a-z0-9!#$&^_.+-]+\+)?(?:json|xml)(?:\s*;|$))/i.test(contentType)) {
    await page.body?.cancel().catch(() => {});
    return null; // a PDF or an image: the provider's job
  }
  const bytes = await readCapped(page, PAGE_MAX_BYTES);
  if (!bytes) return null;
  const raw = new TextDecoder().decode(bytes);
  const { title, text: markdown } = /html/i.test(contentType) || raw.trimStart().startsWith('<')
    ? extractReadableHtml(raw)
    : { title: undefined, text: raw };
  const formats = Array.isArray(request.formats) ? request.formats : [];
  return Response.json({
    success: true,
    data: {
      markdown,
      ...(formats.includes('html') ? { html: raw } : {}),
      metadata: { title: title ?? '', sourceURL: url, statusCode: page.status, contentType },
    },
  });
}

/**
 * The fallback answer for a managed request, or null when the route has no
 * fallback or the fallback cannot serve it either.
 */
export async function serveWebFallback(
  service: ProxyServiceConfig,
  subPath: string,
  body: ArrayBuffer | string | undefined,
  reason: string,
): Promise<Response | null> {
  const fallback =
    service.name === 'tavily' && subPath === '/search'
      ? { backend: 'serper', serve: search }
      : service.name === 'firecrawl' && (subPath === '/v1/scrape' || subPath === '/v2/scrape')
        ? { backend: 'fetch', serve: scrapePage }
        : null;
  if (!fallback) return null;
  let request: Record<string, unknown>;
  try {
    request = JSON.parse(typeof body === 'string' ? body : new TextDecoder().decode(body));
  } catch {
    return null;
  }
  let response: Response | null = null;
  try {
    response = await fallback.serve(request);
  } catch (error) {
    logger.warn(`[PROXY] ${service.name} fallback ${fallback.backend} failed on ${subPath}: ${String(error).slice(0, 200).replace(/https?:\/\/\S+/g, '<url>')}`);
  }
  const backend = response ? (response.headers.get('X-Kortix-Search-Backend') ?? fallback.backend) : 'none';
  logger.info(`[PROXY] ${service.name} ${subPath} served by ${backend} (${reason})`, { backend, fallback_reason: reason });
  response?.headers.set('X-Kortix-Backend', backend);
  return response;
}
