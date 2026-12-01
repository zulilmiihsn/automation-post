jest.mock("../src/services/aiProvider", () => ({
  getAIConfig: jest.fn(() => ({
    provider: "groq",
    apiKey: "test-key",
    apiKeyEnv: "GROQ_API_KEY",
    baseURL: "https://example.invalid",
    model: "test-model",
    requestOptions: {},
  })),
}));
jest.mock("../src/services/aiClient", () => ({
  requestAICompletion: jest.fn(),
  resolveTimeout: jest.fn((_value, fallback) => fallback),
}));
jest.mock("../src/services/chatHarnessRunner", () => ({
  HARNESS_ENGINES: ["opencode", "claude", "codex"],
  generateHarnessJson: jest.fn(),
}));

const { requestAICompletion } = require("../src/services/aiClient");
const { generateHarnessJson } = require("../src/services/chatHarnessRunner");
const ChatAgentPlanner = require("../src/services/chatAgentPlanner");

const accounts = [
  { id: "akun_1", fbName: "Sandi" },
  { id: "akun_2", name: "Toko Dua" },
];

describe("chat agent planner", () => {
  beforeEach(() => {
    requestAICompletion.mockReset();
    generateHarnessJson.mockReset();
  });

  test("normalizes account ids, clamps thread limits, and deduplicates", () => {
    const plan = ChatAgentPlanner.normalizePlan(
      {
        summary: "Baca lalu draft.",
        steps: [
          { action: "read_threads", accountIds: ["akun_1", "akun_1"], limitPerAccount: 99 },
          { action: "draft_replies", accountIds: ["akun_2"], limitPerAccount: 0 },
        ],
      },
      accounts,
    );

    expect(plan.steps).toEqual([
      { action: "read_threads", accountIds: ["akun_1"], limitPerAccount: 30 },
      { action: "draft_replies", accountIds: ["akun_2"], limitPerAccount: 1 },
    ]);
  });

  test("rejects unknown accounts instead of silently using all accounts", () => {
    expect(() =>
      ChatAgentPlanner.normalizePlan(
        {
          summary: "Balas.",
          steps: [{ action: "draft_replies", accountIds: ["akun_lain"] }],
        },
        accounts,
      ),
    ).toThrow("Akun tidak dikenal");
  });

  test("rejects unsupported actions and empty account lists", () => {
    expect(() =>
      ChatAgentPlanner.normalizePlan(
        {
          summary: "Kirim.",
          steps: [{ action: "send_replies", accountIds: ["akun_1"] }],
        },
        accounts,
      ),
    ).toThrow("Aksi planner tidak didukung");
    expect(() =>
      ChatAgentPlanner.normalizePlan(
        {
          summary: "Balas.",
          steps: [{ action: "draft_replies", accountIds: [] }],
        },
        accounts,
      ),
    ).toThrow("tidak menyebut akun");
  });

  test("plans read then draft through the direct API", async () => {
    requestAICompletion.mockResolvedValue(
      JSON.stringify({
        summary: "Baca 10 thread tiap akun lalu buat draft.",
        steps: [
          { action: "read_threads", accountIds: ["akun_1", "akun_2"], limitPerAccount: 10 },
          { action: "draft_replies", accountIds: ["akun_1", "akun_2"], limitPerAccount: 10 },
        ],
      }),
    );

    const plan = await ChatAgentPlanner.planChatAgent({
      instruction: "baca 10 chat terakhir tiap akun lalu balas yang belum dibalas",
      accounts,
      engine: "api",
    });

    expect(plan.steps).toHaveLength(2);
    expect(requestAICompletion).toHaveBeenCalledTimes(1);
    expect(generateHarnessJson).not.toHaveBeenCalled();
  });

  test("uses a harness with the planner schema", async () => {
    generateHarnessJson.mockResolvedValue({
      summary: "Cari yang belum dibalas.",
      steps: [{ action: "list_unanswered", accountIds: ["akun_1"], limitPerAccount: 5 }],
    });

    const plan = await ChatAgentPlanner.planChatAgent({
      instruction: "cari chat yang belum dibalas",
      accounts,
      engine: "claude",
    });

    expect(plan.steps[0]).toEqual({
      action: "list_unanswered",
      accountIds: ["akun_1"],
      limitPerAccount: 5,
    });
    expect(generateHarnessJson).toHaveBeenCalledWith(
      expect.objectContaining({
        engine: "claude",
        schema: ChatAgentPlanner.PLAN_SCHEMA,
      }),
    );
  });

  test("rejects an unknown engine before calling a provider", async () => {
    await expect(
      ChatAgentPlanner.planChatAgent({
        instruction: "baca chat",
        accounts,
        engine: "bad",
      }),
    ).rejects.toMatchObject({ code: "INVALID_ENGINE" });
    expect(requestAICompletion).not.toHaveBeenCalled();
    expect(generateHarnessJson).not.toHaveBeenCalled();
  });
});
