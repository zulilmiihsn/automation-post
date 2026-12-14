process.env.NODE_ENV = "test";

const fs = require("node:fs");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");

jest.mock("node:child_process", () => ({ spawn: jest.fn() }));
jest.mock("../src/web/services/dataService", () => ({
  addLog: jest.fn(),
  addLogBatch: jest.fn(),
  setQueueState: jest.fn(),
  getAppConfig: jest.fn(() => ({})),
}));

const { spawn } = require("node:child_process");
const QueueService = require("../src/web/services/queueService");
const DataService = require("../src/web/services/dataService");

function makeFakeProcess() {
  const proc = new EventEmitter();
  proc.stdout = new PassThrough();
  proc.stderr = new PassThrough();
  proc.pid = 4242;
  proc.kill = jest.fn();
  return proc;
}

describe("QueueService exclusive automation lock", () => {
  let procs;

  beforeEach(() => {
    procs = [];
    spawn.mockImplementation(() => {
      const proc = makeFakeProcess();
      procs.push(proc);
      return proc;
    });
  });

  afterEach(() => {
    for (const proc of procs) proc.emit("close", 0);
    procs = [];
    spawn.mockReset();
    DataService.getAppConfig.mockReturnValue({});
  });

  test("read-only Threads checks use the same exclusive lock and pass only ID plus check token", () => {
    const threads = QueueService.getQueue("threads");
    expect(threads.startThreadsInteractionCheck(0, 3)).toBe(false);
    expect(threads.startThreadsInteractionCheck(7, -1)).toBe(false);
    expect(spawn).not.toHaveBeenCalled();
    expect(threads.startThreadsInteractionCheck(7, 3)).toBe(true);
    expect(spawn).toHaveBeenCalledWith(
      "node",
      [
        expect.stringMatching(/threads-interaction-check\.js$/),
        "--interaction-id=7",
        "--check-attempt=3",
      ],
      expect.any(Object),
    );
    expect(threads.startThreadsInteractionCheck(7, 4)).toBe(false);
    expect(QueueService.getQueue("marketplace").startFullAutomation("marketplace")).toBe(false);
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  test("blocks a different automation mode while one is running", () => {
    const marketplace = QueueService.getQueue("marketplace");
    const viral = QueueService.getQueue("viral");

    expect(marketplace.startFullAutomation("marketplace")).toBe(true);
    expect(viral.startFullAutomation("viral")).toBe(false);

    expect(QueueService.getRunningModes()).toEqual(["marketplace"]);
    expect(QueueService.isAnyRunning()).toBe(true);
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  test("does not launch a browser if configuration cannot be read", () => {
    const queue = QueueService.getQueue("all");
    DataService.getAppConfig.mockImplementationOnce(() => {
      throw new Error("database offline");
    });
    expect(queue.startFullAutomation()).toBe(false);
    expect(spawn).not.toHaveBeenCalled();
    expect(queue.getLogs().join("\n")).toContain("konfigurasi tidak bisa dibaca: database offline");
  });

  test("logs a failed state write and releases the lock when the child closes", () => {
    const queue = QueueService.getQueue("threads");
    expect(queue.startThreads({ accountId: 1 })).toBe(true);
    DataService.setQueueState.mockImplementationOnce(() => {
      throw new Error("disk penuh");
    });
    procs[0].emit("close", 0);
    expect(queue.getLogs().join("\n")).toContain(
      "Gagal menyimpan status antrean threads: disk penuh",
    );
    expect(queue.getStatus().isRunning).toBe(false);
  });

  test("keeps the lock until the child process closes after stop", () => {
    const marketplace = QueueService.getQueue("marketplace");

    expect(marketplace.startFullAutomation("marketplace")).toBe(true);
    expect(marketplace.stopAutomation()).toBe(true);

    // SIGTERM sudah dikirim, tetapi lock belum boleh dilepas.
    expect(procs[0].kill).toHaveBeenCalledWith("SIGTERM");
    expect(marketplace.isRunning).toBe(true);
    expect(QueueService.isAnyRunning()).toBe(true);

    procs[0].emit("close", 0);

    expect(marketplace.isRunning).toBe(false);
    expect(QueueService.isAnyRunning()).toBe(false);
    expect(QueueService.getRunningModes()).toEqual([]);
  });

  test("emits a successful done outcome for scheduler decisions", () => {
    const marketplace = QueueService.getQueue("marketplace");
    const done = jest.fn();
    marketplace.once("done", done);

    expect(marketplace.startFullAutomation("marketplace")).toBe(true);
    procs[0].emit("close", 0);

    expect(done).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "marketplace",
        code: 0,
        manual: false,
        success: true,
      }),
    );
  });

  test("emits a failed done outcome for a non-zero child exit", () => {
    const marketplace = QueueService.getQueue("marketplace");
    const done = jest.fn();
    marketplace.once("done", done);

    expect(marketplace.startFullAutomation("marketplace")).toBe(true);
    procs[0].emit("close", 1);

    expect(done).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "marketplace",
        code: 1,
        manual: false,
        success: false,
      }),
    );
  });

  test("passes configured sundul max and titles through a temp JSON file", () => {
    DataService.getAppConfig.mockReturnValue({
      headless_mode: "1",
      sundul_max_actions: "7",
    });
    const sundul = QueueService.getQueue("sundul");

    expect(sundul.startSundul(["Honda Beat, 2024"], "Akun 1", "profiles/akun_1", "akun_1")).toBe(
      true,
    );

    const args = spawn.mock.calls[0][1];
    expect(args).toContain("--max=7");
    const titlesArg = args.find((arg) => arg.startsWith("--titles-file="));
    expect(titlesArg).toBeDefined();

    const titlesFile = titlesArg.slice("--titles-file=".length);
    expect(JSON.parse(fs.readFileSync(titlesFile, "utf8"))).toEqual(["Honda Beat, 2024"]);

    procs[0].emit("close", 0);
    expect(fs.existsSync(titlesFile)).toBe(false);
  });

  test("threads passes bounded listing selection and profile env", () => {
    const threads = QueueService.getQueue("threads");

    expect(
      threads.startThreads({
        limit: 99,
        listingIds: ["4", "x", 2],
        accountId: "threads_1",
        profileDir: "profiles/threads_accounts/threads_1",
        accountName: "Threads Utama",
        headless: true,
        force: true,
        topic: "Berau",
      }),
    ).toBe(true);

    const args = spawn.mock.calls[0][1];
    expect(args).toContain("--limit=10");
    expect(args).toContain("--listing-ids=4,2");
    expect(args).toContain("--account-id=threads_1");
    expect(args).toContain("--headless");
    expect(args).toContain("--force");
    expect(args).toContain("--topic=Berau");
    expect(spawn.mock.calls[0][2].env.THREADS_PROFILE_DIR).toBe(
      "profiles/threads_accounts/threads_1",
    );
    expect(spawn.mock.calls[0][2].env.THREADS_ACCOUNT_NAME).toBe("Threads Utama");
  });

  test("scraper uses the same lock and receives profile and group env", () => {
    const marketplace = QueueService.getQueue("marketplace");
    const scraper = QueueService.getQueue("scraper");

    expect(marketplace.startFullAutomation("marketplace")).toBe(true);
    expect(scraper.startScraper("https://www.facebook.com/item/1", "profiles/akun_1", 9)).toBe(
      false,
    );

    procs[0].emit("close", 0);

    expect(scraper.startScraper("https://www.facebook.com/item/1", "profiles/akun_1", 9)).toBe(
      true,
    );

    const spawnCall = spawn.mock.calls[1];
    expect(spawnCall[0]).toBe("node");
    expect(spawnCall[1][0]).toContain("scraper.js");
    expect(spawnCall[2].env.SCRAPER_PROFILE_DIR).toBe("profiles/akun_1");
    expect(spawnCall[2].env.SCRAPER_GROUP_ID).toBe("9");
  });

  test("setExternalBusy marks automation running with dm mode and resets when cleared", () => {
    QueueService.setExternalBusy(true);
    try {
      expect(QueueService.isAnyRunning()).toBe(true);
      expect(QueueService.getRunningModes()).toContain("dm");
    } finally {
      QueueService.setExternalBusy(false);
    }
    expect(QueueService.isAnyRunning()).toBe(false);
    expect(QueueService.getRunningModes()).not.toContain("dm");
  });
});
