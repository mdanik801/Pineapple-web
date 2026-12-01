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

export type LocalSearchableItem = {
  id: string;
  name: string;
  slug: string;
  sku: string | null;
  brand: string | null;
  category: string | null;
  image: string | null;
  regular_price: number;
  sale_price: number | null;
  price: number;
};

export type IndexedLocalEntry<T extends LocalSearchableItem = LocalSearchableItem> = {
  item: T;
  nameL: string;
  nameNoApos: string;
  skuL: string;
  skuCompact: string;
  catL: string;
  catNoApos: string;
  brandL: string;
  brandNoApos: string;
};

export function indexLocalSuggestionItem<T extends LocalSearchableItem>(item: T): IndexedLocalEntry<T> {
  const nameL = (item.name || "").toLowerCase();
  const skuL = (item.sku || "").toLowerCase();
  const catL = (item.category || "").toLowerCase();
  const brandL = (item.brand || "").toLowerCase();
  return {
    item,
    nameL,
    nameNoApos: stripApostrophes(nameL),
    skuL,
    skuCompact: compactSkuTerm(skuL),
    catL,
    catNoApos: stripApostrophes(catL),
    brandL,
    brandNoApos: stripApostrophes(brandL),
  };
}

/**
 * Synchronous sub-millisecond client matcher over cached/bootstrapped products.
 * Mirrors PostgreSQL search scoring so local instant results closely match server ordering.
 */
export function matchLocalSuggestions<T extends LocalSearchableItem>(
  entries: Iterable<IndexedLocalEntry<T>>,
  query: string,
  limit = 8,
  categoryFilterName?: string | null,
): T[] {
  const norm = normalizeSearchQuery(query).toLowerCase();
  if (!norm) return [];
  const tokens = tokenizeSearchQuery(norm);
  if (!tokens.length) return [];

  const normNoApos = stripApostrophes(norm);
  const normCompact = compactSkuTerm(norm);
  const catFilterL = categoryFilterName ? normalizeSearchQuery(categoryFilterName).toLowerCase() : "";
  const catFilterNoApos = catFilterL ? stripApostrophes(catFilterL) : "";

  const tokenSpecs = tokens.map((tok) => ({
    tok,
    noApos: stripApostrophes(tok),
    compact: compactSkuTerm(tok),
  }));

  const scored: { item: T; score: number }[] = [];

  for (const e of entries) {
    if (catFilterL) {
      const catMatch =
        e.catL.includes(catFilterL) ||
        (catFilterNoApos !== "" && e.catNoApos.includes(catFilterNoApos));
      if (!catMatch) continue;
    }

    let allMatch = true;
    let score = 0;

    for (const ts of tokenSpecs) {
      let tokMatched = false;

      if (e.skuL) {
        if (e.skuL === ts.tok) { score += 160; tokMatched = true; }
        else if (e.skuL.startsWith(ts.tok)) { score += 110; tokMatched = true; }
        else if (e.skuL.includes(ts.tok)) { score += 75; tokMatched = true; }
        else if (ts.compact && e.skuCompact.includes(ts.compact)) { score += 60; tokMatched = true; }
      }

      if (e.nameL === ts.tok || (ts.noApos && e.nameNoApos === ts.noApos)) {
        score += 130; tokMatched = true;
      } else if (e.nameL.startsWith(ts.tok) || (ts.noApos && e.nameNoApos.startsWith(ts.noApos))) {
        score += 85; tokMatched = true;
      } else if (e.nameL.includes(ts.tok) || (ts.noApos && e.nameNoApos.includes(ts.noApos))) {
        score += 50; tokMatched = true;
      }

      if (e.catL && (e.catL.includes(ts.tok) || (ts.noApos && e.catNoApos.includes(ts.noApos)))) {
        score += 40; tokMatched = true;
      }

      if (e.brandL && (e.brandL.includes(ts.tok) || (ts.noApos && e.brandNoApos.includes(ts.noApos)))) {
        score += 30; tokMatched = true;
      }

      if (!tokMatched) {
        allMatch = false;
        break;
      }
    }

    if (!allMatch) continue;

    // Full-phrase boosts
    if (e.skuL) {
      if (e.skuL === norm) score += 350;
      else if (normCompact && e.skuCompact === normCompact) score += 320;
      else if (e.skuL.startsWith(norm)) score += 210;
      else if (e.skuL.includes(norm)) score += 140;
      else if (normCompact && e.skuCompact.includes(normCompact)) score += 115;
    }
    if (e.nameL === norm || (normNoApos && e.nameNoApos === normNoApos)) score += 280;
    else if (e.nameL.startsWith(norm) || (normNoApos && e.nameNoApos.startsWith(normNoApos))) score += 170;
    else if (e.nameL.includes(norm) || (normNoApos && e.nameNoApos.includes(normNoApos))) score += 100;

    if (e.catL && (e.catL.includes(norm) || (normNoApos && e.catNoApos.includes(normNoApos)))) score += 70;

    scored.push({ item: e.item, score });
  }

  scored.sort((a, b) => b.score - a.score || (a.item.name || "").localeCompare(b.item.name || ""));
  return scored.slice(0, limit).map((s) => s.item);
}
