process.env.NODE_ENV = "test";

const DataService = require("../src/web/services/dataService");
const { db } = require("../src/web/services/database");

describe("Threads post store", () => {
	const accountId = `threads_test_${process.pid}_${Date.now()}`;
	let createdThreadsAccountId = null;

	afterAll(async () => {
		db.prepare("DELETE FROM threads_posts WHERE account_id = ?").run(accountId);
		if (createdThreadsAccountId) await DataService.deleteThreadsAccount(createdThreadsAccountId);
	});

	test("records attempts and only treats published posts as recent", () => {
		const attemptId = DataService.recordThreadsAttempt({
			accountId,
			listingId: 987654,
			text: "Test thread",
			imagePath: "assets/test.png",
		});

		expect(DataService.wasRecentlyPosted(accountId, 987654)).toBe(false);

		DataService.markThreadsPost(attemptId, {
			status: "published",
			postUrl: "https://www.threads.com/@test/post/123",
		});

		expect(DataService.wasRecentlyPosted(accountId, 987654)).toBe(true);
		const rows = DataService.listThreadsPosts({ accountId, limit: 5 });
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			status: "published",
			post_url: "https://www.threads.com/@test/post/123",
		});
	});

	test("creates, updates, and marks a Threads account login", async () => {
		const account = await DataService.addThreadsAccount(`Test Threads ${Date.now()}`);
		createdThreadsAccountId = account.id;

		expect(account.linked).toBe(false);
		expect(account.profile).toBe(`profiles/threads_accounts/${account.id}`);

		DataService.markThreadsAccountLogin(account.id, { username: "test_threads" });
		const linked = DataService.getThreadsAccount(account.id);
		expect(linked.linked).toBe(true);
		expect(linked.username).toBe("test_threads");
		expect(linked.last_login_at).toBeTruthy();

		DataService.updateThreadsAccount(account.id, (item) => {
			item.name = "Renamed Threads";
			item.is_active = false;
		});
		const renamed = DataService.getThreadsAccount(account.id);
		expect(renamed.name).toBe("Renamed Threads");
		expect(renamed.is_active).toBe(false);
	});
});
