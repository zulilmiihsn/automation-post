const express = require("express");
const request = require("supertest");
const { db } = require("../src/web/services/database");
const { ensureSchema } = require("../src/web/services/databaseSchema");
const apiRouter = require("../src/web/routes/api");

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use("/api", apiRouter);
  return app;
}

describe("YouTube & Settings Secrets HTTP integration", () => {
  let app;

  beforeAll(() => {
    ensureSchema(db);
    app = createTestApp();
  });

  test("GET /api/youtube/status returns structured freeTier payload", async () => {
    const res = await request(app).get("/api/youtube/status");
    expect(res.status).toBe(200);
    expect(res.body.provider).toBe("youtube");
    expect(res.body.freeTier).toBe(true);
  });

  test("POST/GET/DELETE /api/youtube/accounts lifecycle works cleanly", async () => {
    const createRes = await request(app)
      .post("/api/youtube/accounts")
      .send({ name: "Integration Test Channel" });
    expect(createRes.status).toBe(201);
    const id = createRes.body.id;
    expect(id).toMatch(/^yt_\d+$/);

    const listRes = await request(app).get("/api/youtube/accounts");
    expect(listRes.status).toBe(200);
    expect(listRes.body.some((a) => a.id === id)).toBe(true);

    const delRes = await request(app).delete(`/api/youtube/accounts/${encodeURIComponent(id)}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.success).toBe(true);
  });

  test("GET /api/youtube/oauth/callback rejects invalid CSRF state with strict security headers", async () => {
    const res = await request(app).get("/api/youtube/oauth/callback?state=bad_state&code=abc");
    expect(res.status).toBe(400);
    expect(res.headers["x-frame-options"]).toBe("DENY");
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(res.text).toContain("Sesi OAuth Kedaluwarsa");
  });

  test("POST /api/upload-video rejects disguised non-video bytes (magic-byte guard)", async () => {
    const res = await request(app)
      .post("/api/upload-video")
      .attach("video", Buffer.from("<html>not a real video</html>"), {
        filename: "fake.mp4",
        contentType: "video/mp4",
      });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/tidak cocok/i);
  });

  test("POST /api/settings/secrets/test/:group rejects unknown groups and fails closed when unconfigured", async () => {
    const badRes = await request(app).post("/api/settings/secrets/test/unknown_provider");
    expect(badRes.status).toBe(400);

    const prevId = process.env.SHOPEE_AFFILIATE_APP_ID;
    const prevSec = process.env.SHOPEE_AFFILIATE_SECRET;
    delete process.env.SHOPEE_AFFILIATE_APP_ID;
    delete process.env.SHOPEE_AFFILIATE_SECRET;
    try {
      const shopeeRes = await request(app).post("/api/settings/secrets/test/shopee");
      expect(shopeeRes.status).toBe(503);
      expect(shopeeRes.body.code).toBe("SHOPEE_AFFILIATE_NOT_CONFIGURED");
    } finally {
      if (prevId !== undefined) process.env.SHOPEE_AFFILIATE_APP_ID = prevId;
      if (prevSec !== undefined) process.env.SHOPEE_AFFILIATE_SECRET = prevSec;
    }
  });
});
