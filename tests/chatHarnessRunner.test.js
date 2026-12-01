const {
  HARNESS_ENGINES,
  buildClaudeArgs,
  buildCodexArgs,
  buildHarnessEnv,
  buildOpenCodeArgs,
  extractReply,
  parseClaudeJson,
  parseClaudeOutput,
  parseCodexJson,
  parseCodexOutput,
  parseOpenCodeJson,
  parseOpenCodeOutput,
} = require("../src/services/chatHarnessRunner");

describe("chat harness runner", () => {
  test("supports only the three configured harness engines", () => {
    expect(HARNESS_ENGINES).toEqual(["opencode", "claude", "codex"]);
  });

  test("builds isolated OpenCode arguments without auto-approval", () => {
    const args = buildOpenCodeArgs({ model: "opencode/test-model", prompt: "DATA CHAT" });

    expect(args.slice(0, 3)).toEqual(["run", "--format", "json"]);
    expect(args).toContain("--model");
    expect(args.at(-1)).toBe("DATA CHAT");
    expect(args).not.toContain("--auto");
  });

  test("builds standalone full-access OpenCode arguments for project worktrees", () => {
    const args = buildOpenCodeArgs({
      model: "opencode/test-model",
      prompt: "DATA PROJECT",
      standalone: true,
      auto: true,
    });

    expect(args.slice(0, 3)).toEqual(["run", "--format", "json"]);
    expect(args).toContain("--standalone");
    expect(args).toContain("--auto");
    expect(args.at(-1)).toBe("DATA PROJECT");
  });

  test("builds restricted Claude arguments", () => {
    const args = buildClaudeArgs({ model: "haiku" });
    const toolsIndex = args.indexOf("--tools");

    expect(toolsIndex).toBeGreaterThan(-1);
    expect(args[toolsIndex + 1]).toBe("");
    expect(args).toContain("--permission-mode");
    expect(args).toContain("--safe-mode");
    expect(args).toContain("--strict-mcp-config");
    expect(args).toContain("--no-session-persistence");
    expect(args).toContain("--json-schema");
    expect(args.join(" ")).not.toContain("dangerously");
  });

  test("builds read-only Codex arguments", () => {
    const args = buildCodexArgs({
      model: "test-model",
      schemaPath: "C:\\tmp\\schema.json",
      outputPath: "C:\\tmp\\output.json",
    });

    expect(args.slice(0, 2)).toEqual(["exec", "--sandbox"]);
    expect(args).toContain("read-only");
    expect(args).toContain("--ephemeral");
    expect(args).toContain("--ignore-user-config");
    expect(args).toContain("--ignore-rules");
    expect(args.at(-1)).toBe("-");
    expect(args.join(" ")).not.toContain("danger-full-access");
    expect(args.join(" ")).not.toContain("--yolo");
  });

  test("disables Codex execution and external tools in decision-only mode", () => {
    const args = buildCodexArgs({
      schemaPath: "schema.json",
      outputPath: "output.json",
      decisionOnly: true,
    });
    for (const feature of [
      "shell_tool",
      "unified_exec",
      "browser_use",
      "computer_use",
      "apps",
      "multi_agent",
      "plugins",
      "hooks",
    ]) {
      const index = args.indexOf(feature);
      expect(index).toBeGreaterThan(0);
      expect(args[index - 1]).toBe("--disable");
    }
    expect(args).toContain('web_search="disabled"');
    expect(args).toContain('approval_policy="never"');
    expect(args).toContain("read-only");
  });

  test("does not leak application secrets into the harness environment", () => {
    const previous = {
      GROQ_API_KEY: process.env.GROQ_API_KEY,
      FACEBOOK_COOKIE: process.env.FACEBOOK_COOKIE,
      ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
      OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    };
    process.env.GROQ_API_KEY = "secret-groq";
    process.env.FACEBOOK_COOKIE = "secret-facebook";
    process.env.ANTHROPIC_API_KEY = "secret-anthropic";
    process.env.OPENAI_API_KEY = "secret-openai";

    try {
      const env = buildHarnessEnv({ OPENCODE_PERMISSION: '{"*":"deny"}' });
      expect(env.GROQ_API_KEY).toBeUndefined();
      expect(env.FACEBOOK_COOKIE).toBeUndefined();
      expect(env.ANTHROPIC_API_KEY).toBeUndefined();
      expect(env.OPENAI_API_KEY).toBeUndefined();
      expect(env.OPENCODE_PERMISSION).toBe('{"*":"deny"}');
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  test("parses OpenCode JSON event streams", () => {
    const stdout = [
      JSON.stringify({ type: "step_start", part: { type: "step-start" } }),
      JSON.stringify({ type: "text", part: { type: "text", text: '{"reply":"Masih ada."}' } }),
    ].join("\n");

    expect(parseOpenCodeOutput(stdout)).toBe("Masih ada.");
  });

  test("surfaces OpenCode error events", () => {
    expect(() =>
      parseOpenCodeOutput(
        JSON.stringify({
          type: "error",
          error: { message: "Harness auth failed" },
        }),
      ),
    ).toThrow("Harness auth failed");
  });

  test("parses Claude structured output and plain result", () => {
    expect(
      parseClaudeOutput(
        JSON.stringify({
          structured_output: { reply: "Masih ada." },
        }),
      ),
    ).toBe("Masih ada.");
    expect(parseClaudeOutput(JSON.stringify({ result: "Masih ada." }))).toBe("Masih ada.");
    expect(parseClaudeOutput("Masih ada.")).toBe("Masih ada.");
  });

  test("parses Codex final messages", () => {
    const stdout = JSON.stringify({
      type: "item.completed",
      item: { type: "agent_message", text: '{"reply":"Masih ada."}' },
    });
    expect(parseCodexOutput({ stdout })).toBe("Masih ada.");

    const plain = JSON.stringify({
      type: "item.completed",
      item: { type: "agent_message", text: "Masih ada." },
    });
    expect(parseCodexOutput({ stdout: plain })).toBe("Masih ada.");
  });

  test("accepts fenced JSON from a harness", () => {
    expect(extractReply('```json\n{"reply":"Masih ada."}\n```')).toBe("Masih ada.");
  });

  test("parses generic JSON objects for planner output", () => {
    expect(
      parseClaudeJson(
        JSON.stringify({
          structured_output: { summary: "Cari.", steps: [] },
        }),
      ),
    ).toEqual({ summary: "Cari.", steps: [] });
    expect(
      parseOpenCodeJson(
        JSON.stringify({
          type: "text",
          part: { type: "text", text: '{"summary":"Cari.","steps":[]}' },
        }),
      ),
    ).toEqual({ summary: "Cari.", steps: [] });
    expect(
      parseCodexJson({
        stdout: JSON.stringify({
          type: "item.completed",
          item: { type: "agent_message", text: '{"summary":"Cari.","steps":[]}' },
        }),
      }),
    ).toEqual({ summary: "Cari.", steps: [] });
  });

  test("accepts a custom Claude JSON schema", () => {
    const schema = { type: "object", properties: { summary: { type: "string" } } };
    const args = buildClaudeArgs({ model: "haiku", schema });
    const schemaIndex = args.indexOf("--json-schema");

    expect(JSON.parse(args[schemaIndex + 1])).toEqual(schema);
  });
});
