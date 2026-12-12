const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { afterEach, beforeEach, describe, test } = require("node:test");
const Database = require("better-sqlite3");
const worker = require("../src/index").default;

const schema = readFileSync(path.join(__dirname, "../migrations/0001_init.sql"), "utf8");

describe("Threads Worker publication", () => {
  let db;
  let env;

  beforeEach(() => {
    db = new Database(":memory:");
    db.exec(schema);
    db.prepare(
      `INSERT INTO threads_tokens (id, threads_user_id, long_token, expires_at, updated_at)
       VALUES (1, 'account', 'test-token', unixepoch() + 2592000, unixepoch())`,
    ).run();
    db.prepare("INSERT INTO threads_queue (text, created_at) VALUES (?, unixepoch())").run("Post");
    env = {
      DB: {
        prepare: (sql) => ({
          bind: (...params) => ({
            first: async () => db.prepare(sql).get(...params),
            run: async () => db.prepare(sql).run(...params),
          }),
          first: async () => db.prepare(sql).get(),
        }),
      },
      PUBLISHER_SECRET: "test-secret",
      THREADS_API_BASE: "https://threads.invalid",
    };
  });

  afterEach(() => {
    db.close();
  });

  async function publishNow() {
    return worker.fetch(
      new Request("https://worker.invalid/publish-now", {
        method: "POST",
        headers: { Authorization: "Bearer test-secret" },
      }),
      env,
    );
  }

  test("cron cannot publish an item already claimed by the manual endpoint", async (t) => {
    const claimed = Promise.withResolvers();
    const container = Promise.withResolvers();
    const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ id: "post-id" }));
    fetch.mock.mockImplementationOnce(() => {
      claimed.resolve();
      return container.promise;
    });

    const manual = publishNow();
    try {
      await Promise.race([
        claimed.promise,
        manual.then(() => assert.fail("Manual publication finished before creating a container")),
      ]);
      assert.equal(db.prepare("SELECT status FROM threads_queue").get().status, "publishing");
      const waitUntil = t.mock.fn();
      await worker.scheduled({}, env, { waitUntil });
      await waitUntil.mock.calls[0].arguments[0];
    } finally {
      container.resolve(Response.json({ id: "container-id" }));
    }
    assert.deepEqual((await (await manual).json()).results, [
      { id: 1, status: "published", postId: "post-id" },
    ]);
    assert.equal(db.prepare("SELECT attempts FROM threads_queue").get().attempts, 1);
    assert.equal(fetch.mock.callCount(), 2);
  });

  test("holds an item after a lost publish response", async (t) => {
    const fetch = t.mock.method(globalThis, "fetch", async () => {
      throw new Error("connection closed");
    });
    fetch.mock.mockImplementationOnce(async () => Response.json({ id: "container-id" }));

    const { results } = await (await publishNow()).json();
    assert.equal(results[0].status, "unverified");
    assert.deepEqual((await (await publishNow()).json()).results, []);
    assert.equal(fetch.mock.callCount(), 2);
  });

  test("returns an explicit HTTP 429 to pending", async (t) => {
    const fetch = t.mock.method(globalThis, "fetch", async () =>
      Response.json({ error: "Rate limit" }, { status: 429 }),
    );
    fetch.mock.mockImplementationOnce(async () => Response.json({ id: "container-id" }));

    const { results } = await (await publishNow()).json();
    assert.equal(results[0].status, "pending");
    assert.equal(db.prepare("SELECT status FROM threads_queue").get().status, "pending");
  });

  test("does not claim a post when the refreshed token omits its lifetime", async (t) => {
    db.prepare("UPDATE threads_tokens SET expires_at = unixepoch() + 300").run();
    const fetch = t.mock.method(globalThis, "fetch", async () =>
      Response.json({ access_token: "replacement-token" }),
    );

    const response = await publishNow();
    assert.equal(response.status, 500);
    assert.match((await response.json()).error, /masa berlakunya tidak valid/);
    assert.equal(
      db.prepare("SELECT long_token FROM threads_tokens").get().long_token,
      "test-token",
    );
    assert.equal(db.prepare("SELECT status FROM threads_queue").get().status, "pending");
    assert.equal(fetch.mock.callCount(), 1);
  });
});
