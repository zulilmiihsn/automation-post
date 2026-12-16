const { makePage } = require("./helpers/threadsDmTestHarness");

describe("ThreadsController DM guards", () => {
  function loadController({
    openThreadsSession,
    generateReply = jest.fn(),
    getThreadsReplyAccountUsername = jest.fn().mockResolvedValue("mythreads"),
    dataService = {},
  } = {}) {
    let ThreadsController;
    let ThreadsDmController;
    const mockDataService = {
      getThreadsAccount: jest.fn().mockResolvedValue({
        id: "acc1",
        name: "Threads 1",
        profile: "p1",
        linked: 1,
        is_active: 1,
        username: "mythreads",
      }),
      getThreadsAccounts: jest.fn().mockResolvedValue([
        {
          id: "acc1",
          name: "Threads 1",
          profile: "p1",
          linked: 1,
          is_active: 1,
          username: "mythreads",
        },
      ]),
      reserveThreadsDm: jest.fn().mockReturnValue(true),
      updateThreadsDmAttempt: jest.fn().mockReturnValue(true),
      upsertThreadsDmThread: jest.fn().mockReturnValue("k42"),
      getThreadsDmThreadByUsername: jest.fn().mockReturnValue(null),
      addThreadsDmMessage: jest.fn().mockReturnValue(1),
      getThreadsDmFollowupCandidates: jest.fn().mockReturnValue([]),
      bumpThreadsDmFollowup: jest.fn().mockReturnValue(true),
      ...dataService,
    };
    jest.isolateModules(() => {
      jest.doMock("../src/services/threadsReplies", () => ({
        ...jest.requireActual("../src/services/threadsReplies"),
        getThreadsReplyAccountUsername,
      }));
      const actualBrowser = jest.requireActual("../src/services/threadsBrowser");
      jest.doMock("../src/web/services/dataService", () => mockDataService);
      jest.doMock("../src/web/services/queueService", () => ({
        isAnyRunning: jest.fn(() => false),
      }));
      jest.doMock("../src/web/services/threadsInteractionStore", () => ({}));
      jest.doMock("../src/services/threadsBrowser", () => ({
        ...actualBrowser,
        openThreadsSession,
      }));
      jest.doMock("../src/services/chatReplyService", () => ({
        generateReply,
      }));
      ThreadsDmController = require("../src/web/controllers/ThreadsDmController");
      ThreadsController = require("../src/web/controllers/ThreadsController");
    });
    return { ThreadsController, ThreadsDmController, mockDataService };
  }

  function makeRes() {
    return {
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
  }

  test("threadUrl mode fails closed (409) before reading/reserving when header username is missing", async () => {
    const page = makePage({
      url: "https://www.threads.com/messages/t/42",
      rows: [{ text: "Apa masih ada?", justify: "flex-start" }],
    });
    const { ThreadsController, mockDataService } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
    });

    const res = makeRes();
    await ThreadsController.sendDmMessage(
      {
        body: {
          accountId: "acc1",
          threadUrl: "https://www.threads.com/messages/t/42",
          text: "Halo kak",
        },
      },
      res,
    );
    expect(res.statusCode).toBe(409);
    expect(mockDataService.reserveThreadsDm).not.toHaveBeenCalled();
    expect(page.state.presses).toBe(0);
  });

  test("threadUrl mode verifies header counterpart and persists real messageId on verified send", async () => {
    const page = makePage({
      url: "https://www.threads.com/messages/t/42",
      rows: [{ text: "Apa masih ada?", justify: "flex-start" }],
      recipientOk: true,
    });
    const origEval = page.evaluate;
    page.evaluate = async (script) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_HEADER")) return "buyer123";
      return origEval(script);
    };

    const { ThreadsController, mockDataService } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
    });

    const res = makeRes();
    await ThreadsController.sendDmMessage(
      {
        body: {
          accountId: "acc1",
          threadUrl: "https://www.threads.com/messages/t/42",
          text: "Halo kak",
        },
      },
      res,
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.deliveryVerified).toBe(true);
    expect(res.body.messageId).toMatch(/^[a-f0-9]{32}$/);
    expect(mockDataService.updateThreadsDmAttempt).toHaveBeenCalledWith(
      "acc1",
      "https://www.threads.com/messages/t/42",
      expect.any(String),
      "submitted",
    );
    expect(mockDataService.addThreadsDmMessage).toHaveBeenCalledWith("k42", "bot", "Halo kak", {
      messageId: res.body.messageId,
      directionVerified: true,
    });
  });

  test("username mode keeps already-sent exact-text guard before reserving", async () => {
    const page = makePage({
      url: "https://www.threads.com/messages",
      inbox: {
        rows: [{ href: "/messages/t/42", username: "buyer123", preview: "Masih ada kak" }],
        emptyInbox: false,
        emptyRequests: false,
      },
      rows: [{ text: "Masih ada kak", justify: "flex-end" }],
      recipientOk: true,
    });
    const origEval = page.evaluate;
    page.evaluate = async (script) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_HEADER")) return "buyer123";
      return origEval(script);
    };

    const { ThreadsController, mockDataService } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
    });

    const res = makeRes();
    await ThreadsController.sendDmMessage(
      {
        body: {
          accountId: "acc1",
          username: "buyer123",
          text: "Masih ada kak",
        },
      },
      res,
    );
    expect(res.statusCode).toBe(409);
    expect(mockDataService.reserveThreadsDm).not.toHaveBeenCalled();
    expect(page.state.presses).toBe(0);
  });

  test("username mode canonicalizes existing inbox thread URL for reservation and persists verified messageId", async () => {
    const crypto = require("node:crypto");
    const page = makePage({
      url: "https://www.threads.com/messages",
      inbox: {
        rows: [{ href: "/messages/t/42", username: "buyer123", preview: "Apa masih ada?" }],
        emptyInbox: false,
        emptyRequests: false,
      },
      rows: [{ text: "Apa masih ada?", justify: "flex-start" }],
      recipientOk: true,
    });
    const origEval = page.evaluate;
    page.evaluate = async (script) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_HEADER")) return "buyer123";
      return origEval(script);
    };

    const { ThreadsController, mockDataService } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
    });

    const res = makeRes();
    await ThreadsController.sendDmMessage(
      {
        body: {
          accountId: "acc1",
          username: "@Buyer123",
          text: "Masih ada kak",
        },
      },
      res,
    );

    const expectedMessageId = crypto
      .createHash("sha1")
      .update(
        ["https://www.threads.com/messages/t/42", "in", "Apa masih ada?", 0].join("\0"),
        "utf8",
      )
      .digest("hex")
      .slice(0, 32);
    const expectedIncomingHash = crypto
      .createHash("sha256")
      .update(`${expectedMessageId}\0Apa masih ada?`, "utf8")
      .digest("hex");
    expect(res.statusCode).toBe(200);
    expect(res.body.deliveryVerified).toBe(true);
    expect(res.body.messageId).toMatch(/^[a-f0-9]{32}$/);
    expect(mockDataService.reserveThreadsDm).toHaveBeenCalledWith(
      "acc1",
      "https://www.threads.com/messages/t/42",
      expectedIncomingHash,
    );
    expect(mockDataService.updateThreadsDmAttempt).toHaveBeenCalledWith(
      "acc1",
      "https://www.threads.com/messages/t/42",
      expectedIncomingHash,
      "submitted",
    );
    expect(mockDataService.upsertThreadsDmThread).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: "acc1",
        username: "buyer123",
        href: "https://www.threads.com/messages/t/42",
      }),
    );
    expect(mockDataService.addThreadsDmMessage).toHaveBeenCalledWith(
      "k42",
      "bot",
      "Masih ada kak",
      {
        messageId: res.body.messageId,
        directionVerified: true,
      },
    );
  });

  test("username mode reserves under final canonical URL after genuinely new conversation send", async () => {
    const crypto = require("node:crypto");
    const page = makePage({
      url: "https://www.threads.com/messages",
      inbox: { rows: [], emptyInbox: true, emptyRequests: false },
      rows: [],
      recipientOk: true,
      appendOnEnter: true,
      urlAfterEnter: "https://www.threads.com/messages/t/88",
    });
    const searchInput = {
      count: async () => 1,
      nth: () => searchInput,
      boundingBox: async () => ({ x: 460, y: 60, width: 200, height: 32 }),
      click: async () => {},
      fill: async () => {},
    };
    const origLocator = page.locator;
    page.locator = (selector) =>
      selector === 'input[placeholder="Search"]' ? searchInput : origLocator(selector);
    const origEval = page.evaluate;
    page.evaluate = async (script, arg) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_FIND_TO_SEARCH_INPUT")) return { count: 1, index: 0 };
      if (source.includes("target.click()")) return true;
      return origEval(script, arg);
    };

    const { ThreadsController, mockDataService } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
    });

    const res = makeRes();
    await ThreadsController.sendDmMessage(
      {
        body: {
          accountId: "acc1",
          username: "newbuyer",
          text: "Halo kak",
        },
      },
      res,
    );

    const expectedHash = crypto
      .createHash("sha256")
      .update("new\0newbuyer\0\0Halo kak", "utf8")
      .digest("hex");
    expect(res.statusCode).toBe(200);
    expect(res.body.deliveryVerified).toBe(true);
    expect(mockDataService.reserveThreadsDm).toHaveBeenCalledWith(
      "acc1",
      "https://www.threads.com/messages/new/@newbuyer",
      expectedHash,
    );
    expect(mockDataService.reserveThreadsDm).toHaveBeenCalledWith(
      "acc1",
      "https://www.threads.com/messages/t/88",
      expectedHash,
    );
    expect(mockDataService.updateThreadsDmAttempt).toHaveBeenCalledWith(
      "acc1",
      "https://www.threads.com/messages/t/88",
      expectedHash,
      "submitted",
    );
    expect(mockDataService.addThreadsDmMessage).toHaveBeenCalledWith("k42", "bot", "Halo kak", {
      messageId: res.body.messageId,
      directionVerified: true,
    });
  });

  test("runDmFollowup leaves attempt unverified and does not bump when deliveryVerified is false", async () => {
    const page = makePage({
      url: "https://www.threads.com/messages/t/42",
      rows: [{ text: "Masih berminat kak?", justify: "flex-end" }],
      appendOnEnter: false,
      recipientOk: true,
    });
    const origEval = page.evaluate;
    page.evaluate = async (script) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_HEADER")) return "buyer123";
      return origEval(script);
    };

    const { ThreadsController, mockDataService } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
      generateReply: jest.fn().mockResolvedValue({ reply: "Halo kak, ada update?" }),
      dataService: {
        getThreadsDmFollowupCandidates: jest.fn().mockReturnValue([
          {
            key: "k42",
            account_id: "acc1",
            username: "buyer123",
            href: "https://www.threads.com/messages/t/42",
          },
          {
            key: "k43",
            account_id: "acc1",
            username: "buyer456",
            href: "https://www.threads.com/messages/t/43",
          },
        ]),
      },
    });

    const res = makeRes();
    await ThreadsController.runDmFollowup({}, res);

    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual({
      success: false,
      error: expect.any(String),
      handled: 0,
      uncertain: true,
    });
    expect(mockDataService.updateThreadsDmAttempt).toHaveBeenCalledTimes(1);
    expect(mockDataService.updateThreadsDmAttempt).toHaveBeenCalledWith(
      "acc1",
      "https://www.threads.com/messages/t/42",
      expect.any(String),
      "unverified",
    );
    expect(mockDataService.reserveThreadsDm).toHaveBeenCalledTimes(1);
    expect(mockDataService.addThreadsDmMessage).toHaveBeenCalledWith(
      "k42",
      "bot",
      "Halo kak, ada update?",
      {
        messageId: null,
        directionVerified: false,
      },
    );
    expect(mockDataService.bumpThreadsDmFollowup).not.toHaveBeenCalled();
  });

  test("runDmFollowup bumps counter and persists messageId when deliveryVerified is true", async () => {
    const page = makePage({
      url: "https://www.threads.com/messages/t/42",
      rows: [{ text: "Masih berminat kak?", justify: "flex-end" }],
      appendOnEnter: true,
      recipientOk: true,
    });
    const origEval = page.evaluate;
    page.evaluate = async (script) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_HEADER")) return "buyer123";
      return origEval(script);
    };

    const { ThreadsController, mockDataService } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
      generateReply: jest.fn().mockResolvedValue({ reply: "Unit masih ready ya kak" }),
      dataService: {
        getThreadsDmFollowupCandidates: jest.fn().mockReturnValue([
          {
            key: "k42",
            account_id: "acc1",
            username: "buyer123",
            href: "https://www.threads.com/messages/t/42",
          },
        ]),
      },
    });

    const res = makeRes();
    await ThreadsController.runDmFollowup({}, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true, handled: 1, uncertain: false });
    expect(mockDataService.updateThreadsDmAttempt).toHaveBeenCalledWith(
      "acc1",
      "https://www.threads.com/messages/t/42",
      expect.any(String),
      "submitted",
    );
    expect(mockDataService.addThreadsDmMessage).toHaveBeenCalledWith(
      "k42",
      "bot",
      "Unit masih ready ya kak",
      {
        messageId: expect.stringMatching(/^[a-f0-9]{32}$/),
        directionVerified: true,
      },
    );
    expect(mockDataService.bumpThreadsDmFollowup).toHaveBeenCalledWith("k42");
  });

  test("syncDmThreads reads header username before scrolling and sets overwriteUsername accordingly", async () => {
    const callOrder = [];
    const page = makePage({
      url: "https://www.threads.com/messages",
      inbox: {
        rows: [
          { href: "/messages/t/71", username: "Budi Display", preview: "Halo 1" },
          { href: "/messages/t/72", username: "Siti", preview: "Halo 2" },
        ],
        emptyInbox: false,
        emptyRequests: true,
      },
      rows: [{ text: "Halo kak", justify: "flex-start" }],
    });
    const origEval = page.evaluate;
    page.evaluate = async (script, arg) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_HEADER")) {
        callOrder.push(`header:${page.url()}`);
        return page.url().endsWith("/71") ? "budi_canonical" : null;
      }
      if (source.includes("THREADS_DM_SCROLL_BOTTOM")) {
        callOrder.push(`scroll:${page.url()}`);
        return { scrollable: false, atBottom: true };
      }
      return origEval(script, arg);
    };

    const { ThreadsController, mockDataService } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
      dataService: {
        getThreadsAccounts: jest.fn().mockResolvedValue([
          {
            id: "acc1",
            name: "Threads 1",
            profile: "p1",
            linked: 1,
            is_active: 1,
            username: "mythreads",
          },
        ]),
        listThreadsDmThreads: jest.fn().mockReturnValue([]),
      },
    });

    const res = makeRes();
    await ThreadsController.syncDmThreads({}, res);

    expect(res.statusCode).toBe(200);
    expect(callOrder.indexOf("header:https://www.threads.com/messages/t/71")).toBeLessThan(
      callOrder.indexOf("scroll:https://www.threads.com/messages/t/71"),
    );
    expect(mockDataService.upsertThreadsDmThread).toHaveBeenCalledTimes(1);
    expect(mockDataService.upsertThreadsDmThread).toHaveBeenCalledWith(
      expect.objectContaining({
        href: "https://www.threads.com/messages/t/71",
        username: "budi_canonical",
        overwriteUsername: true,
      }),
    );
    expect(res.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          threadUrl: "https://www.threads.com/messages/t/72",
          error: expect.stringContaining("/messages/t/72"),
        }),
      ]),
    );
  });

  test("username mode guardHash blocks duplicate retry, allows new repeated buyer message, blocks unknown-bubble retry, and rolls back on throw", async () => {
    const crypto = require("node:crypto");
    const firstGuardHash = crypto
      .createHash("sha256")
      .update(["u", "buyer123", "Apa masih ada?", "1", "Masih ada kak"].join("\0"), "utf8")
      .digest("hex");

    // 1. Duplicate retry on same 1st occurrence -> blocked 409
    const makeThreadPage = (rows) => {
      const page = makePage({
        url: "https://www.threads.com/messages/t/42",
        rows,
        recipientOk: true,
        appendOnEnter: true,
      });
      const origEval = page.evaluate;
      page.evaluate = async (script) => {
        const source = typeof script === "function" ? script.toString() : String(script);
        if (source.includes("THREADS_DM_HEADER")) return "buyer123";
        return origEval(script);
      };
      return page;
    };

    {
      const page = makeThreadPage([{ text: "Apa masih ada?", justify: "flex-start" }]);
      const { ThreadsController, mockDataService } = loadController({
        openThreadsSession: jest.fn().mockResolvedValue({
          page,
          browser: { close: async () => {} },
        }),
        dataService: {
          getThreadsDmThreadByUsername: jest.fn().mockReturnValue({
            thread: { href: "https://www.threads.com/messages/t/42", username: "buyer123" },
            ambiguous: false,
          }),
          hasThreadsDmAttempt: jest.fn((_acc, hash) => hash === firstGuardHash),
        },
      });
      const res = makeRes();
      await ThreadsController.sendDmMessage(
        { body: { accountId: "acc1", username: "buyer123", text: "Masih ada kak" } },
        res,
      );
      expect(res.statusCode).toBe(409);
      expect(mockDataService.reserveThreadsDm).not.toHaveBeenCalled();
    }

    // 2. New repeated buyer message ("Apa masih ada?" occurrence 2) -> allowed!
    {
      const page = makeThreadPage([
        { text: "Apa masih ada?", justify: "flex-start" },
        { text: "Masih ada kak", justify: "flex-end" },
        { text: "Apa masih ada?", justify: "flex-start" },
      ]);
      const { ThreadsController } = loadController({
        openThreadsSession: jest.fn().mockResolvedValue({
          page,
          browser: { close: async () => {} },
        }),
        dataService: {
          getThreadsDmThreadByUsername: jest.fn().mockReturnValue({
            thread: { href: "https://www.threads.com/messages/t/42", username: "buyer123" },
            ambiguous: false,
          }),
          hasThreadsDmAttempt: jest.fn((_acc, hash) => hash === firstGuardHash),
        },
      });
      const res = makeRes();
      await ThreadsController.sendDmMessage(
        { body: { accountId: "acc1", username: "buyer123", text: "Masih ada kak" } },
        res,
      );
      expect(res.statusCode).toBe(200);
      expect(res.body.deliveryVerified).toBe(true);
    }

    // 3. Unverified send that landed with justify:'unknown' -> retry blocked 409
    {
      const page = makeThreadPage([{ text: "Halo kak", justify: "unknown" }]);
      const { ThreadsController, mockDataService } = loadController({
        openThreadsSession: jest.fn().mockResolvedValue({
          page,
          browser: { close: async () => {} },
        }),
        dataService: {
          getThreadsDmThreadByUsername: jest.fn().mockReturnValue({
            thread: { href: "https://www.threads.com/messages/t/42", username: "buyer123" },
            ambiguous: false,
          }),
          hasThreadsDmAttempt: jest.fn(() => false),
        },
      });
      const res = makeRes();
      await ThreadsController.sendDmMessage(
        { body: { accountId: "acc1", username: "buyer123", text: "Halo kak" } },
        res,
      );
      expect(res.statusCode).toBe(409);
      expect(mockDataService.reserveThreadsDm).not.toHaveBeenCalled();
    }

    // 4. Second reserveThreadsDm throws -> rolls back primary attemptHash
    {
      const page = makeThreadPage([{ text: "Apa masih ada?", justify: "flex-start" }]);
      const deleteThreadsDmAttempt = jest.fn().mockReturnValue(true);
      let reserveCount = 0;
      const { ThreadsController } = loadController({
        openThreadsSession: jest.fn().mockResolvedValue({
          page,
          browser: { close: async () => {} },
        }),
        dataService: {
          getThreadsDmThreadByUsername: jest.fn().mockReturnValue({
            thread: { href: "https://www.threads.com/messages/t/42", username: "buyer123" },
            ambiguous: false,
          }),
          hasThreadsDmAttempt: jest.fn(() => false),
          deleteThreadsDmAttempt,
          reserveThreadsDm: jest.fn(() => {
            reserveCount += 1;
            if (reserveCount === 2) throw new Error("SQLITE_BUSY");
            return true;
          }),
        },
      });
      const res = makeRes();
      await ThreadsController.sendDmMessage(
        { body: { accountId: "acc1", username: "buyer123", text: "Masih ada kak" } },
        res,
      );
      expect(res.statusCode).toBe(409);
      expect(deleteThreadsDmAttempt).toHaveBeenCalledTimes(1);
    }
  });

  test("runDmFollowup skips candidate on THREADS_DM_SCROLL_NOT_BOTTOM without uncertain and continues batch", async () => {
    const page = makePage({
      url: "https://www.threads.com/messages/t/41",
      rows: [{ text: "Masih berminat kak?", justify: "flex-end" }],
      appendOnEnter: true,
      recipientOk: true,
    });
    const origEval = page.evaluate;
    page.evaluate = async (script) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_HEADER")) {
        return page.url().endsWith("/41") ? "buyer41" : "buyer42";
      }
      if (source.includes("THREADS_DM_SCROLL_BOTTOM")) {
        return page.url().endsWith("/41")
          ? { scrollable: true, atBottom: false }
          : { scrollable: true, atBottom: true };
      }
      return origEval(script);
    };

    const touchThreadsDmFollowupSkip = jest.fn().mockReturnValue(true);
    const { ThreadsController, mockDataService } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
      generateReply: jest.fn().mockResolvedValue({ reply: "Halo kak, unit masih ready" }),
      dataService: {
        touchThreadsDmFollowupSkip,
        getThreadsDmFollowupCandidates: jest.fn().mockReturnValue([
          {
            key: "k41",
            account_id: "acc1",
            username: "buyer41",
            href: "https://www.threads.com/messages/t/41",
          },
          {
            key: "k42",
            account_id: "acc1",
            username: "buyer42",
            href: "https://www.threads.com/messages/t/42",
          },
        ]),
      },
    });

    const res = makeRes();
    await ThreadsController.runDmFollowup({}, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true, handled: 1, uncertain: false });
    expect(touchThreadsDmFollowupSkip).toHaveBeenCalledWith("k41");
    expect(mockDataService.bumpThreadsDmFollowup).toHaveBeenCalledWith("k42");
  });

  test("runDmFollowup touches skip cooldown when last message is non-outgoing and already stored", async () => {
    const page = makePage({
      url: "https://www.threads.com/messages/t/41",
      rows: [{ text: "Sudah saya simpan sebelumnya", justify: "flex-start" }],
      recipientOk: true,
    });
    const origEval = page.evaluate;
    page.evaluate = async (script) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_HEADER")) return "buyer41";
      return origEval(script);
    };

    const touchThreadsDmFollowupSkip = jest.fn().mockReturnValue(true);
    const { ThreadsController, mockDataService } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
      dataService: {
        touchThreadsDmFollowupSkip,
        addThreadsDmMessage: jest.fn().mockReturnValue(null),
        getThreadsDmFollowupCandidates: jest.fn().mockReturnValue([
          {
            key: "k41",
            account_id: "acc1",
            username: "buyer41",
            href: "https://www.threads.com/messages/t/41",
          },
        ]),
      },
    });

    const res = makeRes();
    await ThreadsController.runDmFollowup({}, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true, handled: 0, uncertain: false });
    expect(touchThreadsDmFollowupSkip).toHaveBeenCalledWith("k41");
    expect(mockDataService.bumpThreadsDmFollowup).not.toHaveBeenCalled();
  });

  test("syncDmThreads scopes to requested accountId and rejects invalid, missing, or unlinked accounts", async () => {
    const openThreadsSession = jest.fn(async ({ profileDir }) => {
      const page = makePage({
        url: "https://www.threads.com/messages",
        inbox: {
          rows: [
            {
              href: "https://www.threads.com/messages/t/88",
              username: "buyer88",
              preview: "halo",
            },
          ],
          emptyInbox: false,
          emptyRequests: false,
        },
        rows: [{ text: "halo", justify: "flex-start" }],
      });
      const baseEval = page.evaluate;
      page.evaluate = async (script) => {
        const source = typeof script === "function" ? script.toString() : String(script);
        if (source.includes("THREADS_DM_HEADER")) return "buyer88";
        return baseEval(script);
      };
      return { page, browser: { close: jest.fn().mockResolvedValue(undefined) }, profileDir };
    });

    const getThreadsAccount = jest.fn(async (id) => {
      if (id === "acc2") {
        return {
          id: "acc2",
          name: "Threads 2",
          profile: "p2",
          linked: 1,
          is_active: 1,
          username: "mythreads",
        };
      }
      if (id === "acc-unlinked") {
        return {
          id: "acc-unlinked",
          name: "Unlinked",
          profile: "p3",
          linked: 0,
          is_active: 1,
          username: "mythreads",
        };
      }
      return null;
    });
    const getThreadsAccounts = jest.fn().mockResolvedValue([
      {
        id: "acc1",
        name: "Threads 1",
        profile: "p1",
        linked: 1,
        is_active: 1,
        username: "mythreads",
      },
      {
        id: "acc2",
        name: "Threads 2",
        profile: "p2",
        linked: 1,
        is_active: 1,
        username: "mythreads",
      },
    ]);

    const { ThreadsDmController, mockDataService } = loadController({
      openThreadsSession,
      dataService: { getThreadsAccount, getThreadsAccounts },
    });

    const invalidRes = makeRes();
    await ThreadsDmController.syncDmThreads({ body: { accountId: "   " } }, invalidRes);
    expect(invalidRes.statusCode).toBe(400);
    expect(openThreadsSession).not.toHaveBeenCalled();

    const missingRes = makeRes();
    await ThreadsDmController.syncDmThreads({ body: { accountId: "nope" } }, missingRes);
    expect(missingRes.statusCode).toBe(404);
    expect(openThreadsSession).not.toHaveBeenCalled();

    const unlinkedRes = makeRes();
    await ThreadsDmController.syncDmThreads({ body: { accountId: "acc-unlinked" } }, unlinkedRes);
    expect(unlinkedRes.statusCode).toBe(409);
    expect(openThreadsSession).not.toHaveBeenCalled();

    const okRes = makeRes();
    await ThreadsDmController.syncDmThreads({ body: { accountId: "acc2" } }, okRes);
    expect(okRes.statusCode).toBe(200);
    expect(okRes.body).toEqual({ success: true, threads: 1, messages: 1 });
    expect(openThreadsSession).toHaveBeenCalledTimes(1);
    expect(openThreadsSession).toHaveBeenCalledWith(expect.objectContaining({ profileDir: "p2" }));
    expect(getThreadsAccounts).not.toHaveBeenCalled();
    expect(mockDataService.upsertThreadsDmThread).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: "acc2" }),
    );
  });

  test("syncDmThreads isolates partial account failure and returns 502 only when every account fails", async () => {
    const accounts = [
      {
        id: "acc1",
        name: "Threads 1",
        profile: "p1",
        linked: 1,
        is_active: 1,
        username: "mythreads",
      },
      {
        id: "acc2",
        name: "Threads 2",
        profile: "p2",
        linked: 1,
        is_active: 1,
        username: "mythreads",
      },
    ];
    const openPartial = jest.fn(async ({ profileDir }) => {
      if (profileDir === "p1") throw new Error("Sesi akun 1 kedaluwarsa");
      const page = makePage({
        url: "https://www.threads.com/messages",
        inbox: {
          rows: [
            {
              href: "https://www.threads.com/messages/t/91",
              username: "buyer91",
              preview: "cek",
            },
          ],
          emptyInbox: false,
          emptyRequests: false,
        },
        rows: [{ text: "cek", justify: "flex-start" }],
      });
      const baseEval = page.evaluate;
      page.evaluate = async (script) => {
        const source = typeof script === "function" ? script.toString() : String(script);
        if (source.includes("THREADS_DM_HEADER")) return "buyer91";
        return baseEval(script);
      };
      return { page, browser: { close: jest.fn().mockResolvedValue(undefined) } };
    });

    const partial = loadController({
      openThreadsSession: openPartial,
      dataService: { getThreadsAccounts: jest.fn().mockResolvedValue(accounts) },
    });
    const partialRes = makeRes();
    await partial.ThreadsDmController.syncDmThreads({ body: {} }, partialRes);
    expect(partialRes.statusCode).toBe(200);
    expect(partialRes.body).toEqual({
      success: true,
      threads: 1,
      messages: 1,
      errors: [
        {
          accountId: "acc1",
          accountName: "Threads 1",
          error: "Sesi akun 1 kedaluwarsa",
        },
      ],
    });

    const allFail = loadController({
      openThreadsSession: jest.fn().mockRejectedValue(new Error("Browser crash")),
      dataService: { getThreadsAccounts: jest.fn().mockResolvedValue(accounts) },
    });
    const failRes = makeRes();
    await allFail.ThreadsDmController.syncDmThreads({ body: {} }, failRes);
    expect(failRes.statusCode).toBe(502);
    expect(failRes.body.error).toBe("Browser crash");
    expect(failRes.body.errors).toHaveLength(2);
  });

  test("runDmFollowup passes accountId filter when provided, omits when absent, and rejects invalid accountId", async () => {
    const getThreadsDmFollowupCandidates = jest.fn().mockReturnValue([]);
    const { ThreadsDmController, ThreadsController } = loadController({
      openThreadsSession: jest.fn(),
      dataService: {
        getThreadsDmFollowupCandidates,
        getThreadsAccount: jest.fn(async (id) => ({
          id,
          name: `Threads ${id}`,
          profile: `p-${id}`,
          linked: 1,
          is_active: 1,
          username: "mythreads",
        })),
      },
    });

    const invalidRes = makeRes();
    await ThreadsDmController.runDmFollowup({ body: { accountId: "   " } }, invalidRes);
    expect(invalidRes.statusCode).toBe(400);
    expect(getThreadsDmFollowupCandidates).not.toHaveBeenCalled();

    const scopedRes = makeRes();
    await ThreadsDmController.runDmFollowup({ body: { accountId: "acc2" } }, scopedRes);
    expect(scopedRes.statusCode).toBe(200);
    expect(getThreadsDmFollowupCandidates).toHaveBeenLastCalledWith({
      limit: 25,
      accountId: "acc2",
    });

    const allRes = makeRes();
    await ThreadsController.runDmFollowup({ body: {} }, allRes);
    expect(allRes.statusCode).toBe(200);
    expect(getThreadsDmFollowupCandidates).toHaveBeenLastCalledWith({ limit: 25 });
  });

  test("username mode skips requireBottom on genuinely brand-new recipient with no grid yet", async () => {
    const page = makePage({
      url: "https://www.threads.com/messages",
      inbox: { rows: [], emptyInbox: true, emptyRequests: false },
      rows: [],
      recipientOk: true,
      appendOnEnter: true,
      urlAfterEnter: "https://www.threads.com/messages/t/99",
    });
    const searchInput = {
      count: async () => 1,
      nth: () => searchInput,
      boundingBox: async () => ({ x: 460, y: 60, width: 200, height: 32 }),
      click: async () => {},
      fill: async () => {},
    };
    const origLocator = page.locator;
    page.locator = (selector) =>
      selector === 'input[placeholder="Search"]' ? searchInput : origLocator(selector);
    let scrollCalls = 0;
    const origEval = page.evaluate;
    page.evaluate = async (script, arg) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_FIND_TO_SEARCH_INPUT")) return { count: 1, index: 0 };
      if (source.includes("target.click()")) return true;
      if (source.includes("THREADS_DM_SCROLL_BOTTOM")) {
        scrollCalls += 1;
        return {
          foundGrid: false,
          scrollable: false,
          atBottom: false,
          wasAtBottom: false,
          moved: false,
          scrollRange: 0,
        };
      }
      if (source.includes("THREADS_DM_MESSAGES") && page.state.presses === 0) {
        throw new Error("THREADS_DM_GRID_MISSING");
      }
      return origEval(script, arg);
    };

    const { ThreadsController } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
    });
    const res = makeRes();
    await ThreadsController.sendDmMessage(
      { body: { accountId: "acc1", username: "brandnewuser", text: "Halo kak" } },
      res,
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.deliveryVerified).toBe(true);
    expect(scrollCalls).toBeGreaterThanOrEqual(0);
  });

  test("enforces is_active, stored username, and live session identity match across DM send/sync/followup", async () => {
    // 1. Inactive account rejected before launching browser
    const openInactive = jest.fn();
    const inactiveCtrl = loadController({
      openThreadsSession: openInactive,
      dataService: {
        getThreadsAccount: jest.fn().mockResolvedValue({
          id: "acc1",
          name: "Threads 1",
          profile: "p1",
          linked: 1,
          is_active: 0,
          username: "mythreads",
        }),
      },
    });
    const inactiveRes = makeRes();
    await inactiveCtrl.ThreadsDmController.sendDmMessage(
      {
        body: {
          accountId: "acc1",
          threadUrl: "https://www.threads.com/messages/t/42",
          text: "Halo",
        },
      },
      inactiveRes,
    );
    expect(inactiveRes.statusCode).toBe(400);
    expect(openInactive).not.toHaveBeenCalled();

    // 2. Empty stored username rejected on send (fail closed, no silent bind)
    const openEmpty = jest.fn();
    const emptyUserCtrl = loadController({
      openThreadsSession: openEmpty,
      dataService: {
        getThreadsAccount: jest.fn().mockResolvedValue({
          id: "acc1",
          name: "Threads 1",
          profile: "p1",
          linked: 1,
          is_active: 1,
          username: "",
        }),
      },
    });
    const emptyUserRes = makeRes();
    await emptyUserCtrl.ThreadsDmController.sendDmMessage(
      {
        body: {
          accountId: "acc1",
          threadUrl: "https://www.threads.com/messages/t/42",
          text: "Halo",
        },
      },
      emptyUserRes,
    );
    expect(emptyUserRes.statusCode).toBe(400);
    expect(openEmpty).not.toHaveBeenCalled();

    // 3. Live username mismatch fails closed on send without reserving
    const page = makePage({ url: "https://www.threads.com/messages/t/42" });
    const mismatchCtrl = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
      getThreadsReplyAccountUsername: jest.fn().mockResolvedValue("other_account"),
    });
    const mismatchRes = makeRes();
    await mismatchCtrl.ThreadsDmController.sendDmMessage(
      {
        body: {
          accountId: "acc1",
          threadUrl: "https://www.threads.com/messages/t/42",
          text: "Halo",
        },
      },
      mismatchRes,
    );
    expect(mismatchRes.statusCode).toBe(409);
    expect(mismatchRes.body.error).toContain("THREADS_ACCOUNT_IDENTITY_MISMATCH");
    expect(mismatchCtrl.mockDataService.reserveThreadsDm).not.toHaveBeenCalled();
  });

  test("syncDmThreads stores unverified-direction rows as 'unknown' rather than 'human'", async () => {
    const page = makePage({
      url: "https://www.threads.com/messages",
      inbox: {
        rows: [{ href: "/messages/t/71", username: "buyer71", preview: "Halo" }],
        emptyInbox: false,
        emptyRequests: true,
      },
      rows: [{ text: "Pesan arah tidak jelas", justify: "unknown" }],
    });
    const baseEval = page.evaluate;
    page.evaluate = async (script, arg) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_HEADER")) return "buyer71";
      return baseEval(script, arg);
    };
    const { ThreadsDmController, mockDataService } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
    });
    const res = makeRes();
    await ThreadsDmController.syncDmThreads({ body: { accountId: "acc1" } }, res);
    expect(res.statusCode).toBe(200);
    expect(mockDataService.addThreadsDmMessage).toHaveBeenCalledWith(
      "k42",
      "unknown",
      "Pesan arah tidak jelas",
      expect.objectContaining({ directionVerified: false }),
    );
  });
});
