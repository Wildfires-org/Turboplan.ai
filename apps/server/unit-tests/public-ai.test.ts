import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Hono } from "hono";

import {
  guardPublicAiRoutes,
  PUBLIC_AI_PATHS,
} from "../src/middleware/public-ai.js";

const createApp = (landingUrl: string) => {
  const app = new Hono();
  guardPublicAiRoutes(app, landingUrl);
  for (const path of [...PUBLIC_AI_PATHS, "/api/public/uploads/presign"]) {
    app.post(path, (c) => c.json({ ok: true }));
  }
  return app;
};

const post = (app: Hono, path: string) => app.request(path, { method: "POST" });

describe("guardPublicAiRoutes", () => {
  it("asks for a session when there is no landing page", async () => {
    const app = createApp("");
    for (const path of PUBLIC_AI_PATHS) {
      assert.equal((await post(app, path)).status, 401, path);
    }
  });

  it("keeps the AI endpoints open for a landing page", async () => {
    const app = createApp("https://landing.example.test");
    for (const path of PUBLIC_AI_PATHS) {
      assert.equal((await post(app, path)).status, 200, path);
    }
  });

  it("leaves other public endpoints open", async () => {
    const res = await post(createApp(""), "/api/public/uploads/presign");
    assert.equal(res.status, 200);
  });
});
