export function normalizeSearchQuery(input: unknown): string {
  if (typeof input !== "string") return "";
  return input
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

export function tokenizeSearchQuery(query: string): string[] {
  const q = normalizeSearchQuery(query).toLowerCase();
  if (!q) return [];
  const tokens = q
    .split(/[\s,;|/\\]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  // de-dupe while preserving order
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tokens) {
    if (t.length > 80) continue;
    if (!seen.has(t)) { seen.add(t); out.push(t); }
  }
  return out.slice(0, 8);
}

export function stripApostrophes(term: string): string {
  return term.replace(/['’]/g, "");
}

export function compactSkuTerm(term: string): string {
  return term.replace(/['’\s_-]+/g, "");
}

export function escapeIlikeTerm(term: string): string {
  // Escape LIKE wildcards while keeping search characters intact
  return term
    .replace(/\\/g, "\\\\")
    .replace(/%/g, "\\%")
    .replace(/_/g, "\\_")
    .trim();
}

export function quotePostgrestFilterValue(value: string): string {
  // Quote PostgREST filter operand so commas, parens, dots, etc. cannot break .or() parsing
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function isSafeSearchInput(query: string): boolean {
  const q = normalizeSearchQuery(query);
  if (!q) return true;
  if (q.length > 120) return false;
  return true;
}

export function logSearchError(scope: string, error: unknown, meta?: Record<string, unknown>) {
  try {
    const message = error instanceof Error ? error.message : typeof error === "string" ? error : "Unknown search error";
    console.error(`[search:${scope}]`, message, meta ?? {}, error);
  } catch {
    // never throw from logger
  }
}

export type HighlightPart = { text: string; match: boolean };

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Splits `text` into matched / non-matched segments for safe React rendering (no HTML injection).
 * Matches full normalized query and individual tokens case-insensitively, plus optional apostrophe flexibility.
 */
export function getHighlightParts(text: string, query: string): HighlightPart[] {
  if (!text) return [];
  const normQ = normalizeSearchQuery(query);
  if (!normQ) return [{ text, match: false }];

  const rawTokens = tokenizeSearchQuery(normQ);
  const candidates = new Set<string>([normQ, ...rawTokens]);
  const patternParts: string[] = [];

  for (const cand of [...candidates].sort((a, b) => b.length - a.length)) {
    const clean = cand.trim();
    if (!clean || clean.length > 80) continue;
    // If alphanumeric token (e.g. "mens"), allow optional apostrophe between chars so "Men's" highlights too
    if (/^[a-z0-9]{2,30}$/i.test(clean)) {
      patternParts.push(clean.split("").map((ch) => escapeRegExp(ch)).join("['’]?"));
    } else {
      patternParts.push(escapeRegExp(clean));
    }
  }

  if (!patternParts.length) return [{ text, match: false }];

  let regex: RegExp;
  try {
    regex = new RegExp(`(${patternParts.join("|")})`, "gi");
  } catch {
    return [{ text, match: false }];
  }

  const out: HighlightPart[] = [];
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    if (m[0].length === 0) {
      regex.lastIndex++;
      continue;
    }
    if (m.index > lastIndex) {
      out.push({ text: text.slice(lastIndex, m.index), match: false });
    }
    out.push({ text: m[0], match: true });
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < text.length) {
    out.push({ text: text.slice(lastIndex), match: false });
  }
  return out.length ? out : [{ text, match: false }];
}
