import dns from 'node:dns/promises';
import net from 'node:net';

export interface FetchedLinkResult {
  url: string;
  finalUrl?: string;
  status: 'ok' | 'failed';
  title?: string;
  description?: string;
  content?: string;
  contentType?: string;
  reason?: string;
  cached?: boolean;
}

const MAX_URLS = 3;
const FETCH_TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 3;
const MAX_BODY_BYTES = 512 * 1024;
const MAX_TEXT_CHARS = 4000;
const LINK_CACHE_TTL_MS = 15 * 60 * 1000;
const LINK_CACHE_MAX_ENTRIES = 100;

const linkCache = new Map<string, { expiresAt: number; result: FetchedLinkResult }>();

export function clearLinkCache(): void {
  linkCache.clear();
}

const URL_REGEX = /https?:\/\/[^\s<>"'`]+/gi;

function stripTrailingPunctuation(raw: string): string {
  let result = raw.trim();
  while (result.length > 0 && /[.,;:!?\]}>"']$/.test(result)) {
    result = result.slice(0, -1);
  }
  while (result.endsWith(')') && (result.match(/\(/g)?.length ?? 0) < (result.match(/\)/g)?.length ?? 0)) {
    result = result.slice(0, -1);
  }
  return result;
}

export function extractUrlsFromText(text: string): string[] {
  const matches = text.match(URL_REGEX) ?? [];
  const seen = new Set<string>();
  const urls: string[] = [];

  for (const match of matches) {
    const cleaned = stripTrailingPunctuation(match);
    if (!cleaned || seen.has(cleaned)) continue;

    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      seen.add(cleaned);
      urls.push(cleaned);
      if (urls.length >= MAX_URLS) break;
    } catch {
      // Ignore malformed URLs.
    }
  }

  return urls;
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }

  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateIp(address: string): boolean {
  const normalized = address.replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();

  if (net.isIPv4(normalized)) {
    return isPrivateIpv4(normalized);
  }

  if (net.isIPv6(normalized)) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // fc00::/7 ULA
    if (/^fe[89ab][0-9a-f]:/i.test(normalized) || /^fe[89ab][0-9a-f]$/i.test(normalized)) {
      return true; // fe80::/10 link-local
    }
    const v4Mapped = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (v4Mapped) {
      return isPrivateIpv4(v4Mapped[1]);
    }
    return false;
  }

  return true;
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Hanya URL http dan https yang didukung');
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();

  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Host lokal atau internal tidak diizinkan');
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error('Alamat IP privat atau loopback tidak diizinkan');
    }
    return parsed;
  }

  const records = await dns.lookup(host, { all: true });
  if (records.length === 0) {
    throw new Error('Domain tidak dapat ditemukan');
  }

  for (const record of records) {
    if (isPrivateIp(record.address)) {
      throw new Error('Domain mengarah ke alamat IP privat atau internal');
    }
  }

  return parsed;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    });
}

function extractHtmlMetadata(html: string): { title?: string; description?: string; content: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch
    ? decodeHtmlEntities(titleMatch[1]).replace(/\s+/g, ' ').trim().slice(0, 200)
    : undefined;

  const metaMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["'][^>]*>/i) ??
    html.match(/<meta[^>]+content=["']([^"']*)["'][^>]*name=["']description["'][^>]*>/i);
  const description = metaMatch
    ? decodeHtmlEntities(metaMatch[1]).replace(/\s+/g, ' ').trim().slice(0, 400)
    : undefined;

  const stripped = html
    .replace(/<(script|style|noscript|svg|nav|footer)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|br)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const content = decodeHtmlEntities(stripped)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TEXT_CHARS);

  return { title: title || undefined, description: description || undefined, content };
}

async function readBodyLimited(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    return '';
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      const remaining = maxBytes - totalBytes;
      if (remaining <= 0) break;

      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        totalBytes += remaining;
        break;
      }

      chunks.push(value);
      totalBytes += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }

  return new TextDecoder('utf-8', { fatal: false }).decode(Buffer.concat(chunks, totalBytes));
}

async function fetchSingleLink(url: string): Promise<FetchedLinkResult> {
  const now = Date.now();
  const cachedEntry = linkCache.get(url);
  if (cachedEntry) {
    if (cachedEntry.expiresAt > now) {
      return { ...cachedEntry.result, cached: true };
    }
    linkCache.delete(url);
  }

  try {
    let currentUrl = (await assertSafePublicUrl(url)).toString();
    let response: Response | undefined;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      response = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: {
          'User-Agent': 'SekarinBot/1.0 (+https://sekarin.app)',
          Accept: 'text/html,application/xhtml+xml,text/plain,text/markdown,application/json,text/csv;q=0.9,*/*;q=0.1',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        await response.body?.cancel().catch(() => undefined);

        if (!location) {
          return { url, status: 'failed', reason: `Redirect tanpa Location (${response.status})` };
        }

        const nextUrl = new URL(location, currentUrl).toString();
        currentUrl = (await assertSafePublicUrl(nextUrl)).toString();
        continue;
      }

      break;
    }

    if (!response) {
      return { url, status: 'failed', reason: 'Tidak ada respons dari server' };
    }

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => undefined);
      return { url, status: 'failed', reason: 'Terlalu banyak redirect' };
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return { url, finalUrl: currentUrl, status: 'failed', reason: `HTTP ${response.status}` };
    }

    const rawContentType = (response.headers.get('content-type') ?? '').toLowerCase();
    const contentType = rawContentType.split(';')[0].trim();

    const isHtml = contentType === 'text/html' || contentType === 'application/xhtml+xml';
    const isPlainText =
      contentType.startsWith('text/') ||
      contentType === 'application/json' ||
      contentType === 'application/xml';

    if (!isHtml && !isPlainText) {
      await response.body?.cancel().catch(() => undefined);
      return {
        url,
        finalUrl: currentUrl,
        status: 'failed',
        contentType: contentType || undefined,
        reason: `Tipe konten tidak didukung (${contentType || 'unknown'})`,
      };
    }

    const rawText = await readBodyLimited(response, MAX_BODY_BYTES);

    if (isHtml) {
      const { title, description, content } = extractHtmlMetadata(rawText);
      if (!title && !description && !content) {
        return {
          url,
          finalUrl: currentUrl,
          status: 'failed',
          contentType,
          reason: 'Halaman tidak berisi teks yang dapat dibaca (mungkin membutuhkan login atau JavaScript penuh)',
        };
      }

      const result: FetchedLinkResult = {
        url,
        finalUrl: currentUrl,
        status: 'ok',
        title,
        description,
        content,
        contentType,
      };
      if (linkCache.size >= LINK_CACHE_MAX_ENTRIES) {
        const oldestKey = linkCache.keys().next().value;
        if (oldestKey) linkCache.delete(oldestKey);
      }
      linkCache.set(url, { expiresAt: Date.now() + LINK_CACHE_TTL_MS, result });
      return result;
    }

    const result: FetchedLinkResult = {
      url,
      finalUrl: currentUrl,
      status: 'ok',
      content: rawText.trim().slice(0, MAX_TEXT_CHARS),
      contentType,
    };
    if (linkCache.size >= LINK_CACHE_MAX_ENTRIES) {
      const oldestKey = linkCache.keys().next().value;
      if (oldestKey) linkCache.delete(oldestKey);
    }
    linkCache.set(url, { expiresAt: Date.now() + LINK_CACHE_TTL_MS, result });
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Gagal membuka URL';
    return { url, status: 'failed', reason: message };
  }
}

export async function fetchLinksContent(urls: string[]): Promise<FetchedLinkResult[]> {
  if (urls.length === 0) return [];
  return Promise.all(urls.slice(0, MAX_URLS).map(fetchSingleLink));
}
