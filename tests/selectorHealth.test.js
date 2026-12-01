process.env.NODE_ENV = "test";
const request = require("supertest");
const app = require("../src/web/app");
const SelectorHealth = require("../src/core/selectorHealth");

describe("SelectorHealth telemetry & API", () => {
  beforeEach(() => {
    SelectorHealth.reset();
  });

  test("classifies healthy, degraded, and failing selectors accurately", () => {
    SelectorHealth.record("primary_ok", 0, 3, '[aria-label="Next"]');
    SelectorHealth.record("primary_ok", 0, 3, '[aria-label="Next"]');

    SelectorHealth.record("fallback_heavy", 1, 3, '[role="button"]:has-text("Share")');
    SelectorHealth.record("fallback_heavy", 0, 3, '[aria-label="Share"]');

    SelectorHealth.record("last_resort", 2, 3, 'span:has-text("Share")');

    SelectorHealth.record("broken_key", -1, 2);

    const summary = SelectorHealth.summary();
    expect(summary.total).toBe(4);
    expect(summary.healthy).toBe(1);
    expect(summary.degraded).toBe(2);
    expect(summary.failing).toBe(1);
    expect(summary.degradedKeys.sort()).toEqual(["fallback_heavy", "last_resort"]);
    expect(summary.failingKeys).toEqual(["broken_key"]);
    expect(summary.selectors.primary_ok.status).toBe("healthy");
    expect(summary.selectors.primary_ok.lastSelector).toBe('[aria-label="Next"]');
    expect(summary.selectors.fallback_heavy.fallbackRate).toBe(0.5);
    expect(summary.selectors.broken_key.status).toBe("failing");
    expect(SelectorHealth.fallbackRate("fallback_heavy")).toBe(0.5);
    expect(SelectorHealth.fallbackRate("missing")).toBe(0);
  });

  test("GET /api/health and /api/health/selectors expose selector telemetry", async () => {
    SelectorHealth.record("publish_btn", 0, 2, '[role="button"]:has-text("Publish")');
    SelectorHealth.record("share_btn", -1, 3);

    const healthRes = await request(app).get("/api/health");
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.body.selectors).toMatchObject({
      total: 2,
      healthy: 1,
      degraded: 0,
      failing: 1,
      failingKeys: ["share_btn"],
    });

    const selectorsRes = await request(app).get("/api/health/selectors");
    expect(selectorsRes.statusCode).toBe(200);
    expect(selectorsRes.body.total).toBe(2);
    expect(selectorsRes.body.selectors.publish_btn.status).toBe("healthy");
    expect(selectorsRes.body.selectors.share_btn.status).toBe("failing");
  });

  test("emits throttled proactive alerts on selector failure and last-resort fallback", () => {
    const alerts = [];
    const unsubscribe = SelectorHealth.onAlert((alert) => alerts.push(alert));
    try {
      SelectorHealth.record("composer_btn", 0, 3, '[aria-label="Post"]');
      expect(alerts).toHaveLength(0);

      SelectorHealth.record("composer_btn", 2, 3, 'span:has-text("Post")');
      SelectorHealth.record("composer_btn", 2, 3, 'span:has-text("Post")'); // throttled
      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({
        key: "composer_btn",
        type: "selector_degraded",
        severity: "warn",
      });

      SelectorHealth.record("composer_btn", -1, 3);
      SelectorHealth.record("composer_btn", -1, 3); // throttled
      expect(alerts).toHaveLength(2);
      expect(alerts[1]).toMatchObject({
        key: "composer_btn",
        type: "selector_failing",
        severity: "error",
      });
    } finally {
      unsubscribe();
    }
  });
});
