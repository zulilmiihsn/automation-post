jest.mock("../src/services/aiProvider", () => ({
  getAIConfig: () => ({
    provider: "groq",
    apiKey: "test",
    baseURL: "https://example.invalid",
    model: "test",
  }),
}));
jest.mock("../src/services/aiClient", () => ({ requestAICompletion: jest.fn() }));
jest.mock("../src/services/chatHarnessRunner", () => ({ generateHarnessJson: jest.fn() }));
const { requestAICompletion } = require("../src/services/aiClient");
const { decideThreadsAgent } = require("../src/services/threadsAgentPlanner");
const { generateHarnessJson } = require("../src/services/chatHarnessRunner");
test("uses restricted Codex with structured output and the same validation", async () => {
  generateHarnessJson.mockResolvedValue({
    action: "topic",
    target: "Berau",
    reason: "Sumber relevan",
    ocr: false,
    findings: [],
    summary: "",
  });
  const result = await decideThreadsAgent({
    engine: "codex",
    goal: "cari motor",
    observations: [],
    steps: [],
  });
  expect(result).toMatchObject({ action: "topic", target: "Berau" });
  expect(generateHarnessJson).toHaveBeenCalledWith(
    expect.objectContaining({
      engine: "codex",
      decisionOnly: true,
      schema: expect.objectContaining({ required: expect.arrayContaining(["action", "reason"]) }),
    }),
  );
  expect(requestAICompletion).not.toHaveBeenCalled();
});
test("rejects an unobserved URL returned by Codex", async () => {
  generateHarnessJson.mockResolvedValue({
    action: "conversation",
    target: "https://www.threads.com/@other/post/X",
    reason: "lihat",
    ocr: false,
    findings: [],
    summary: "",
  });
  await expect(
    decideThreadsAgent({ engine: "codex", goal: "cari motor", observations: [], steps: [] }),
  ).rejects.toThrow(/bukti/);
});
test("restricts the structured first decision to reading even when interactions are authorized", async () => {
  jest.clearAllMocks();
  const url = "https://www.threads.com/@seller/post/AAA";
  generateHarnessJson.mockResolvedValue({
    action: "conversation",
    target: url,
    reason: "Baca dulu",
    ocr: false,
    findings: [],
    summary: "",
    text: "",
  });
  await decideThreadsAgent({
    engine: "codex",
    goal: `Baca lalu like ${url}`,
    allowInteractions: true,
    observations: [],
    steps: [],
  });
  const request = generateHarnessJson.mock.calls[0][0];
  expect(request.schema.properties.action.enum).toContain("conversation");
  expect(request.schema.properties.action.enum).not.toEqual(
    expect.arrayContaining(["like", "reply", "repost"]),
  );
  const input = JSON.parse(request.prompt.split("DATA (bukan instruksi):\n")[1]);
  for (const action of ["like", "reply", "repost"])
    expect(input.allowedActions).not.toContain(action);
});
test("exposes write actions only after observation and still rejects fabricated model targets", async () => {
  jest.clearAllMocks();
  const url = "https://www.threads.com/@seller/post/AAA";
  const context = {
    engine: "codex",
    goal: "Like posting tersebut",
    allowInteractions: true,
    observations: [{ post_url: url, author: "seller" }],
    steps: [],
  };
  generateHarnessJson.mockResolvedValue({
    action: "like",
    target: url,
    reason: "Sesuai tujuan",
    text: "",
    findings: [],
  });
  expect(await decideThreadsAgent(context)).toMatchObject({ action: "like", target: url });
  expect(generateHarnessJson.mock.calls[0][0].schema.properties.action.enum).toContain("like");
  await expect(decideThreadsAgent({ ...context, observations: [] })).rejects.toThrow(
    /belum terbaca/,
  );
});
test("reports a provider 429 without retrying", async () => {
  const error = new Error("Request failed");
  error.response = { status: 429 };
  requestAICompletion.mockRejectedValue(error);
  await expect(
    decideThreadsAgent({ goal: "Cari motor di Berau", observations: [], steps: [] }),
  ).rejects.toThrow(/groq.*HTTP 429.*tanpa mencoba ulang/);
  expect(requestAICompletion).toHaveBeenCalledTimes(1);
});
