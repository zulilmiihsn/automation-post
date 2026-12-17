const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const secretBox = require("../src/utils/secretBox");
const { db } = require("../src/web/services/database");
const { ensureSchema } = require("../src/web/services/databaseSchema");
const YouTubeStore = require("../src/web/services/youtubeStore");

describe("secretBox AES-256-GCM encryption at rest", () => {
  let tmpDir;
  let keyPath;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "larisposting-key-"));
    keyPath = path.join(tmpDir, ".secret.key");
    secretBox.clearKeyCache();
  });

  afterEach(() => {
    secretBox.clearKeyCache();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test("encrypts and decrypts roundtrip with unique random IV per call", () => {
    const plain = "1//0gSuperSecretRefreshToken";
    const c1 = secretBox.encryptSecret(plain, { keyPath });
    const c2 = secretBox.encryptSecret(plain, { keyPath });

    expect(c1.startsWith("enc:v1:")).toBe(true);
    expect(c2.startsWith("enc:v1:")).toBe(true);
    expect(c1).not.toBe(c2);
    expect(c1).not.toContain(plain);
    expect(secretBox.decryptSecret(c1, { keyPath })).toBe(plain);
    expect(secretBox.decryptSecret(c2, { keyPath })).toBe(plain);
  });

  test("fails closed when ciphertext or auth tag is tampered", () => {
    const enc = secretBox.encryptSecret("ya29.access-token", { keyPath });
    const tampered = `${enc.slice(0, -2)}${enc.endsWith("00") ? "ff" : "00"}`;
    expect(() => secretBox.decryptSecret(tampered, { keyPath })).toThrow();
  });

  test("passes through legacy plaintext values cleanly", () => {
    expect(secretBox.decryptSecret("legacy-plain-token", { keyPath })).toBe("legacy-plain-token");
    expect(secretBox.decryptSecret("", { keyPath })).toBe("");
  });

  test("youtube_accounts stores encrypted tokens in SQLite and decrypts on credential lookup", () => {
    ensureSchema(db);
    const acc = YouTubeStore.addYouTubeAccount("Enc Test Channel");
    try {
      YouTubeStore.saveYouTubeOAuthTokens(acc.id, {
        refreshToken: "1//raw-refresh-never-plain",
        accessToken: "ya29.raw-access-never-plain",
        tokenExpiresAt: Date.now() + 3600_000,
        channelId: "UCenc123",
        channelTitle: "Encrypted Channel",
      });

      const rawRow = db
        .prepare("SELECT refresh_token, access_token FROM youtube_accounts WHERE id = ?")
        .get(acc.id);
      expect(rawRow.refresh_token.startsWith("enc:v1:")).toBe(true);
      expect(rawRow.access_token.startsWith("enc:v1:")).toBe(true);
      expect(rawRow.refresh_token).not.toContain("raw-refresh-never-plain");

      const creds = YouTubeStore.getYouTubeAccountCredentials(acc.id);
      expect(creds.refresh_token).toBe("1//raw-refresh-never-plain");
      expect(creds.access_token).toBe("ya29.raw-access-never-plain");
    } finally {
      YouTubeStore.deleteYouTubeAccount(acc.id);
    }
  });
});
