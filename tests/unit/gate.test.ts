import { describe, expect, it } from "vitest";
import { Gate, RATE_PER_MINUTE, rateKey } from "../../src/worker/db/gate";

describe("rateKey", () => {
  it("garde une adresse IPv4 telle quelle", () => {
    expect(rateKey("203.0.113.7")).toBe("203.0.113.7");
  });

  it("ramène une adresse IPv6 à la partie qui désigne la connexion de l'abonné", () => {
    expect(rateKey("2a01:cb00:1234:5678:abcd:ef01:2345:6789")).toBe("2a01:cb00:1234:5678::/64");
    expect(rateKey("2A01:CB00:1234:5678::1")).toBe("2a01:cb00:1234:5678::/64");
    expect(rateKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(rateKey("2001:0db8:0000:0000:0000:0000:0000:0001")).toBe("2001:db8:0:0::/64");
    expect(rateKey("::1")).toBe("0:0:0:0::/64");
  });

  it("laisse telle quelle une adresse qu'il ne sait pas lire", () => {
    expect(rateKey("::ffff:192.0.2.1")).toBe("::ffff:192.0.2.1");
    expect(rateKey("1::2::3")).toBe("1::2::3");
    expect(rateKey("1:2:3")).toBe("1:2:3");
    expect(rateKey(null)).toBe("inconnu");
    expect(rateKey("")).toBe("inconnu");
  });
});

describe("Gate", () => {
  it("laisse passer jusqu'à la limite, puis refuse jusqu'à la minute suivante", () => {
    const gate = new Gate();
    const start = 1_000_000;
    for (let index = 0; index < RATE_PER_MINUTE.auth; index++) {
      expect(gate.allow("auth", "visiteur", start + index), `requête ${index + 1}`).toBe(true);
    }
    expect(gate.allow("auth", "visiteur", start + 100)).toBe(false);
    expect(gate.allow("auth", "visiteur", start + 59_999)).toBe(false);
    expect(gate.allow("auth", "visiteur", start + 60_000)).toBe(true);
  });

  it("compte à part chaque visiteur et chaque famille de requêtes", () => {
    const gate = new Gate();
    for (let index = 0; index <= RATE_PER_MINUTE.auth; index++) gate.allow("auth", "visiteur", 0);
    expect(gate.allow("auth", "visiteur", 1)).toBe(false);
    expect(gate.allow("auth", "autre", 1)).toBe(true);
    expect(gate.allow("write", "visiteur", 1)).toBe(true);
    expect(gate.allow("read", "visiteur", 1)).toBe(true);
  });

  it("oublie les compteurs expirés quand ils deviennent nombreux", () => {
    const gate = new Gate();
    for (let index = 0; index < 6000; index++) gate.allow("read", `visiteur-${index}`, 0);
    expect(gate.size).toBe(6000);
    gate.allow("read", "nouveau", 61_000);
    expect(gate.size).toBe(1);
  });
});
