const {
	buildThreadsText,
	normalizeListingIds,
	selectListingsForThreads,
} = require("../src/services/threadsContent");

describe("Threads listing content", () => {
	test("builds price, location, and description text", () => {
		const text = buildThreadsText({
			title: "Honda Beat 2024",
			price: "15000000",
			location: "Berau",
			description: "Mulus, surat lengkap.",
		});

		expect(text).toContain("Honda Beat 2024 — Rp15.000.000 | Berau");
		expect(text).toContain("Mulus, surat lengkap.");
	});

	test("truncates text to the Threads limit", () => {
		const text = buildThreadsText({
			title: "Honda Beat",
			price: 10000000,
			description: "x".repeat(1000),
		}, { maxLength: 100 });

		expect(text.length).toBeLessThanOrEqual(100);
		expect(text.endsWith("...")).toBe(true);
	});

	test("normalizes and deduplicates listing ids", () => {
		expect(normalizeListingIds([1, "2", 2, 0, -1, "x"])).toEqual([1, 2]);
	});

	test("selects active listings by newest id or explicit order", () => {
		const listings = [
			{ id: 1, title: "Old", isActive: true },
			{ id: 2, title: "New", isActive: true },
			{ id: 3, title: "Inactive", isActive: false },
		];

		expect(selectListingsForThreads(listings, { limit: 1 }).map((l) => l.id)).toEqual([2]);
		expect(selectListingsForThreads(listings, { listingIds: [1, 2], limit: 2 }).map((l) => l.id)).toEqual([1, 2]);
		expect(selectListingsForThreads(listings, { listingIds: [3], limit: 2 })).toEqual([]);
	});
});
