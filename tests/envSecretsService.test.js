const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const envSecretsService = require("../src/services/envSecretsService");
const SettingsController = require("../src/web/controllers/SettingsController");

describe("envSecretsService & SettingsController secrets endpoints", () => {
  let tmpDir;
  let envPath;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "larisposting-env-"));
    envPath = path.join(tmpDir, ".env");
  });

  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test("getSafeSecretsSnapshot masks secrets and never leaks raw secret values", () => {
    const snapshot = envSecretsService.getSafeSecretsSnapshot({
      env: {
        SHOPEE_AFFILIATE_APP_ID: "173000123",
        SHOPEE_AFFILIATE_SECRET: "super_secret_shopee_key_99",
        GROQ_API_KEY: "gsk_very_secret_groq_token",
        AI_PROVIDER: "groq",
      },
    });

    const json = JSON.stringify(snapshot);
    expect(json).not.toContain("super_secret_shopee_key_99");
    expect(json).not.toContain("gsk_very_secret_groq_token");

    const shopee = snapshot.groups.find((g) => g.id === "shopee");
    expect(shopee.configured).toBe(true);
    const appIdField = shopee.fields.find((f) => f.key === "SHOPEE_AFFILIATE_APP_ID");
    const secretField = shopee.fields.find((f) => f.key === "SHOPEE_AFFILIATE_SECRET");
    expect(appIdField.value).toBe("173000123");
    expect(secretField.value).toBe("");
    expect(secretField.configured).toBe(true);
    expect(secretField.maskedValue).toContain("***");
  });

  test("updateSecrets writes atomically, preserves comments/unrelated keys, and syncs target env", () => {
    fs.writeFileSync(
      envPath,
      "# Keep comment\nPORT=3000\nSHOPEE_AFFILIATE_APP_ID=old_id\n",
      "utf8",
    );
    const fakeEnv = { PORT: "3000", SHOPEE_AFFILIATE_APP_ID: "old_id" };

    const result = envSecretsService.updateSecrets(
      {
        values: {
          SHOPEE_AFFILIATE_APP_ID: "new_id_88",
          SHOPEE_AFFILIATE_SECRET: "my_secret_88",
        },
      },
      { envPath, env: fakeEnv },
    );

    expect(result.updatedKeys).toEqual(["SHOPEE_AFFILIATE_APP_ID", "SHOPEE_AFFILIATE_SECRET"]);
    expect(fakeEnv.SHOPEE_AFFILIATE_APP_ID).toBe("new_id_88");
    expect(fakeEnv.SHOPEE_AFFILIATE_SECRET).toBe("my_secret_88");

    const disk = fs.readFileSync(envPath, "utf8");
    expect(disk).toContain("# Keep comment");
    expect(disk).toContain("PORT=3000");
    expect(disk).toContain("SHOPEE_AFFILIATE_APP_ID=new_id_88");
    expect(disk).toContain("SHOPEE_AFFILIATE_SECRET=my_secret_88");

    // Leaving secret blank preserves existing secret
    envSecretsService.updateSecrets(
      {
        values: {
          SHOPEE_AFFILIATE_APP_ID: "new_id_99",
          SHOPEE_AFFILIATE_SECRET: "",
        },
      },
      { envPath, env: fakeEnv },
    );
    expect(fakeEnv.SHOPEE_AFFILIATE_SECRET).toBe("my_secret_88");
  });

  test("deleteSecret removes key from .env and target env", () => {
    fs.writeFileSync(envPath, "PORT=3000\nSHOPEE_AFFILIATE_SECRET=abc123456\n", "utf8");
    const fakeEnv = { PORT: "3000", SHOPEE_AFFILIATE_SECRET: "abc123456" };

    envSecretsService.deleteSecret("SHOPEE_AFFILIATE_SECRET", { envPath, env: fakeEnv });
    expect(fakeEnv.SHOPEE_AFFILIATE_SECRET).toBeUndefined();
    const disk = fs.readFileSync(envPath, "utf8");
    expect(disk).toContain("PORT=3000");
    expect(disk).not.toContain("SHOPEE_AFFILIATE_SECRET");
  });

  test("rejects disallowed keys, newline injection, and invalid endpoint URLs", () => {
    expect(() =>
      envSecretsService.updateSecrets({ values: { PATH: "/tmp/evil" } }, { envPath, env: {} }),
    ).toThrow(/tidak diizinkan/i);

    expect(() =>
      envSecretsService.updateSecrets(
        { values: { SHOPEE_AFFILIATE_SECRET: "abc\nNODE_OPTIONS=--eval=1" } },
        { envPath, env: {} },
      ),
    ).toThrow(/baris baru/i);

    expect(() =>
      envSecretsService.updateSecrets(
        { values: { SHOPEE_AFFILIATE_ENDPOINT: "http://127.0.0.1/graphql" } },
        { envPath, env: {} },
      ),
    ).toThrow(/HTTPS/i);
  });

  test("SettingsController.getSecrets returns safe groups JSON", async () => {
    const res = {
      statusCode: 200,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        return this;
      },
    };
    await SettingsController.getSecrets({}, res);
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.body.groups)).toBe(true);
    expect(res.body.groups.map((g) => g.id)).toEqual([
      "shopee",
      "tiktok",
      "youtube",
      "ai",
      "supabase",
    ]);
  });
});
