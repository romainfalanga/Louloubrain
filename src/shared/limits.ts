/** Limites communes au navigateur et au serveur. */
export const LIMITS = {
  pseudoMin: 3,
  pseudoMax: 24,
  passwordMin: 8,
  titleMin: 4,
  titleMax: 140,
  introMax: 4000,
  bodyMin: 2,
  bodyMax: 5000,
  quoteMin: 2,
  quoteMax: 1200,
  reasonMax: 500,
  maxDepth: 60,
} as const;

/** Pseudos réservés à l'équipe, pour éviter les usurpations. */
export const RESERVED_PSEUDO_PARTS = ["louloutic", "louloubrain"] as const;
export const RESERVED_PSEUDOS = [
  "admin",
  "administrateur",
  "administratrice",
  "moderateur",
  "moderatrice",
  "moderation",
  "staff",
  "support",
  "systeme",
  "system",
] as const;

export const PSEUDO_PATTERN = /^[\p{L}\p{N}_.-]+$/u;
