import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { RATE_PER_MINUTE } from "../../src/worker/db/gate";
import { admin, ORIGIN, topic } from "./helpers";

/** La base, jointe sans passer par le Worker : seuls ses propres compteurs s'appliquent. */
const database = () => env.DB.get(env.DB.idFromName("main"));

describe("limites de débit strictes de la base", () => {
  it("refuse la requête qui dépasse la limite, pour ce visiteur et cette famille de requêtes seulement", async () => {
    const stub = database();
    const visitor = "203.0.113.7";
    for (let index = 0; index < RATE_PER_MINUTE.auth; index++) {
      const reply = await stub.call({ token: null, visitor, rate: "auth" }, "site.get", {}, null);
      expect(reply.ok, `requête ${index + 1}`).toBe(true);
    }
    const blocked = await stub.call({ token: null, visitor, rate: "auth" }, "site.get", {}, null);
    expect(blocked).toMatchObject({ ok: false, status: 429, code: "trop_rapide" });

    expect((await stub.call({ token: null, visitor, rate: "read" }, "site.get", {}, null)).ok).toBe(true);
    expect((await stub.call({ token: null, visitor: "203.0.113.8", rate: "auth" }, "site.get", {}, null)).ok).toBe(true);
  });

  it("s'applique aussi à la connexion en direct et à la sonde de santé", async () => {
    const owner = await admin();
    const subject = await topic(owner);
    const stub = database();
    const ip = "203.0.113.9";
    for (let index = 0; index < RATE_PER_MINUTE.read; index++) {
      await stub.call({ token: null, visitor: ip, rate: "read" }, "site.get", {}, null);
    }

    const live = await exports.default.fetch(
      new Request(`${ORIGIN}/api/live?topic=${subject.slug}`, {
        headers: { Upgrade: "websocket", Origin: ORIGIN, "CF-Connecting-IP": ip },
      }),
    );
    expect(live.status).toBe(429);
    await live.text();

    const health = await exports.default.fetch(new Request(`${ORIGIN}/api/health`, { headers: { "CF-Connecting-IP": ip } }));
    expect(health.status).toBe(429);
    await health.text();

    const other = await exports.default.fetch(
      new Request(`${ORIGIN}/api/health`, { headers: { "CF-Connecting-IP": "203.0.113.10" } }),
    );
    expect(other.status).toBe(200);
    await other.text();
  });
});
