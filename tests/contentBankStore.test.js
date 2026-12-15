process.env.NODE_ENV = "test";

const DataService = require("../src/web/services/dataService");
const { db } = require("../src/web/services/database");
const { computeContentBankHash } = require("../src/web/services/contentBankStore");

describe("ContentBankStore (presets, affiliate vault, content bank, schedules)", () => {
  beforeEach(() => {
    db.exec("DELETE FROM content_bank_targets");
    db.exec("DELETE FROM content_bank_items");
    db.exec("DELETE FROM affiliate_items");
    db.exec("DELETE FROM account_presets");
  });

  describe("account presets CRUD & validation", () => {
    test("creates, lists, updates, and deletes account presets", () => {
      const created = DataService.createAccountPreset({
        name: "Growth Trio",
        targets: [
          { channel: "threads", accountId: "threads_1" },
          { channel: "x", accountId: "x_1" },
          { channel: "threads", accountId: "threads_1" },
        ],
      });

      expect(created.id).toBeGreaterThan(0);
      expect(created.name).toBe("Growth Trio");
      expect(created.targets).toEqual([
        { channel: "threads", accountId: "threads_1" },
        { channel: "x", accountId: "x_1" },
      ]);

      const list = DataService.listAccountPresets();
      expect(list).toHaveLength(1);
      expect(list[0].id).toBe(created.id);

      const updated = DataService.updateAccountPreset(created.id, {
        name: "Growth Quad",
        targets: [
          { channel: "instagram", accountId: "instagram_1" },
          { channel: "facebook", accountId: "fb_1" },
        ],
      });
      expect(updated.name).toBe("Growth Quad");
      expect(updated.targets).toEqual([
        { channel: "instagram", accountId: "instagram_1" },
        { channel: "facebook", accountId: "fb_1" },
      ]);

      expect(DataService.deleteAccountPreset(created.id)).toBe(true);
      expect(DataService.deleteAccountPreset(created.id)).toBe(false);
      expect(DataService.listAccountPresets()).toEqual([]);
    });

    test("rejects invalid preset name, channel, and >30 targets", () => {
      expect(() => DataService.createAccountPreset({ name: "", targets: [] })).toThrow();
      expect(() =>
        DataService.createAccountPreset({ name: "a".repeat(81), targets: [] }),
      ).toThrow();
      expect(() =>
        DataService.createAccountPreset({
          name: "Invalid Channel",
          targets: [{ channel: "tiktok", accountId: "t_1" }],
        }),
      ).toThrow();
      const tooMany = Array.from({ length: 31 }, (_, idx) => ({
        channel: "x",
        accountId: `x_${idx + 1}`,
      }));
      expect(() =>
        DataService.createAccountPreset({ name: "Too Many", targets: tooMany }),
      ).toThrow();
    });
  });

  describe("affiliate vault CRUD & strict HTTPS validation", () => {
    test("creates, filters, updates, and deletes valid HTTPS affiliate items", () => {
      const itemA = DataService.createAffiliateItem({
        name: "Helm Fullface Carbon",
        url: "https://shope.ee/abc123",
        program: "shopee",
        commission: "8%",
        keywords: "helm, touring, motor",
        talkingPoints: "Ringan, SNI, busa lepas-pasang",
        disclosure: "#ad #affiliate",
        score: 85,
      });
      const itemB = DataService.createAffiliateItem({
        name: "Holder HP Stang",
        url: "https://vt.tiktok.com/xyz789",
        program: "tiktok",
        score: 60,
        status: "paused",
      });

      expect(itemA.id).toBeGreaterThan(0);
      expect(itemA.url).toBe("https://shope.ee/abc123");
      expect(itemA.disclosure).toBe("#ad #affiliate");
      expect(itemA.score).toBe(85);
      expect(itemB.program).toBe("tiktok");
      expect(itemB.status).toBe("paused");

      expect(DataService.listAffiliateItems({ status: "active" })).toHaveLength(1);
      expect(DataService.listAffiliateItems({ program: "tiktok" })).toHaveLength(1);

      const updated = DataService.updateAffiliateItem(itemA.id, {
        score: 92,
        commission: "10%",
      });
      expect(updated.score).toBe(92);
      expect(updated.commission).toBe("10%");

      expect(DataService.deleteAffiliateItem(itemA.id)).toBe(true);
      expect(DataService.getAffiliateItem(itemA.id)).toBeNull();
    });

    test("rejects non-HTTPS URLs, invalid programs, invalid scores, and bad names", () => {
      expect(() =>
        DataService.createAffiliateItem({
          name: "HTTP Link",
          url: "http://shope.ee/insecure",
        }),
      ).toThrow(/HTTPS/i);
      expect(() =>
        DataService.createAffiliateItem({
          name: "JS Link",
          url: "javascript:alert(1)",
        }),
      ).toThrow();
      expect(() =>
        DataService.createAffiliateItem({
          name: "Bad URL",
          url: "not-a-url",
        }),
      ).toThrow();
      expect(() =>
        DataService.createAffiliateItem({
          name: "Bad Program",
          url: "https://example.com/p",
          program: "amazon",
        }),
      ).toThrow();
      expect(() =>
        DataService.createAffiliateItem({
          name: "Score Over 100",
          url: "https://example.com/p",
          score: 101,
        }),
      ).toThrow();
      expect(() =>
        DataService.createAffiliateItem({
          name: "Score Negative",
          url: "https://example.com/p",
          score: -1,
        }),
      ).toThrow();
      expect(() =>
        DataService.createAffiliateItem({
          name: "a".repeat(161),
          url: "https://example.com/p",
        }),
      ).toThrow();
    });
  });

  describe("content bank strict space isolation & target immutability", () => {
    test("enforces strict space separation and rejects 'all' or unknown values", () => {
      const growthItem = DataService.createContentBankItem({
        space: "growth",
        title: "Tips Rawat Rantai",
        text: "Bersihkan rantai motor tiap 500 km agar awet.",
        pillar: "edukasi",
        targets: [
          { channel: "threads", accountId: "threads_1" },
          { channel: "x", accountId: "x_1", scheduledAt: "2099-01-01 10:00:00" },
        ],
      });
      const affiliateItem = DataService.createContentBankItem({
        space: "affiliate",
        title: "Promo Oli",
        text: "Rekomendasi pelumas rantai terbaik #ad",
        pillar: "produk",
        targets: [{ channel: "x", accountId: "x_1" }],
      });

      expect(growthItem.targets).toHaveLength(2);
      expect(growthItem.targets[0].status).toBe("draft");
      expect(growthItem.targets[1].status).toBe("scheduled");
      expect(growthItem.targets[0].expected_hash).toBe(
        computeContentBankHash(growthItem.text, growthItem.image_path),
      );

      const growthList = DataService.listContentBankItems({ space: "growth" });
      expect(growthList).toHaveLength(1);
      expect(growthList[0].id).toBe(growthItem.id);
      expect(growthList[0].targets).toHaveLength(2);

      const affiliateList = DataService.listContentBankItems({ space: "affiliate" });
      expect(affiliateList).toHaveLength(1);
      expect(affiliateList[0].id).toBe(affiliateItem.id);

      expect(() => DataService.listContentBankItems({ space: "all" })).toThrow();
      expect(() => DataService.listContentBankItems({ space: "" })).toThrow();
      expect(() => DataService.listContentBankItems({ space: "other" })).toThrow();
      expect(() =>
        DataService.createContentBankItem({ space: "all", text: "Invalid space" }),
      ).toThrow();
    });

    test("updateContentBankItem recomputes hash only for editable targets and never alters published/unverified/running targets", () => {
      const item = DataService.createContentBankItem({
        space: "growth",
        title: "Original",
        text: "Versi awal teks konten.",
        targets: [
          { channel: "threads", accountId: "threads_1" },
          { channel: "x", accountId: "x_1" },
          { channel: "instagram", accountId: "instagram_1" },
        ],
      });

      const [draftTarget, publishedTarget, runningTarget] = item.targets;
      const originalHash = computeContentBankHash("Versi awal teks konten.", null);

      expect(DataService.claimContentBankTarget(publishedTarget.id)).toBe(true);
      expect(
        DataService.finishContentBankTarget(publishedTarget.id, {
          status: "published",
          postUrl: "https://x.com/demo/status/12345",
        }),
      ).toBe(true);
      expect(DataService.claimContentBankTarget(runningTarget.id)).toBe(true);

      const updated = DataService.updateContentBankItem(item.id, {
        text: "Versi revisi teks konten.",
      });
      const updatedHash = computeContentBankHash("Versi revisi teks konten.", null);

      const byId = new Map(updated.targets.map((t) => [t.id, t]));
      expect(byId.get(draftTarget.id).expected_hash).toBe(updatedHash);
      expect(byId.get(publishedTarget.id).expected_hash).toBe(originalHash);
      expect(byId.get(publishedTarget.id).status).toBe("published");
      expect(byId.get(runningTarget.id).expected_hash).toBe(originalHash);
      expect(byId.get(runningTarget.id).status).toBe("running");
    });

    test("deleteContentBankItem cascades target deletion", () => {
      const item = DataService.createContentBankItem({
        space: "growth",
        text: "Akan dihapus",
        targets: [{ channel: "x", accountId: "x_1" }],
      });
      const targetId = item.targets[0].id;
      expect(DataService.deleteContentBankItem(item.id)).toBe(true);
      expect(DataService.getContentBankItem(item.id)).toBeNull();
      expect(DataService.getContentBankTarget(targetId)).toBeNull();
    });
  });

  describe("atomic claim, schedule due/missed/cancel, and startup interruption", () => {
    test("claimContentBankTarget blocks double-publish and terminal re-claim", () => {
      const item = DataService.createContentBankItem({
        space: "growth",
        text: "Konten atomik",
        targets: [{ channel: "x", accountId: "x_1" }],
      });
      const targetId = item.targets[0].id;

      expect(DataService.claimContentBankTarget(targetId)).toBe(true);
      // Already running -> blocked
      expect(DataService.claimContentBankTarget(targetId)).toBe(false);

      expect(
        DataService.finishContentBankTarget(targetId, {
          status: "published",
          postUrl: "https://x.com/user/status/999",
        }),
      ).toBe(true);
      // Already published -> cannot finish again or claim again
      expect(
        DataService.finishContentBankTarget(targetId, { status: "failed", error: "late" }),
      ).toBe(false);
      expect(DataService.claimContentBankTarget(targetId)).toBe(false);
    });

    test("handles due, missed, cancel, and startup interruption transitions", () => {
      const item = DataService.createContentBankItem({
        space: "growth",
        text: "Jadwal test",
        targets: [
          { channel: "x", accountId: "x_1", scheduledAt: "2020-01-01 00:00:00" },
          { channel: "threads", accountId: "threads_1", scheduledAt: "2099-01-01 00:00:00" },
          { channel: "x", accountId: "x_2" },
        ],
      });
      const [pastTarget, futureTarget, runningTarget] = item.targets;

      const due = DataService.getDueContentBankTargets();
      expect(due.map((t) => t.id)).toEqual([pastTarget.id]);

      expect(DataService.markMissedContentBankTargets({ onStartup: true })).toBe(1);
      expect(DataService.getContentBankTarget(pastTarget.id).status).toBe("missed");

      // Cancel future scheduled target succeeds; cancelling non-scheduled fails
      expect(DataService.cancelContentBankTarget(futureTarget.id)).toBe(true);
      expect(DataService.getContentBankTarget(futureTarget.id).status).toBe("cancelled");
      expect(DataService.cancelContentBankTarget(pastTarget.id)).toBe(false);

      // Running target interrupted on startup becomes unverified
      expect(DataService.claimContentBankTarget(runningTarget.id)).toBe(true);
      expect(DataService.interruptContentBankTargets()).toBe(1);
      expect(DataService.getContentBankTarget(runningTarget.id).status).toBe("unverified");
      expect(DataService.claimContentBankTarget(runningTarget.id)).toBe(false);
    });
  });
});
