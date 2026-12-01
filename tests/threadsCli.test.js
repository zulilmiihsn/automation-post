const path = require("node:path");
const { parseCliArgs, resolveAccountId, resolveProfile } = require("../scripts/threads");

describe("Threads CLI", () => {
  test("parses safe posting flags", () => {
    const args = parseCliArgs([
      "--limit=99",
      "--listing-ids=4,2,4",
      "--dry-run",
      "--no-image",
      "--force",
      "--account-id=threads_1",
      "--delay-ms=0",
      "--topic=Berau",
    ]);

    expect(args).toMatchObject({
      limit: 10,
      listingIds: [4, 2],
      dryRun: true,
      includeImage: false,
      force: true,
      accountId: "threads_1",
      topic: "Berau",
    });
  });

  test("rejects a requested inter-post delay", () => {
    expect(() => parseCliArgs(["--delay-ms=1000"])).toThrow("Jeda antar posting tidak didukung");
  });

  test("rejects an empty requested topic", () => {
    expect(() => parseCliArgs(["--topic=  "])).toThrow("Topik Threads tidak boleh kosong");
  });

  test("resolves the default profile under the project root", () => {
    expect(resolveProfile("")).toBe(
      path.join(path.resolve(__dirname, ".."), "profiles", "threads"),
    );
  });

  test("normalizes account labels for database keys", () => {
    expect(resolveAccountId("Akun Threads Utama")).toBe("akun_threads_utama");
  });
});
