const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const youtubeService = require("../src/services/youtubeService");
const { detectVideoType, isValidVideoBuffer } = require("../src/utils/videoTypes");

function createFakeMp4Buffer() {
  // Minimal ISO BMFF ftyp header ("....ftypisom")
  return Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
  ]);
}

function createFakeWebmBuffer() {
  return Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00, 0x00, 0x00]);
}

describe("videoTypes & youtubeService", () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "larisposting-yt-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test("detectVideoType & isValidVideoBuffer validate MP4, WebM, and reject fake text", () => {
    expect(detectVideoType(createFakeMp4Buffer())?.mime).toBe("video/mp4");
    expect(detectVideoType(createFakeWebmBuffer())?.mime).toBe("video/webm");
    expect(isValidVideoBuffer(createFakeMp4Buffer(), "video/mp4")).toBe(true);
    expect(isValidVideoBuffer(Buffer.from("not a video file"), "video/mp4")).toBe(false);
  });

  test("getStatus fails closed without leaking client secret", () => {
    const empty = youtubeService.getStatus({});
    expect(empty.configured).toBe(false);
    expect(empty.missingEnv).toEqual(["YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET"]);

    const ok = youtubeService.getStatus({
      YOUTUBE_CLIENT_ID: "123456.apps.googleusercontent.com",
      YOUTUBE_CLIENT_SECRET: "GOCSPX-super-secret",
    });
    expect(ok.configured).toBe(true);
    expect(JSON.stringify(ok)).not.toContain("GOCSPX-super-secret");
  });

  test("buildAuthUrl generates Google OAuth2 consent URL with one-time CSRF state", () => {
    const env = {
      YOUTUBE_CLIENT_ID: "client-id-123",
      YOUTUBE_CLIENT_SECRET: "client-sec-456",
    };
    const { authUrl, state } = youtubeService.buildAuthUrl({ accountId: "yt_1", env });
    const parsed = new URL(authUrl);
    expect(parsed.origin).toBe("https://accounts.google.com");
    expect(parsed.searchParams.get("access_type")).toBe("offline");
    expect(parsed.searchParams.get("prompt")).toBe("consent");
    expect(parsed.searchParams.get("scope")).toContain("youtube.upload");

    // One-time consumption (replay rejected)
    expect(youtubeService.consumeOAuthState(state)).toBe("yt_1");
    expect(youtubeService.consumeOAuthState(state)).toBeNull();
  });

  test("buildVideoMetadata appends #Shorts for shorts format and forces private when publishAt is future", () => {
    const futureIso = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const meta = youtubeService.buildVideoMetadata({
      title: "Review Helm Bogo",
      description: "Cek link di deskripsi",
      format: "shorts",
      privacyStatus: "public",
      publishAt: futureIso,
      tags: ["helm", "#motor"],
    });
    expect(meta.format).toBe("shorts");
    expect(meta.snippet.description).toContain("#Shorts");
    expect(meta.snippet.tags).toEqual(["helm", "motor"]);
    expect(meta.status.privacyStatus).toBe("private");
    expect(meta.status.publishAt).toBe(futureIso);
  });

  test("uploadVideo performs 2-step resumable upload and returns Shorts URL", async () => {
    const mp4Path = path.join(tmpDir, "short.mp4");
    fs.writeFileSync(mp4Path, createFakeMp4Buffer());

    const calls = [];
    const fakeFetch = async (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        duplex: init.duplex,
        isStream: Boolean(init.body && typeof init.body.getReader === "function"),
      });
      if (calls.length === 1) {
        return {
          ok: true,
          status: 200,
          headers: new Map([
            ["location", "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=abc"],
          ]),
          text: async () => "",
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            id: "dQw4w9WgXcQ",
            status: { privacyStatus: "private" },
          }),
      };
    };

    const result = await youtubeService.uploadVideo(
      {
        accessToken: "ya29.fake-token",
        videoFilePath: mp4Path,
        title: "Tes Shorts",
        description: "Deskripsi singkat",
        format: "shorts",
        privacyStatus: "private",
      },
      { fetchImpl: fakeFetch },
    );

    expect(calls).toHaveLength(2);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].headers["X-Upload-Content-Type"]).toBe("video/mp4");
    expect(calls[1].method).toBe("PUT");
    expect(calls[1].duplex).toBe("half");
    expect(calls[1].isStream).toBe(true);
    expect(result.videoId).toBe("dQw4w9WgXcQ");
    expect(result.videoUrl).toBe("https://youtube.com/shorts/dQw4w9WgXcQ");
  });

  test("uploadVideo rejects non-video files before contacting Google", async () => {
    const badPath = path.join(tmpDir, "fake.mp4");
    fs.writeFileSync(badPath, "plain text pretending to be mp4");

    await expect(
      youtubeService.uploadVideo({
        accessToken: "ya29.fake",
        videoFilePath: badPath,
        title: "Invalid",
      }),
    ).rejects.toMatchObject({
      code: "YOUTUBE_VIDEO_FORMAT_INVALID",
      statusCode: 400,
    });
  });
});
