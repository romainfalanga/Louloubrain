/**
 * Limites de débit strictes, par adresse IP et sur une minute.
 *
 * Les compteurs de Cloudflare (RL_AUTH, RL_WRITE et RL_READ dans wrangler.jsonc) sont approximatifs.
 * Ils écartent le gros d'un afflux avant qu'il n'arrive jusqu'à la base, sans garantie sur le nombre exact.
 * Ceux-ci sont exacts, parce que toutes les requêtes passent par le même objet.
 * Ils vivent en mémoire et repartent de zéro quand l'objet s'endort, ce qui n'arrive pas tant que
 * des requêtes continuent d'arriver.
 */
export type RateClass = "auth" | "write" | "read";

/**
 * Nombre de requêtes permises par minute et par adresse IP, pour chaque famille de requêtes.
 * Les mêmes valeurs sont écrites dans wrangler.jsonc pour les compteurs de Cloudflare.
 */
export const RATE_PER_MINUTE: Record<RateClass, number> = { auth: 30, write: 120, read: 300 };

const WINDOW = 60_000;
/** Au-delà de ce nombre de compteurs, ceux qui ont expiré sont retirés. */
const SWEEP_ABOVE = 5_000;
/** Plafond de sécurité : mieux vaut oublier tous les compteurs que saturer la mémoire de l'objet. */
const HARD_CAP = 60_000;

/**
 * Ce qui identifie un visiteur pour les limites de débit.
 * En IPv6, un même abonné dispose de milliards d'adresses : on ne garde que le début de l'adresse,
 * qui désigne sa connexion.
 */
export function rateKey(ip: string | null): string {
  if (!ip) return "inconnu";
  if (!ip.includes(":")) return ip;
  const parts = ip.toLowerCase().split("::");
  if (parts.length > 2) return ip;
  const [head = "", tail] = parts;
  const left = head === "" ? [] : head.split(":");
  const right = tail === undefined || tail === "" ? [] : tail.split(":");
  const missing = 8 - left.length - right.length;
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(missing, 0)).fill("0"), ...right];
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return ip;
  return `${groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}

export class Gate {
  private readonly windows = new Map<string, { start: number; count: number }>();
  private lastSweep = 0;

  /**
   * Compte une requête.
   * Renvoie faux quand ce visiteur a dépassé sa limite pour la minute en cours.
   */
  allow(kind: RateClass, key: string, now: number): boolean {
    const id = `${kind}|${key}`;
    const current = this.windows.get(id);
    if (!current || now - current.start >= WINDOW) {
      this.windows.set(id, { start: now, count: 1 });
      this.sweep(now);
      return true;
    }
    current.count++;
    return current.count <= RATE_PER_MINUTE[kind];
  }

  /** Nombre de compteurs gardés en mémoire. */
  get size(): number {
    return this.windows.size;
  }

  private sweep(now: number): void {
    if (this.windows.size <= SWEEP_ABOVE || now - this.lastSweep < 1000) return;
    this.lastSweep = now;
    for (const [id, window] of this.windows) {
      if (now - window.start >= WINDOW) this.windows.delete(id);
    }
    if (this.windows.size > HARD_CAP) this.windows.clear();
  }
}
