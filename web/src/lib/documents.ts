// Links to documents (/documents/<id>) in Markdown bodies: which URLs count, and the titles to show.

import { supabase } from "./supabase";

const DOCUMENT_PATH_RE = /^\/documents\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i;

function parseUrl(url: string): URL | null {
  try {
    return new URL(url, window.location.origin);
  } catch {
    return null;
  }
}

// The document a pasted link points to: its text is the URL itself, and the URL is /documents/<uuid>
// of this app (absolute or path only). null for anything else, including a link with its own text.
export function pastedDocumentId(href: string | undefined, text: unknown): string | null {
  if (!href || typeof text !== "string") return null;
  const url = parseUrl(href);
  if (!url || url.origin !== window.location.origin) return null;
  const id = DOCUMENT_PATH_RE.exec(url.pathname)?.[1];
  // Compared as URLs, since href is percent-encoded and the text is not. The text must look like a URL
  // first: parseUrl would also take plain words as a path.
  if (!id || !/^(https?:\/\/|\/)/i.test(text) || parseUrl(text)?.href !== url.href) return null;
  return id.toLowerCase();
}

// Short, so a title changed by someone else shows up the next time a body is opened.
const TITLE_TTL_MS = 30 * 1000;

// title null = missing or not readable (not told apart).
let cache = new Map<string, { title: string | null; expiresAt: number }>();

// undefined = not cached.
export function cachedDocumentTitle(id: string): string | null | undefined {
  const entry = cache.get(id);
  return entry && entry.expiresAt > Date.now() ? entry.title : undefined;
}

// Called after a document is saved or deleted. Drops everything, since a delete takes the documents
// below it too. A new map also keeps a request already under way from putting an old title back.
export function forgetDocumentTitles(): void {
  cache = new Map();
}

async function fetchTitles(ids: string[]): Promise<Map<string, string>> {
  const target = cache;
  const { data, error } = await supabase.from("documents").select("id, title").in("id", ids);
  if (error) throw error;
  const titles = new Map((data ?? []).map((d) => [d.id as string, d.title as string]));
  const expiresAt = Date.now() + TITLE_TTL_MS;
  for (const id of ids) target.set(id, { title: titles.get(id) ?? null, expiresAt });
  return titles;
}

// Requests made in the same tick are fetched with one query (as AttachmentImage does).
let queue: { id: string; resolve: (title: string | null) => void }[] = [];

// The title, or null when it is missing, not readable, or could not be fetched.
export function requestDocumentTitle(id: string): Promise<string | null> {
  const cached = cachedDocumentTitle(id);
  if (cached !== undefined) return Promise.resolve(cached);
  return new Promise((resolve) => {
    queue.push({ id, resolve });
    if (queue.length > 1) return;
    setTimeout(() => {
      const batch = queue;
      queue = [];
      fetchTitles([...new Set(batch.map((r) => r.id))]).then(
        (titles) => batch.forEach((r) => r.resolve(titles.get(r.id) ?? null)),
        () => batch.forEach((r) => r.resolve(null)),
      );
    }, 0);
  });
}
