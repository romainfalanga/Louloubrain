import { describe, expect, it } from "vitest";
import { MIGRATIONS } from "../../src/worker/db/schema";
import { Browser } from "./helpers";

describe("sonde de santé", () => {
  it("répond sans compte, avec la version du schéma et le lieu d'hébergement", async () => {
    const reply = await new Browser().request("GET", "/api/health");
    expect(reply.status).toBe(200);
    // L'émulateur local ne connaît pas les juridictions : la sonde le dit au lieu d'annoncer l'Europe.
    expect(reply.data).toEqual({
      ok: true,
      schema: MIGRATIONS.length,
      jurisdiction: null,
      confirmed: false,
      edgeLimiter: true,
    });
    expect(reply.headers.get("Cache-Control")).toBe("no-store");
  });

  it("n'accepte que la lecture", async () => {
    const reply = await new Browser().request("POST", "/api/health", {});
    expect(reply.status).toBe(404);
  });
});
