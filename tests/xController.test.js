describe("XController and XDmController", () => {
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

  function loadControllers({
    dataService = {},
    queueService = {},
    xContent = {},
    xBrowser = {},
    xDm = {},
    generateReply = jest.fn(),
  } = {}) {
    let XController;
    let XDmController;

    const mockDataService = {
      listXAccounts: jest.fn().mockReturnValue([
        {
          id: "x1",
          name: "X Utama",
          profile: "p-x1",
          linked: 1,
          is_active: 1,
          username: "jualanku",
        },
      ]),
      getXAccount: jest.fn((id) =>
        id === "x1"
          ? {
              id: "x1",
              name: "X Utama",
              profile: "p-x1",
              linked: 1,
              is_active: 1,
              username: "jualanku",
            }
          : null,
      ),
      addXAccount: jest.fn((name) => ({ id: "x-new", name, profile: "p-new", linked: 0 })),
      deleteXAccount: jest.fn().mockReturnValue(true),
      getListings: jest
        .fn()
        .mockResolvedValue([{ id: 10, title: "Kulkas 2 Pintu", price: 1500000, active: 1 }]),
      listXPosts: jest.fn().mockReturnValue([]),
      listXSchedules: jest.fn().mockReturnValue([]),
      createXSchedule: jest.fn().mockReturnValue(77),
      cancelXSchedule: jest.fn().mockReturnValue(true),
      createXSearch: jest.fn().mockReturnValue(12),
      saveXSearchResults: jest.fn().mockReturnValue(true),
      finishXSearch: jest.fn().mockReturnValue(true),
      listXSearches: jest.fn().mockReturnValue([]),
      getXSearchResults: jest.fn().mockReturnValue([]),
      reserveXReply: jest.fn().mockReturnValue(true),
      updateXReplyAttempt: jest.fn().mockReturnValue(true),
      deleteXReplyAttempt: jest.fn().mockReturnValue(true),
      listXReplies: jest.fn().mockReturnValue([]),
      reserveXDm: jest.fn().mockReturnValue(true),
      updateXDmAttempt: jest.fn().mockReturnValue(true),
      deleteXDmAttempt: jest.fn().mockReturnValue(true),
      hasXDmAttempt: jest.fn().mockReturnValue(false),
      upsertXDmThread: jest.fn().mockReturnValue("dm-key-1"),
      getXDmThreadByUsername: jest.fn().mockReturnValue(null),
      addXDmMessage: jest.fn().mockReturnValue(1),
      listXDmThreads: jest.fn().mockReturnValue([]),
      getXDmMessages: jest.fn().mockReturnValue([]),
      getXDmFollowupCandidates: jest.fn().mockReturnValue([]),
      bumpXDmFollowup: jest.fn().mockReturnValue(true),
      touchXDmFollowupSkip: jest.fn().mockReturnValue(true),
      ...dataService,
    };

    const mockQueueService = {
      isAnyRunning: jest.fn(() => false),
      setExternalBusy: jest.fn(),
      ...queueService,
    };

    const mockXContent = {
      buildXPostText: jest.fn((listing) => `Promo ${listing.title}`),
      getXContentFingerprint: jest.fn(() => "hash-abc-123"),
      resolveXImage: jest.fn(() => "assets/kulkas.jpg"),
      ...xContent,
    };

    const mockXBrowser = {
      isValidXUsername: jest.fn((value) => /^[a-z0-9_]{1,15}$/i.test(String(value || ""))),
      normalizeXUsername: jest.fn((raw) =>
        String(raw || "")
          .trim()
          .replace(/^@+/, "")
          .toLowerCase(),
      ),
      getXUsername: jest.fn().mockResolvedValue("jualanku"),
      normalizeXPostUrl: jest.fn((raw) => {
        const str = String(raw || "").trim();
        return /^https:\/\/x\.com\/[A-Za-z0-9_]+\/status\/\d+$/.test(str) ? str : null;
      }),
      openXSession: jest.fn().mockResolvedValue({
        page: { url: () => "https://x.com/home" },
        browser: { close: jest.fn().mockResolvedValue(undefined) },
      }),
      searchXBuyerPosts: jest.fn().mockResolvedValue([]),
      replyToXPost: jest.fn().mockResolvedValue({
        deliveryVerified: true,
        replyUrl: "https://x.com/jualanku/status/999",
      }),
      ...xBrowser,
    };

    const mockXDm = {
      isValidXUsername: jest.fn((value) => /^[a-z0-9_]{1,15}$/i.test(String(value || ""))),
      normalizeXThreadUrl: jest.fn((raw) => {
        const str = String(raw || "").trim();
        return /^https:\/\/x\.com\/messages\/[0-9-]+$/.test(str) ? str : null;
      }),
      normalizeXUsername: jest.fn((raw) =>
        String(raw || "")
          .trim()
          .replace(/^@+/, "")
          .toLowerCase(),
      ),
      openXDmThread: jest.fn().mockResolvedValue(undefined),
      readXDmHeaderUsername: jest.fn().mockResolvedValue("buyer1"),
      readXDmInbox: jest.fn().mockResolvedValue([]),
      readXDmMessages: jest.fn().mockResolvedValue([]),
      sendXDmText: jest.fn().mockResolvedValue({
        deliveryVerified: true,
        messageId: "msg-out-1",
      }),
      ...xDm,
    };

    jest.isolateModules(() => {
      jest.doMock("../src/web/services/dataService", () => mockDataService);
      jest.doMock("../src/web/services/queueService", () => mockQueueService);
      jest.doMock("../src/services/xContent", () => mockXContent);
      jest.doMock("../src/services/xBrowser", () => mockXBrowser);
      jest.doMock("../src/services/xDm", () => mockXDm);
      jest.doMock("../src/services/chatReplyService", () => ({ generateReply }));
      XController = require("../src/web/controllers/XController");
      XDmController = require("../src/web/controllers/XDmController");
    });

    return {
      XController,
      XDmController,
      mockDataService,
      mockQueueService,
      mockXContent,
      mockXBrowser,
      mockXDm,
      generateReply,
    };
  }

  describe("XController", () => {
    test("createAccount validates name length and creates account", async () => {
      const { XController, mockDataService } = loadControllers();

      const emptyRes = makeRes();
      await XController.createAccount({ body: { name: "   " } }, emptyRes);
      expect(emptyRes.statusCode).toBe(400);

      const longRes = makeRes();
      await XController.createAccount({ body: { name: "a".repeat(101) } }, longRes);
      expect(longRes.statusCode).toBe(400);

      const okRes = makeRes();
      await XController.createAccount({ body: { name: "Akun Jualan X" } }, okRes);
      expect(okRes.statusCode).toBe(200);
      expect(mockDataService.addXAccount).toHaveBeenCalledWith("Akun Jualan X");
      expect(okRes.body).toEqual({
        id: "x-new",
        name: "Akun Jualan X",
        profile: "p-new",
        linked: 0,
      });
    });

    test("preview returns expected shape with charCount and maxChars 280", async () => {
      const { XController } = loadControllers();
      const res = makeRes();
      await XController.preview({ query: { listingId: "10" } }, res);

      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({
        listingId: 10,
        title: "Kulkas 2 Pintu",
        text: "Promo Kulkas 2 Pintu",
        charCount: 20,
        maxChars: 280,
        imagePath: "assets/kulkas.jpg",
        expectedHash: "hash-abc-123",
      });
    });

    test("createSchedule rejects mismatched expectedHash and duplicate schedule with 409", async () => {
      const futureIso = new Date(Date.now() + 10 * 60_000).toISOString();
      const { XController, mockDataService } = loadControllers();

      const mismatchRes = makeRes();
      await XController.createSchedule(
        {
          body: {
            accountId: "x1",
            listingId: 10,
            scheduledAt: futureIso,
            expectedHash: "stale-hash",
          },
        },
        mismatchRes,
      );
      expect(mismatchRes.statusCode).toBe(409);
      expect(mockDataService.createXSchedule).not.toHaveBeenCalled();

      mockDataService.createXSchedule.mockReturnValueOnce(null);
      const dupRes = makeRes();
      await XController.createSchedule(
        {
          body: {
            accountId: "x1",
            listingId: 10,
            scheduledAt: futureIso,
            expectedHash: "hash-abc-123",
          },
        },
        dupRes,
      );
      expect(dupRes.statusCode).toBe(409);

      mockDataService.createXSchedule.mockReturnValueOnce(88);
      const okRes = makeRes();
      await XController.createSchedule(
        {
          body: {
            accountId: "x1",
            listingId: 10,
            scheduledAt: futureIso,
            expectedHash: "hash-abc-123",
          },
        },
        okRes,
      );
      expect(okRes.statusCode).toBe(200);
      expect(okRes.body.id).toBe(88);
      expect(okRes.body.expected_hash).toBe("hash-abc-123");
    });

    test("searchPosts acquires lock, persists search results, closes browser, and releases lock", async () => {
      const close = jest.fn().mockResolvedValue(undefined);
      const found = [
        {
          author: "pembeli_bpp",
          text: "wtb kulkas balikpapan budget 1jt",
          postUrl: "https://x.com/pembeli_bpp/status/111",
          buyerScore: 90,
        },
      ];
      const { XController, mockDataService, mockQueueService, mockXBrowser } = loadControllers({
        xBrowser: {
          openXSession: jest.fn().mockResolvedValue({ page: {}, browser: { close } }),
          searchXBuyerPosts: jest.fn().mockResolvedValue(found),
        },
      });

      const res = makeRes();
      await XController.searchPosts(
        { body: { accountId: "x1", query: "wtb kulkas balikpapan", limit: 15 } },
        res,
      );

      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({
        searchId: 12,
        query: "wtb kulkas balikpapan",
        results: found,
      });
      expect(mockQueueService.setExternalBusy).toHaveBeenNthCalledWith(1, true);
      expect(mockQueueService.setExternalBusy).toHaveBeenLastCalledWith(false);
      expect(mockDataService.createXSearch).toHaveBeenCalledWith({
        accountId: "x1",
        query: "wtb kulkas balikpapan",
      });
      expect(mockXBrowser.searchXBuyerPosts).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ query: "wtb kulkas balikpapan", limit: 15 }),
      );
      expect(mockDataService.saveXSearchResults).toHaveBeenCalledWith(12, found);
      expect(mockDataService.finishXSearch).toHaveBeenCalledWith(12, {
        status: "completed",
        resultCount: 1,
        error: null,
      });
      expect(close).toHaveBeenCalledTimes(1);
    });

    test("generateReplyDraft trims AI draft to 280 chars max", async () => {
      const longReply = `${"Halo kak barang ready ".repeat(20)}silakan DM`;
      const { XController } = loadControllers({
        generateReply: jest.fn().mockResolvedValue({ reply: longReply, engine: "api" }),
      });

      const res = makeRes();
      await XController.generateReplyDraft(
        { body: { buyerMessage: "wtb kulkas", author: "buyer99", query: "wtb kulkas" } },
        res,
      );
      expect(res.statusCode).toBe(200);
      expect(res.body.reply.length).toBeLessThanOrEqual(280);
      expect(res.body.maxChars).toBe(280);
    });

    test("replyToPost reserves before submit, blocks double reply, and only deletes explicit pre-submit failures", async () => {
      const postUrl = "https://x.com/buyer1/status/123456";

      // 1. Successful verified reply
      {
        const close = jest.fn().mockResolvedValue(undefined);
        const { XController, mockDataService } = loadControllers({
          xBrowser: {
            openXSession: jest.fn().mockResolvedValue({ page: {}, browser: { close } }),
            replyToXPost: jest.fn(async (_page, opts) => {
              const allowed = await opts.beforeSubmit();
              expect(allowed).toBe(true);
              await opts.onSubmitted({
                deliveryVerified: true,
                replyUrl: "https://x.com/jualanku/status/555",
              });
              return { deliveryVerified: true, replyUrl: "https://x.com/jualanku/status/555" };
            }),
          },
        });

        const res = makeRes();
        await XController.replyToPost(
          { body: { accountId: "x1", postUrl, text: "Ready kak, lokasi Balikpapan." } },
          res,
        );
        expect(res.statusCode).toBe(200);
        expect(res.body).toEqual({
          success: true,
          deliveryVerified: true,
          replyUrl: "https://x.com/jualanku/status/555",
        });
        expect(mockDataService.reserveXReply).toHaveBeenCalledTimes(1);
        expect(mockDataService.updateXReplyAttempt).toHaveBeenCalledWith(
          "x1",
          postUrl,
          expect.any(String),
          {
            status: "submitted",
            replyUrl: "https://x.com/jualanku/status/555",
            error: null,
          },
        );
        expect(mockDataService.deleteXReplyAttempt).not.toHaveBeenCalled();
        expect(close).toHaveBeenCalledTimes(1);
      }

      // 2. Double-reply blocked when reserveXReply returns false
      {
        const { XController, mockDataService } = loadControllers({
          dataService: { reserveXReply: jest.fn().mockReturnValue(false) },
          xBrowser: {
            replyToXPost: jest.fn(async (_page, opts) => {
              const allowed = await opts.beforeSubmit();
              if (!allowed) {
                const err = new Error("X_REPLY_ATTEMPT_BLOCKED");
                err.code = "X_REPLY_ATTEMPT_BLOCKED";
                throw err;
              }
              return { deliveryVerified: true };
            }),
          },
        });
        const res = makeRes();
        await XController.replyToPost(
          { body: { accountId: "x1", postUrl, text: "Ready kak" } },
          res,
        );
        expect(res.statusCode).toBe(409);
        expect(res.body.error).toBe("X_REPLY_ATTEMPT_BLOCKED");
        expect(mockDataService.deleteXReplyAttempt).not.toHaveBeenCalled();
      }

      // 3. Explicit pre-submit failure releases reservation
      {
        const { XController, mockDataService } = loadControllers({
          xBrowser: {
            replyToXPost: jest.fn(async (_page, opts) => {
              await opts.beforeSubmit();
              const err = new Error("Composer missing");
              err.code = "X_REPLY_COMPOSER_MISSING";
              err.submitted = false;
              throw err;
            }),
          },
        });
        const res = makeRes();
        await XController.replyToPost(
          { body: { accountId: "x1", postUrl, text: "Ready kak" } },
          res,
        );
        expect(res.statusCode).toBe(409);
        expect(mockDataService.deleteXReplyAttempt).toHaveBeenCalledTimes(1);
      }

      // 4. Uncertain failure after submit attempt does NOT release reservation
      {
        const { XController, mockDataService } = loadControllers({
          xBrowser: {
            replyToXPost: jest.fn(async (_page, opts) => {
              await opts.beforeSubmit();
              const err = new Error("X_REPLY_SUBMIT_UNCERTAIN");
              err.code = "X_REPLY_SUBMIT_UNCERTAIN";
              throw err;
            }),
          },
        });
        const res = makeRes();
        await XController.replyToPost(
          { body: { accountId: "x1", postUrl, text: "Ready kak" } },
          res,
        );
        expect(res.statusCode).toBe(409);
        expect(mockDataService.deleteXReplyAttempt).not.toHaveBeenCalled();
        expect(mockDataService.updateXReplyAttempt).toHaveBeenCalledWith(
          "x1",
          postUrl,
          expect.any(String),
          expect.objectContaining({ status: "unverified", error: "X_REPLY_SUBMIT_UNCERTAIN" }),
        );
      }

      // 5. Empty DB username or live session username mismatch fails closed before reply/reserve
      {
        const { XController, mockDataService, mockXBrowser } = loadControllers({
          dataService: {
            getXAccount: jest.fn(() => ({
              id: "x1",
              name: "X Utama",
              profile: "p-x1",
              linked: 1,
              is_active: 1,
              username: "",
            })),
          },
        });
        const res = makeRes();
        await XController.replyToPost(
          { body: { accountId: "x1", postUrl, text: "Ready kak" } },
          res,
        );
        expect(res.statusCode).toBe(400);
        expect(mockXBrowser.replyToXPost).not.toHaveBeenCalled();
        expect(mockDataService.reserveXReply).not.toHaveBeenCalled();
      }
      {
        const { XController, mockDataService, mockXBrowser } = loadControllers({
          xBrowser: {
            getXUsername: jest.fn().mockResolvedValue("akun_salah"),
          },
        });
        const res = makeRes();
        await XController.replyToPost(
          { body: { accountId: "x1", postUrl, text: "Ready kak" } },
          res,
        );
        expect(res.statusCode).toBe(409);
        expect(res.body.error).toContain("X_ACCOUNT_IDENTITY_MISMATCH");
        expect(mockXBrowser.replyToXPost).not.toHaveBeenCalled();
        expect(mockDataService.reserveXReply).not.toHaveBeenCalled();
      }
    });
  });

  describe("XDmController", () => {
    test("syncDmThreads enforces account scoping (400/404/409) and isolates partial multi-account failures", async () => {
      const openXSession = jest.fn(async ({ profileDir }) => {
        if (profileDir === "p-fail") throw new Error("Sesi X kedaluwarsa");
        return {
          page: { url: () => "https://x.com/messages/100-200" },
          browser: { close: jest.fn().mockResolvedValue(undefined) },
        };
      });

      const { XDmController, mockDataService } = loadControllers({
        dataService: {
          getXAccount: jest.fn((id) => {
            if (id === "x-unlinked") {
              return { id: "x-unlinked", name: "Unlinked", linked: 0, is_active: 1 };
            }
            if (id === "x2") {
              return {
                id: "x2",
                name: "X Dua",
                profile: "p-ok",
                linked: 1,
                is_active: 1,
                username: "jualanku",
              };
            }
            return null;
          }),
          listXAccounts: jest.fn().mockReturnValue([
            {
              id: "x1",
              name: "X Fail",
              profile: "p-fail",
              linked: 1,
              is_active: 1,
              username: "jualanku",
            },
            {
              id: "x2",
              name: "X Dua",
              profile: "p-ok",
              linked: 1,
              is_active: 1,
              username: "jualanku",
            },
          ]),
        },
        xBrowser: { openXSession },
        xDm: {
          readXDmInbox: jest.fn().mockResolvedValue([
            {
              href: "https://x.com/messages/100-200",
              username: "buyer_ok",
              preview: "Masih ada?",
              source: "inbox",
            },
          ]),
          readXDmHeaderUsername: jest.fn().mockResolvedValue("buyer_ok"),
          readXDmMessages: jest.fn().mockResolvedValue([
            {
              text: "Masih ada?",
              isOutgoing: false,
              directionVerified: true,
              messageId: "m1",
            },
          ]),
        },
      });

      const badRes = makeRes();
      await XDmController.syncDmThreads({ body: { accountId: "   " } }, badRes);
      expect(badRes.statusCode).toBe(400);

      const missingRes = makeRes();
      await XDmController.syncDmThreads({ body: { accountId: "nope" } }, missingRes);
      expect(missingRes.statusCode).toBe(404);

      const unlinkedRes = makeRes();
      await XDmController.syncDmThreads({ body: { accountId: "x-unlinked" } }, unlinkedRes);
      expect(unlinkedRes.statusCode).toBe(409);

      // Multi-account partial failure isolation: x1 fails, x2 succeeds
      const partialRes = makeRes();
      await XDmController.syncDmThreads({ body: {} }, partialRes);
      expect(partialRes.statusCode).toBe(200);
      expect(partialRes.body.success).toBe(true);
      expect(partialRes.body.threads).toBe(1);
      expect(partialRes.body.messages).toBe(1);
      expect(partialRes.body.errors).toEqual([
        expect.objectContaining({ accountId: "x1", error: "Sesi X kedaluwarsa" }),
      ]);
      expect(mockDataService.upsertXDmThread).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: "x2",
          username: "buyer_ok",
          overwriteUsername: true,
        }),
      );
    });

    test("sendDmMessage fails closed on invalid header or non-incoming last message and sends when verified", async () => {
      const threadUrl = "https://x.com/messages/100-200";

      // 1. Missing header username -> 409, never reserves
      {
        const { XDmController, mockDataService, mockXDm } = loadControllers({
          xDm: {
            readXDmHeaderUsername: jest.fn().mockResolvedValue(""),
          },
        });
        const res = makeRes();
        await XDmController.sendDmMessage(
          { body: { accountId: "x1", threadUrl, text: "Halo kak" } },
          res,
        );
        expect(res.statusCode).toBe(409);
        expect(mockDataService.reserveXDm).not.toHaveBeenCalled();
        expect(mockXDm.sendXDmText).not.toHaveBeenCalled();
      }

      // 2. Last message is outgoing or unverified -> 409, never reserves
      {
        const { XDmController, mockDataService, mockXDm } = loadControllers({
          xDm: {
            readXDmHeaderUsername: jest.fn().mockResolvedValue("buyer1"),
            readXDmMessages: jest.fn().mockResolvedValue([
              {
                text: "Halo kak",
                isOutgoing: true,
                directionVerified: true,
                messageId: "m-out",
              },
            ]),
          },
        });
        const res = makeRes();
        await XDmController.sendDmMessage(
          { body: { accountId: "x1", threadUrl, text: "Masih ada kak" } },
          res,
        );
        expect(res.statusCode).toBe(409);
        expect(mockDataService.reserveXDm).not.toHaveBeenCalled();
        expect(mockXDm.sendXDmText).not.toHaveBeenCalled();
      }

      // 3. Verified incoming human -> reserves via beforeSubmit, updates attempt, saves bot message
      {
        const page = { url: () => threadUrl };
        const { XDmController, mockDataService } = loadControllers({
          xBrowser: {
            openXSession: jest.fn().mockResolvedValue({
              page,
              browser: { close: jest.fn().mockResolvedValue(undefined) },
            }),
          },
          xDm: {
            readXDmHeaderUsername: jest.fn().mockResolvedValue("@Buyer1"),
            readXDmMessages: jest.fn().mockResolvedValue([
              {
                text: "Unit masih ada?",
                isOutgoing: false,
                directionVerified: true,
                messageId: "m-in-1",
              },
            ]),
            sendXDmText: jest.fn(async (_page, _text, opts) => {
              expect(opts.preflightMessages).toHaveLength(1);
              const ok = await opts.beforeSubmit();
              expect(ok).toBe(true);
              await opts.onSubmitted(true);
              return { deliveryVerified: true, messageId: "m-bot-1" };
            }),
          },
        });
        const res = makeRes();
        await XDmController.sendDmMessage(
          { body: { accountId: "x1", threadUrl, text: "Masih ready kak." } },
          res,
        );
        expect(res.statusCode).toBe(200);
        expect(res.body.deliveryVerified).toBe(true);
        expect(mockDataService.reserveXDm).toHaveBeenCalledWith(
          "x1",
          threadUrl,
          expect.any(String),
        );
        expect(mockDataService.updateXDmAttempt).toHaveBeenCalledWith(
          "x1",
          threadUrl,
          expect.any(String),
          "submitted",
        );
        expect(mockDataService.addXDmMessage).toHaveBeenCalledWith(
          "dm-key-1",
          "bot",
          "Masih ready kak.",
          {
            messageId: "m-bot-1",
            directionVerified: true,
            sentAt: null,
          },
        );
      }
    });

    test("runDmFollowup scopes by accountId, bumps only when deliveryVerified, and halts batch on unverified", async () => {
      const threadUrl1 = "https://x.com/messages/100-201";
      const threadUrl2 = "https://x.com/messages/100-202";
      const threadUrl3 = "https://x.com/messages/100-203";
      const threadUrl4 = "https://x.com/messages/100-204";

      let currentUrl = threadUrl1;
      const page = { url: () => currentUrl };
      const openXDmThread = jest.fn(async (_p, { threadUrl }) => {
        currentUrl = threadUrl;
      });
      const readXDmHeaderUsername = jest.fn(async () => {
        if (currentUrl === threadUrl1) return "buyer1";
        if (currentUrl === threadUrl2) return "buyer2";
        if (currentUrl === threadUrl3) return "buyer3";
        return "buyer4";
      });
      const readXDmMessages = jest.fn(async () => {
        if (currentUrl === threadUrl1) {
          const err = new Error("Scroll not at bottom");
          err.code = "X_DM_SCROLL_NOT_BOTTOM";
          throw err;
        }
        return [
          {
            text: "Apakah masih berminat kak?",
            isOutgoing: true,
            directionVerified: true,
            messageId: `out-${currentUrl}`,
          },
        ];
      });
      const sendXDmText = jest.fn(async (_p, _text, opts) => {
        const ok = await opts.beforeSubmit();
        expect(ok).toBe(true);
        if (opts.threadUrl === threadUrl2) {
          await opts.onSubmitted(true);
          return { deliveryVerified: true, messageId: "fu-verified-2" };
        }
        await opts.onSubmitted(false);
        return { deliveryVerified: false, messageId: null };
      });

      const { XDmController, mockDataService } = loadControllers({
        dataService: {
          getXDmFollowupCandidates: jest.fn().mockReturnValue([
            { key: "k1", account_id: "x1", username: "buyer1", href: threadUrl1 },
            { key: "k2", account_id: "x1", username: "buyer2", href: threadUrl2 },
            { key: "k3", account_id: "x1", username: "buyer3", href: threadUrl3 },
            { key: "k4", account_id: "x1", username: "buyer4", href: threadUrl4 },
          ]),
        },
        xBrowser: {
          openXSession: jest.fn().mockResolvedValue({
            page,
            browser: { close: jest.fn().mockResolvedValue(undefined) },
          }),
        },
        xDm: {
          openXDmThread,
          readXDmHeaderUsername,
          readXDmMessages,
          sendXDmText,
        },
        generateReply: jest.fn().mockResolvedValue({ reply: "Halo kak, unit masih ready ya." }),
      });

      const res = makeRes();
      await XDmController.runDmFollowup({ body: { accountId: "x1" } }, res);

      expect(res.statusCode).toBe(409);
      expect(mockDataService.getXDmFollowupCandidates).toHaveBeenCalledWith({
        limit: 25,
        accountId: "x1",
      });
      expect(res.body).toEqual({
        success: false,
        error: expect.any(String),
        handled: 1,
        uncertain: true,
      });
      expect(mockDataService.touchXDmFollowupSkip).toHaveBeenCalledWith("k1");
      expect(mockDataService.bumpXDmFollowup).toHaveBeenCalledTimes(1);
      expect(mockDataService.bumpXDmFollowup).toHaveBeenCalledWith("k2");
      expect(mockDataService.bumpXDmFollowup).not.toHaveBeenCalledWith("k3");
      expect(mockDataService.bumpXDmFollowup).not.toHaveBeenCalledWith("k4");
      expect(openXDmThread).not.toHaveBeenCalledWith(page, { threadUrl: threadUrl4 });
      expect(mockDataService.updateXDmAttempt).toHaveBeenCalledWith(
        "x1",
        threadUrl3,
        expect.any(String),
        "unverified",
      );
      expect(mockDataService.deleteXDmAttempt).not.toHaveBeenCalled();
    });

    test("syncDmThreads skips thread when header username is unreadable and reports visible error", async () => {
      const threadUrl1 = "https://x.com/messages/100-301";
      const threadUrl2 = "https://x.com/messages/100-302";
      let currentUrl = threadUrl1;
      const page = { url: () => currentUrl };
      const { XDmController, mockDataService } = loadControllers({
        xBrowser: {
          openXSession: jest.fn().mockResolvedValue({
            page,
            browser: { close: jest.fn().mockResolvedValue(undefined) },
          }),
        },
        xDm: {
          readXDmInbox: jest.fn().mockResolvedValue([
            { href: threadUrl1, username: "buyer_ok", preview: "Halo 1", source: "inbox" },
            { href: threadUrl2, username: "buyer_guess", preview: "Halo 2", source: "inbox" },
          ]),
          openXDmThread: jest.fn(async (_p, { threadUrl }) => {
            currentUrl = threadUrl;
          }),
          readXDmHeaderUsername: jest.fn(async () =>
            currentUrl === threadUrl1 ? "buyer_ok" : null,
          ),
          readXDmMessages: jest
            .fn()
            .mockResolvedValue([
              { text: "Halo", isOutgoing: false, directionVerified: true, messageId: "m1" },
            ]),
        },
      });
      const res = makeRes();
      await XDmController.syncDmThreads({ body: { accountId: "x1" } }, res);
      expect(res.statusCode).toBe(200);
      expect(mockDataService.upsertXDmThread).toHaveBeenCalledTimes(1);
      expect(mockDataService.upsertXDmThread).toHaveBeenCalledWith(
        expect.objectContaining({ href: threadUrl1, username: "buyer_ok" }),
      );
      expect(res.body.errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            threadUrl: threadUrl2,
            error: expect.stringContaining(threadUrl2),
          }),
        ]),
      );
    });

    test("enforces is_active, non-empty stored username, and live session match across XController and XDmController", async () => {
      const futureIso = new Date(Date.now() + 10 * 60_000).toISOString();
      const inactiveCtrl = loadControllers({
        dataService: {
          getXAccount: jest.fn(() => ({
            id: "x1",
            name: "X Inactive",
            profile: "p-x1",
            linked: 1,
            is_active: 0,
            username: "jualanku",
          })),
        },
      });

      const schedRes = makeRes();
      await inactiveCtrl.XController.createSchedule(
        {
          body: {
            accountId: "x1",
            listingId: 10,
            scheduledAt: futureIso,
            expectedHash: "hash-abc-123",
          },
        },
        schedRes,
      );
      expect(schedRes.statusCode).toBe(400);

      const searchRes = makeRes();
      await inactiveCtrl.XController.searchPosts(
        { body: { accountId: "x1", query: "wtb kulkas" } },
        searchRes,
      );
      expect(searchRes.statusCode).toBe(400);
      expect(inactiveCtrl.mockXBrowser.openXSession).not.toHaveBeenCalled();

      const dmInactiveRes = makeRes();
      await inactiveCtrl.XDmController.sendDmMessage(
        { body: { accountId: "x1", threadUrl: "https://x.com/messages/100-200", text: "Halo" } },
        dmInactiveRes,
      );
      expect(dmInactiveRes.statusCode).toBe(400);
      expect(inactiveCtrl.mockXBrowser.openXSession).not.toHaveBeenCalled();

      const emptyUserCtrl = loadControllers({
        dataService: {
          getXAccount: jest.fn(() => ({
            id: "x1",
            name: "X Utama",
            profile: "p-x1",
            linked: 1,
            is_active: 1,
            username: "",
          })),
        },
      });
      const emptyUserRes = makeRes();
      await emptyUserCtrl.XDmController.sendDmMessage(
        { body: { accountId: "x1", threadUrl: "https://x.com/messages/100-200", text: "Halo" } },
        emptyUserRes,
      );
      expect(emptyUserRes.statusCode).toBe(400);
      expect(emptyUserCtrl.mockXBrowser.openXSession).not.toHaveBeenCalled();

      const mismatchCtrl = loadControllers({
        xBrowser: {
          getXUsername: jest.fn().mockResolvedValue("akun_salah"),
        },
      });
      const mismatchRes = makeRes();
      await mismatchCtrl.XDmController.sendDmMessage(
        { body: { accountId: "x1", threadUrl: "https://x.com/messages/100-200", text: "Halo" } },
        mismatchRes,
      );
      expect(mismatchRes.statusCode).toBe(409);
      expect(mismatchRes.body.error).toContain("X_ACCOUNT_IDENTITY_MISMATCH");
      expect(mismatchCtrl.mockXDm.sendXDmText).not.toHaveBeenCalled();
    });
  });
});
