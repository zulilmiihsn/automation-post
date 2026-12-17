const fs = require("fs-extra");
const path = require("node:path");
const BrowserManager = require("../src/core/browserManager");
const DataService = require("../src/web/services/dataService");
const QueueService = require("../src/web/services/queueService");
const { db } = require("../src/web/services/database");
const { ensureSchema } = require("../src/web/services/databaseSchema");
const { resolveHeadlessPreference } = require("../src/services/contentBankPublisher");
const contentBankScheduler = require("../src/services/contentBankScheduler");
const youtubeService = require("../src/services/youtubeService");

const ASSETS_TEST_DIR = path.resolve(__dirname, "../assets/__test_perf__");
const TEST_VIDEO_REL = "/assets/__test_perf__/clip.mp4";
const TEST_VIDEO_ABS = path.resolve(__dirname, "../assets/__test_perf__/clip.mp4");

describe("Playwright resource efficiency & non-blocking YouTube scheduler", () => {
  beforeAll(async () => {
    ensureSchema(db);
    await fs.ensureDir(ASSETS_TEST_DIR);
    await fs.writeFile(
      TEST_VIDEO_ABS,
      Buffer.from([
        0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02,
        0x00,
      ]),
    );
  });

  afterAll(async () => {
    await fs.remove(ASSETS_TEST_DIR);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    QueueService.setExternalBusy(false);
  });

  test("BrowserManager exports low-RAM cache caps and blocks autoplay media & trackers", () => {
    expect(BrowserManager.LOW_RAM_COMMON_ARGS).toEqual(
      expect.arrayContaining([
        "--disk-cache-size=52428800",
        "--media-cache-size=16777216",
        "--disable-component-update",
        "--disable-sync",
        "--no-pings",
      ]),
    );

    expect(
      BrowserManager.shouldAbortResourceRequest({
        resourceType: "media",
        url: "https://cdn.example.com/video.mp4",
        headless: false,
      }),
    ).toBe(true);
    expect(
      BrowserManager.shouldAbortResourceRequest({
        resourceType: "script",
        url: "https://www.google-analytics.com/analytics.js",
        headless: false,
      }),
    ).toBe(true);
    expect(
      BrowserManager.shouldAbortResourceRequest({
        resourceType: "image",
        url: "https://scontent.fbcdn.net/photo.jpg",
        headless: false,
      }),
    ).toBe(false);
    expect(
      BrowserManager.shouldAbortResourceRequest({
        resourceType: "image",
        url: "https://scontent.fbcdn.net/photo.jpg",
        headless: true,
      }),
    ).toBe(true);
  });

  test("resolveHeadlessPreference honors app_config headless_mode", () => {
    const spy = jest.spyOn(DataService, "getAppConfig");
    spy.mockReturnValue({ headless_mode: "1" });
    expect(resolveHeadlessPreference()).toBe(true);

    spy.mockReturnValue({ headless_mode: "0" });
    expect(resolveHeadlessPreference()).toBe(false);

    expect(resolveHeadlessPreference(false)).toBe(false);
    expect(resolveHeadlessPreference(true)).toBe(true);
  });

  test("YouTube scheduled target publishes even while Playwright QueueService is busy", async () => {
    const ytAcc = DataService.addYouTubeAccount("Perf YT");
    DataService.saveYouTubeOAuthTokens(ytAcc.id, {
      refreshToken: "1//perf-refresh",
      accessToken: "ya29.perf-access",
      tokenExpiresAt: Date.now() + 3600_000,
      channelId: "UCperf1",
      channelTitle: "Perf YT",
    });

    const dueIso = new Date(Date.now() - 10_000).toISOString();
    const item = DataService.createContentBankItem({
      space: "growth",
      title: "Scheduled YouTube Shorts",
      text: "Auto publish tanpa browser lock",
      videoPath: TEST_VIDEO_REL,
      youtubeMeta: { format: "shorts", privacyStatus: "private" },
      targets: [{ channel: "youtube", accountId: ytAcc.id, scheduledAt: dueIso }],
    });

    jest.spyOn(youtubeService, "ensureFreshAccessToken").mockResolvedValue("ya29.perf-access");
    jest.spyOn(youtubeService, "uploadVideo").mockResolvedValue({
      videoId: "ytPerf999",
      videoUrl: "https://youtube.com/shorts/ytPerf999",
      format: "shorts",
      privacyStatus: "private",
      publishAt: null,
    });

    // Simulate Playwright busy with another social automation
    QueueService.setExternalBusy(true);
    try {
      await contentBankScheduler.tick();
      const refreshed = DataService.getContentBankItem(item.id);
      expect(refreshed.targets[0].status).toBe("published");
      expect(refreshed.targets[0].post_url).toBe("https://youtube.com/shorts/ytPerf999");
      expect(QueueService.isAnyRunning()).toBe(true);
    } finally {
      QueueService.setExternalBusy(false);
      DataService.deleteContentBankItem(item.id);
      DataService.deleteYouTubeAccount(ytAcc.id);
    }
  });
});
