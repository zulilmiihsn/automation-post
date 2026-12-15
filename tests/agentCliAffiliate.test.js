const {
  extractXSearchResults,
  getWitaDateKey,
  isSafeExternalHttpsUrl,
  parseArgs,
  parseSqlTimestampMs,
  researchAffiliateUrl,
} = require("../scripts/agent-cli");

describe("agent-cli affiliate helpers", () => {
  test("parseArgs keeps positional URL after boolean flag --create", () => {
    const parsed = parseArgs(["affiliate", "research", "--create", "https://s.shopee.co.id/abc"]);
    expect(parsed.positional).toEqual(["affiliate", "research", "https://s.shopee.co.id/abc"]);
    expect(parsed.flags.create).toBe(true);
  });

  test("extractXSearchResults unwraps { searchId, query, results } response", () => {
    const wrapped = {
      searchId: 12,
      query: "helm bogo",
      results: [{ postUrl: "https://x.com/u/status/1", author: "u", text: "cari helm" }],
    };
    expect(extractXSearchResults(wrapped)).toHaveLength(1);
    expect(extractXSearchResults(wrapped)[0].postUrl).toBe("https://x.com/u/status/1");
    expect(extractXSearchResults(null)).toEqual([]);
  });

  test("isSafeExternalHttpsUrl rejects non-https and private/internal hosts", () => {
    expect(isSafeExternalHttpsUrl("https://s.shopee.co.id/abc")).toBe(true);
    expect(isSafeExternalHttpsUrl("http://s.shopee.co.id/abc")).toBe(false);
    expect(isSafeExternalHttpsUrl("https://127.0.0.1/admin")).toBe(false);
    expect(isSafeExternalHttpsUrl("https://localhost:3000/api/health")).toBe(false);
    expect(isSafeExternalHttpsUrl("https://192.168.1.1/router")).toBe(false);
    expect(isSafeExternalHttpsUrl("https://169.254.169.254/latest")).toBe(false);
  });

  test("researchAffiliateUrl preserves original shortlink URL and blocks SSRF redirects", async () => {
    const shortUrl = "https://s.shopee.co.id/promo123";
    const mockFetch = jest
      .fn()
      .mockResolvedValueOnce({
        status: 302,
        ok: false,
        headers: { get: () => "https://shopee.co.id/Helm-Retro-Bogo-i.123.456" },
      })
      .mockResolvedValueOnce({
        status: 200,
        ok: true,
        url: "https://shopee.co.id/Helm-Retro-Bogo-i.123.456",
        text: async () =>
          '<html><head><meta property="og:title" content="Helm Retro Bogo SNI | Shopee Indonesia"><meta property="og:description" content="Helm ringan nyaman dipakai harian. Busa bisa dilepas."></head></html>',
      });

    const proposal = await researchAffiliateUrl(shortUrl, {}, mockFetch);
    expect(proposal.url).toBe(shortUrl);
    expect(proposal.resolvedUrl).toBe("https://shopee.co.id/Helm-Retro-Bogo-i.123.456");
    expect(proposal.program).toBe("shopee");
    expect(proposal.name).toBe("Helm Retro Bogo SNI");

    const ssrfFetch = jest.fn().mockResolvedValueOnce({
      status: 302,
      ok: false,
      headers: { get: () => "http://127.0.0.1:3000/api/health" },
    });
    await expect(
      researchAffiliateUrl("https://s.shopee.co.id/evil", {}, ssrfFetch),
    ).rejects.toThrow(/URL tujuan ditolak/i);
  });

  test("getWitaDateKey converts UTC SQL timestamps to WITA (+08:00)", () => {
    const utcMs = parseSqlTimestampMs("2026-12-15 17:30:00");
    expect(getWitaDateKey(utcMs)).toBe("2026-12-16");
  });

  test("modular CLI help exposes all 4 social channels and core workflows", () => {
    const { TOPIC_HELP } = require("../scripts/cli/help");
    expect(Object.keys(TOPIC_HELP).sort()).toEqual([
      "affiliate",
      "facebook",
      "inbox",
      "instagram",
      "posts",
      "threads",
      "x",
    ]);
  });
});
