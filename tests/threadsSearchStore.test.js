process.env.NODE_ENV = "test";
const data = require("../src/web/services/dataService");
const { db } = require("../src/web/services/database");

describe("Threads read-only search", () => {
  const account = `search_${process.pid}_${Date.now()}`;
  const ids = [];
  const create = () => {
    const id = data.createThreadsSearch(account, "cari motor");
    ids.push(id);
    return id;
  };
  afterAll(() => {
    for (const id of ids) {
      db.prepare("DELETE FROM threads_search_results WHERE search_id=?").run(id);
      db.prepare("DELETE FROM threads_searches WHERE id=?").run(id);
    }
  });
  test("claims once and stores dated results atomically", () => {
    const id = create();
    expect(data.claimThreadsSearch(id)).toBe(true);
    expect(data.claimThreadsSearch(id)).toBe(false);
    const result = {
      url: "https://www.threads.com/@buyer/post/ABC",
      author: "buyer",
      body: "Cari motor",
      publishedAt: "2026-07-01T01:15:00.000Z",
    };
    expect(data.finishThreadsSearch(id, [result], "visible only")).toBe(true);
    const saved = data.getThreadsSearch(id);
    expect(saved.status).toBe("completed");
    expect(saved.results).toEqual([
      {
        post_url: result.url,
        author: result.author,
        body: result.body,
        published_at: result.publishedAt,
        ocr_status: null,
        ocr_text: null,
        kind: null,
        branch_key: null,
        origin_url: null,
        source_step: null,
        has_image: null,
      },
    ]);
    expect(data.failThreadsSearch(id, "late failure")).toBe(false);
    expect(data.getLatestThreadsSearch(account).id).toBe(id);
  });
  test("failed or interrupted searches cannot later be completed", () => {
    const id = create();
    data.claimThreadsSearch(id);
    expect(data.failThreadsSearch(id, "interrupted")).toBe(true);
    expect(data.finishThreadsSearch(id, [], "done")).toBe(false);
    expect(data.getThreadsSearch(id).status).toBe("failed");
  });
  test("keeps feed results in scroll order and separate from search history", () => {
    const searchId = create();
    const feedId = data.createThreadsSearch(account, "", "feed");
    ids.push(feedId);
    data.claimThreadsSearch(feedId);
    const posts = [
      {
        url: "https://www.threads.com/@a/post/ONE",
        author: "a",
        body: "First in feed",
        publishedAt: "2026-01-01T01:00:00.000Z",
        ocr: { status: "partial", text: "HARGA 18 JUTA" },
      },
      {
        url: "https://www.threads.com/@b/post/TWO",
        author: "b",
        body: "Second in feed",
        publishedAt: "2026-02-01T01:00:00.000Z",
      },
    ];
    data.finishThreadsSearch(feedId, posts, "partial");
    const results = data.getThreadsSearch(feedId).results;
    expect(results.map((row) => row.author)).toEqual(["a", "b"]);
    expect(results[0]).toMatchObject({ ocr_status: "partial", ocr_text: "HARGA 18 JUTA" });
    expect(data.getLatestThreadsSearch(account, "feed").id).toBe(feedId);
    expect(data.getLatestThreadsSearch(account, "search").id).toBe(searchId);
  });
  test("duplicate results roll back the completed status", () => {
    const id = create();
    data.claimThreadsSearch(id);
    const result = {
      url: "https://www.threads.com/@buyer/post/X",
      author: "buyer",
      body: "Cari motor",
      publishedAt: "2026-07-01T01:15:00.000Z",
    };
    expect(() => data.finishThreadsSearch(id, [result, result], "visible")).toThrow();
    expect(data.getThreadsSearch(id).status).toBe("running");
    expect(data.getThreadsSearch(id).results).toEqual([]);
  });
});
