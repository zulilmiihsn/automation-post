jest.mock("../src/services/aiChatService", () => ({
  generateReply: jest.fn(),
}));
jest.mock("../src/services/chatHarnessRunner", () => ({
  HARNESS_ENGINES: ["opencode", "claude", "codex"],
  generateHarnessReply: jest.fn(),
}));

const AIChatService = require("../src/services/aiChatService");
const { generateHarnessReply } = require("../src/services/chatHarnessRunner");
const {
  generateReply,
  normalizeEngine,
  normalizeReply,
} = require("../src/services/chatReplyService");

describe("chat reply providers", () => {
  beforeEach(() => {
    AIChatService.generateReply.mockReset();
    generateHarnessReply.mockReset();
  });

  test("uses the direct API by default", async () => {
    AIChatService.generateReply.mockResolvedValue("Masih ada, bosku.");

    const result = await generateReply({ buyerMessage: "Masih ada?", username: "Eka" });

    expect(result).toEqual({ reply: "Masih ada, bosku.", engine: "api" });
    expect(AIChatService.generateReply).toHaveBeenCalledWith("Masih ada?", {}, [], {
      username: "Eka",
      followup: false,
    });
  });

  test("sends a JSON-only prompt to a selected harness", async () => {
    generateHarnessReply.mockResolvedValue("Masih ada, bosku.");

    const result = await generateReply({
      buyerMessage: "Masih ada?",
      engine: "claude",
      history: [{ text: "Halo", isOutgoing: false }],
    });

    expect(result).toEqual({ reply: "Masih ada, bosku.", engine: "claude" });
    const request = generateHarnessReply.mock.calls[0][0];
    expect(request.engine).toBe("claude");
    expect(request.prompt).toContain('"reply"');
    expect(request.prompt).toContain("Pesan pembeli");
    expect(request.prompt).not.toContain("MEMO:");
  });

  test("rejects unknown engines and empty buyer messages", async () => {
    await expect(generateReply({ buyerMessage: "Halo", engine: "other" })).rejects.toMatchObject({
      code: "INVALID_ENGINE",
    });
    await expect(generateReply({ buyerMessage: "   " })).rejects.toMatchObject({
      code: "MISSING_MESSAGE",
    });
  });

  test("rejects replies that exceed the chat length policy", async () => {
    AIChatService.generateReply.mockResolvedValue(Array(21).fill("kata").join(" "));
    await expect(generateReply({ buyerMessage: "Halo" })).rejects.toMatchObject({
      code: "AI_API_FAILED",
    });

    generateHarnessReply.mockResolvedValue(Array(21).fill("kata").join(" "));
    await expect(generateReply({ buyerMessage: "Halo", engine: "opencode" })).rejects.toMatchObject(
      { code: "INVALID_REPLY" },
    );
  });

  test("normalizes engine and reply values", () => {
    expect(normalizeEngine(" Claude ")).toBe("claude");
    expect(normalizeReply("  Masih ada.  ")).toBe("Masih ada.");
    expect(normalizeReply("")).toBeNull();
    expect(normalizeReply("x".repeat(301))).toBeNull();
  });
});
