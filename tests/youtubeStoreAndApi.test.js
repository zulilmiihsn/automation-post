const { db } = require("../src/web/services/database");
const { ensureSchema } = require("../src/web/services/databaseSchema");
const YouTubeStore = require("../src/web/services/youtubeStore");
const ContentBankStore = require("../src/web/services/contentBankStore");
const { validateTargetForChannel } = require("../src/services/contentBankPublisher");
const mcpServer = require("../scripts/mcp-server");

describe("YouTubeStore, ContentBank youtube targets & MCP tools", () => {
  beforeAll(() => {
    ensureSchema(db);
  });

  test("YouTubeStore CRUD hides OAuth tokens from public list/get", () => {
    const created = YouTubeStore.addYouTubeAccount("Channel Test");
    expect(created.id).toMatch(/^yt_\d+$/);
    expect(created.linked).toBe(false);

    const linked = YouTubeStore.saveYouTubeOAuthTokens(created.id, {
      refreshToken: "1//secret-refresh-token",
      accessToken: "ya29.secret-access-token",
      tokenExpiresAt: Date.now() + 3600 * 1000,
      channelId: "UC123456",
      channelTitle: "Laris Channel",
      handle: "@larischannel",
      avatarUrl: "https://yt3.ggpht.com/sample.jpg",
    });

    expect(linked.linked).toBe(true);
    expect(linked.channel_title).toBe("Laris Channel");
    expect(linked.handle).toBe("@larischannel");
    expect(JSON.stringify(linked)).not.toContain("secret-refresh-token");
    expect(JSON.stringify(linked)).not.toContain("secret-access-token");

    const creds = YouTubeStore.getYouTubeAccountCredentials(created.id);
    expect(creds.refresh_token).toBe("1//secret-refresh-token");

    YouTubeStore.clearYouTubeAccountAuth(created.id);
    expect(YouTubeStore.getYouTubeAccount(created.id).linked).toBe(false);

    expect(YouTubeStore.deleteYouTubeAccount(created.id)).toBe(true);
  });

  test("ContentBankStore supports youtube targets, video_path, and youtube_meta", () => {
    const item = ContentBankStore.createContentBankItem({
      space: "growth",
      title: "Shorts Review Motor",
      text: "Review singkat motor matic harian.",
      videoPath: "/assets/sample.mp4",
      youtubeMeta: {
        format: "shorts",
        privacyStatus: "private",
        tags: ["motor", "review"],
      },
      targets: [{ channel: "youtube", accountId: "yt_1" }],
    });

    expect(item.video_path).toBe("/assets/sample.mp4");
    expect(item.youtube_meta).toMatchObject({
      format: "shorts",
      privacyStatus: "private",
      tags: ["motor", "review"],
    });
    expect(item.targets).toHaveLength(1);
    expect(item.targets[0].channel).toBe("youtube");

    expect(ContentBankStore.deleteContentBankItem(item.id)).toBe(true);
  });

  test("validateTargetForChannel rejects YouTube target without video file (fail-closed)", () => {
    const res = validateTargetForChannel({
      channel: "youtube",
      title: "Video Tanpa File",
      text: "Deskripsi",
      videoPath: null,
    });
    expect(res.ok).toBe(false);
    expect(res.code).toBe("YOUTUBE_VIDEO_REQUIRED");
  });

  test("MCP server exposes youtube_status, youtube_accounts_list, and youtube_upload_video", async () => {
    const listResp = await mcpServer.handleJsonRpcMessage({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/list",
      params: {},
    });
    const names = listResp.result.tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining(["youtube_status", "youtube_accounts_list", "youtube_upload_video"]),
    );

    const statusResp = await mcpServer.handleJsonRpcMessage({
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: { name: "youtube_status", arguments: {} },
    });
    expect(statusResp.result.isError).toBe(false);
    expect(JSON.parse(statusResp.result.content[0].text).provider).toBe("youtube");
  });
});
