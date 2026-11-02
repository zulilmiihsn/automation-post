const {
	isThreadsLoggedIn,
	isThreadsLoginUrl,
	isThreadsUrl,
} = require("../src/services/threadsBrowser");

describe("Threads browser helpers", () => {
	test("recognizes Threads domains", () => {
		expect(isThreadsUrl("https://www.threads.com/")).toBe(true);
		expect(isThreadsUrl("https://www.threads.net/@user/post/123")).toBe(true);
		expect(isThreadsUrl("https://www.facebook.com/")).toBe(false);
	});

	test("recognizes login and challenge URLs", () => {
		expect(isThreadsLoginUrl("https://www.threads.com/login")).toBe(true);
		expect(isThreadsLoginUrl("https://www.instagram.com/accounts/login/")).toBe(true);
		expect(isThreadsLoginUrl("https://www.threads.com/@user")).toBe(false);
	});

	test("returns false for a missing page", async () => {
		await expect(isThreadsLoggedIn(null)).resolves.toBe(false);
	});

	test("uses the authenticated settings endpoint instead of feed profile links", async () => {
		const makePage = (finalUrl, status = 200) => ({
			isClosed: () => false,
			context: () => ({
				request: {
					get: async () => ({
						status: () => status,
						url: () => finalUrl,
					}),
				},
			}),
		});

		await expect(isThreadsLoggedIn(makePage("https://www.threads.com/settings"))).resolves.toBe(true);
		await expect(isThreadsLoggedIn(makePage("https://www.threads.com/login?next=%2Fsettings"))).resolves.toBe(false);
		await expect(isThreadsLoggedIn(makePage("https://www.threads.com/settings", 500))).resolves.toBe(false);
	});
});
