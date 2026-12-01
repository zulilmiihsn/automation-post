const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const {
  buildFullAccessConfig,
  buildProjectPrompt,
  cleanupProjectWorktree,
  isPrivatePath,
  parseStatusFiles,
  prepareProjectWorktree,
  runProjectHarness,
} = require("../src/services/projectHarness");

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@local",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@local",
    },
  });
}

describe("project harness worktree", () => {
  test("builds full-access config while protecting env and external dirs", () => {
    const config = buildFullAccessConfig();
    expect(config.permissions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: "*", effect: "allow" }),
        expect.objectContaining({ action: "read", resource: "*.env", effect: "deny" }),
        expect.objectContaining({ action: "external_directory", effect: "deny" }),
      ]),
    );
  });

  test("builds a project prompt with the worktree and task", () => {
    const prompt = buildProjectPrompt({
      instruction: "tambahkan test",
      worktreePath: "C:\\tmp\\wt",
    });
    expect(prompt).toContain("C:\\tmp\\wt");
    expect(prompt).toContain("tambahkan test");
    expect(prompt).toContain("Jangan commit");
  });

  test("classifies private paths and parses git status files", () => {
    expect(isPrivatePath(".env")).toBe(true);
    expect(isPrivatePath(".env.local")).toBe(true);
    expect(isPrivatePath(".env.example")).toBe(false);
    expect(isPrivatePath("data/seed.txt")).toBe(true);
    expect(isPrivatePath("src/data/file.js")).toBe(false);
    expect(parseStatusFiles("?? new.js\n M src/a.js\nR  old.js -> new2.js")).toEqual([
      "new.js",
      "src/a.js",
      "new2.js",
    ]);
  });

  test("copies current work, excludes ignored secrets, and makes a clean baseline", async () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), "project-harness-test-"));
    let prepared;
    try {
      fs.writeFileSync(path.join(repo, ".gitignore"), ".env\nnode_modules/\n", "utf8");
      fs.writeFileSync(path.join(repo, "index.js"), "old\n", "utf8");
      fs.writeFileSync(path.join(repo, "remove-me.js"), "remove\n", "utf8");
      fs.writeFileSync(path.join(repo, ".env"), "SECRET\n", "utf8");
      fs.mkdirSync(path.join(repo, "data"));
      fs.writeFileSync(path.join(repo, "data", "seed.txt"), "PRIVATE\n", "utf8");
      git(repo, ["init"]);
      git(repo, ["add", "."]);
      git(repo, ["add", "-f", ".env"]);
      git(repo, ["-c", "user.name=Test", "-c", "user.email=test@local", "commit", "-m", "init"]);

      fs.writeFileSync(path.join(repo, "index.js"), "new\n", "utf8");
      fs.writeFileSync(path.join(repo, "extra.js"), "extra\n", "utf8");
      fs.rmSync(path.join(repo, "remove-me.js"));

      prepared = await prepareProjectWorktree({ baseDir: repo, label: "test" });

      expect(fs.readFileSync(path.join(prepared.worktreePath, "index.js"), "utf8")).toBe("new\n");
      expect(fs.readFileSync(path.join(prepared.worktreePath, "extra.js"), "utf8")).toBe("extra\n");
      expect(fs.existsSync(path.join(prepared.worktreePath, ".env"))).toBe(false);
      expect(fs.existsSync(path.join(prepared.worktreePath, "data"))).toBe(false);
      expect(fs.existsSync(path.join(prepared.worktreePath, "remove-me.js"))).toBe(false);
      expect(git(prepared.worktreePath, ["status", "--porcelain"]).trim()).toBe("");
      expect(git(prepared.worktreePath, ["log", "-1", "--format=%s"]).trim()).toBe(
        "harness baseline",
      );
      expect(prepared.baseline).toMatch(/^[a-f0-9]{40}$/);
    } finally {
      if (prepared) await cleanupProjectWorktree(prepared);
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }, 30_000);

  test("rejects unsupported engines before creating a worktree", async () => {
    await expect(
      runProjectHarness({
        engine: "claude",
        instruction: "test",
      }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_ENGINE" });
  });
});
