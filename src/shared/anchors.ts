/** Ancrage d'un rebond sur un passage du texte auquel il répond. */
import type { Anchor } from "./types";
import { LIMITS } from "./limits";

export interface Range {
  start: number;
  end: number;
}

/** Retire les espaces en début et en fin de sélection. */
export function trimRange(text: string, start: number, end: number): Range {
  let s = Math.max(0, Math.min(start, text.length));
  let e = Math.max(s, Math.min(end, text.length));
  while (s < e && /\s/.test(text.charAt(s))) s++;
  while (e > s && /\s/.test(text.charAt(e - 1))) e--;
  return { start: s, end: e };
}

/**
 * Cherche une citation dans un texte et renvoie l'occurrence la plus proche
 * de la position attendue.
 */
export function locateQuote(text: string, quote: string, hint = 0): Range | null {
  if (!quote) return null;
  let best: Range | null = null;
  let bestDistance = Infinity;
  let from = 0;
  for (;;) {
    const at = text.indexOf(quote, from);
    if (at === -1) break;
    const distance = Math.abs(at - hint);
    if (distance < bestDistance) {
      best = { start: at, end: at + quote.length };
      bestDistance = distance;
    }
    from = at + 1;
  }
  return best;
}

/**
 * Vérifie qu'un ancrage désigne bien un passage du texte.
 * Si les positions ne correspondent plus à la citation, on la recherche dans le texte.
 * Renvoie l'ancrage corrigé, ou null si le passage est introuvable ou hors limites.
 */
export function resolveAnchor(text: string, anchor: Anchor): Anchor | null {
  const { start, end, quote } = anchor;
  if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
  let range: Range | null = null;
  if (start >= 0 && end > start && end <= text.length && text.slice(start, end) === quote) {
    range = { start, end };
  } else {
    range = locateQuote(text, quote, Math.max(0, start));
  }
  if (!range) return null;
  const trimmed = trimRange(text, range.start, range.end);
  const length = trimmed.end - trimmed.start;
  if (length < LIMITS.quoteMin || length > LIMITS.quoteMax) return null;
  return { start: trimmed.start, end: trimmed.end, quote: text.slice(trimmed.start, trimmed.end) };
}

/**
 * Recale un ancrage après la modification du texte ciblé.
 * Quand la citation a disparu, on la garde mais sans position.
 */
export function reanchor(newText: string, anchor: Anchor): Anchor {
  const found = locateQuote(newText, anchor.quote, Math.max(0, anchor.start));
  if (!found) return { start: -1, end: -1, quote: anchor.quote };
  return { start: found.start, end: found.end, quote: anchor.quote };
}

export interface Segment {
  start: number;
  end: number;
  text: string;
  /** Identifiants des rebonds qui portent sur ce morceau de texte. */
  ids: string[];
}

/**
 * Découpe un texte en morceaux selon les passages ciblés par les rebonds.
 * Les passages peuvent se chevaucher : chaque morceau liste tous les rebonds qui le couvrent.
 */
export function buildSegments(text: string, anchors: { id: string; start: number; end: number }[]): Segment[] {
  const valid = anchors.filter((a) => a.start >= 0 && a.end > a.start && a.start < text.length);
  const cuts = new Set<number>([0, text.length]);
  for (const a of valid) {
    cuts.add(a.start);
    cuts.add(Math.min(a.end, text.length));
  }
  const points = [...cuts].sort((x, y) => x - y);
  const segments: Segment[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const start = points[i]!;
    const end = points[i + 1]!;
    if (end <= start) continue;
    const ids = valid.filter((a) => a.start <= start && Math.min(a.end, text.length) >= end).map((a) => a.id);
    segments.push({ start, end, text: text.slice(start, end), ids });
  }
  return segments;
}
