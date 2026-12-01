process.env.NODE_ENV = "test";
const DataService = require("../src/web/services/dataService");
const { db } = require("../src/web/services/database");

describe("Threads replies store", () => {
  const accountId = `replies_${process.pid}_${Date.now()}`;
  let postId;
  beforeAll(() => {
    postId = DataService.recordThreadsAttempt({ accountId, listingId: 123, text: "test" });
  });
  afterAll(() => {
    db.prepare("DELETE FROM threads_reply_scans WHERE post_id=?").run(postId);
    db.prepare("DELETE FROM threads_replies WHERE post_id=?").run(postId);
    db.prepare("DELETE FROM threads_posts WHERE id=?").run(postId);
  });
  test("deduplicates by URL, preserves handled status, and does not erase unseen replies", () => {
    const reply = {
      url: "https://www.threads.com/@buyer/post/ABC",
      author: "buyer",
      body: "Berapa harganya?",
      publishedAt: "2030-01-01T00:00:00Z",
    };
    DataService.saveThreadsReplies(postId, [reply], "partial", "visible only");
    const first = DataService.getThreadsReplies(postId).replies[0];
    expect(DataService.setThreadsReplyHandled(first.id, true)).toBe(true);
    DataService.saveThreadsReplies(postId, [reply], "partial");
    expect(DataService.getThreadsReplies(postId).replies[0].handled).toBe(1);
    DataService.saveThreadsReplies(postId, [], "empty");
    expect(DataService.getThreadsReplies(postId).replies).toHaveLength(1);
    DataService.saveThreadsReplies(postId, [{ ...reply, body: "Bisa nego?" }], "partial");
    expect(DataService.getThreadsReplies(postId).replies[0].handled).toBe(0);
  });
});
