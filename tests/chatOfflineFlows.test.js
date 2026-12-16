// Entirely offline: mocked pages and an in-memory reservation ledger. No browser/profile/network.
jest.mock("../src/web/services/dataService", () => ({
  reserveChatReply: jest.fn(),
  updateChatReplyAttempt: jest.fn(),
}));
jest.mock("../src/services/aiChatService", () => ({ generateReply: jest.fn() }));
jest.mock("../src/services/chatThread", () => ({
  ...jest.requireActual("../src/services/chatThread"),
  collectThreadRows: jest.fn(),
  resolveInboxThreadUrl: jest.fn(),
  openThreadByBuyer: jest.fn(),
}));
const Data = require("../src/web/services/dataService");
const AI = require("../src/services/aiChatService");
const Thread = require("../src/services/chatThread");
const ChatService = require("../src/services/chatService");
const url = "https://www.facebook.com/messages/t/123";
const incoming = {
  text: "Masih ada?",
  messageId: "mid.incoming-1",
  out: false,
  directionVerified: true,
};

function fixture({ appendOutgoing = true } = {}) {
  let currentUrl = url,
    draft = "",
    pending = false;
  const bubbles = [{ ...incoming }];
  const box = {
    innerText: jest.fn(async () => draft),
    click: jest.fn(),
    elementHandle: jest.fn(async () => ({})),
    press: jest.fn(async () => {
      const sent = draft;
      draft = "";
      if (appendOutgoing && sent) {
        bubbles.push({
          text: sent,
          messageId: `mid.out-${bubbles.length}`,
          out: true,
          sys: false,
          directionVerified: true,
        });
      }
    }),
  };
  const boxes = {
    filter: jest.fn().mockReturnThis(),
    first: jest.fn(() => box),
    count: jest.fn(async () => 1),
  };
  const page = {
    url: () => currentUrl,
    goto: jest.fn(async (target) => {
      currentUrl = target;
    }),
    reload: jest.fn(),
    locator: jest.fn(() => boxes),
    waitForFunction: jest.fn(),
    waitForTimeout: jest.fn(),
    evaluate: jest.fn(async (fn) =>
      fn === Thread.BUBBLES_JS ? bubbles.map((b) => ({ ...b })) : null,
    ),
    keyboard: {
      insertText: jest.fn(async (text) => {
        draft = text;
      }),
    },
  };
  Thread.collectThreadRows.mockResolvedValue([
    {
      buyer: "Buyer",
      topic: "2019 Honda",
      rowText: "Buyer\n · 2019 Honda\nAnda: preview tidak membuktikan arah",
      href: url,
    },
  ]);
  Thread.resolveInboxThreadUrl.mockResolvedValue(url);
  Thread.openThreadByBuyer.mockImplementation(async () => {
    currentUrl = url;
    return true;
  });
  Data.reserveChatReply.mockImplementation(() => {
    if (pending) return false;
    pending = true;
    return true;
  });
  Data.updateChatReplyAttempt.mockReturnValue(true);
  const service = new ChatService(page, "Seller");
  service._loadFullHistory = jest.fn();
  return {
    page,
    box,
    service,
    setDraft: (value) => {
      draft = value;
    },
    getDraft: () => draft,
    setUrl: (value) => {
      currentUrl = value;
    },
    resetBubblesToStale: () => {
      bubbles.splice(0, bubbles.length, { ...incoming });
    },
  };
}
beforeEach(() => jest.resetAllMocks());
const options = {
  accountId: "owned-test",
  threadUrl: url,
  useAI: false,
  replyText: "Balasan lokal",
};

test.each([undefined, "", "   "])(
  "non-AI mode requires explicit text before opening Messenger (%p)",
  async (replyText) => {
    const f = fixture();
    await expect(f.service.replyToInbox({ ...options, replyText })).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining("Teks chat wajib"),
    });
    await expect(
      f.service.followUpThreads({ id: options.accountId }, [{ href: url }], {
        useAI: false,
        replyText,
      }),
    ).rejects.toThrow("Teks chat wajib");
    expect(f.page.goto).not.toHaveBeenCalled();
    expect(Data.reserveChatReply).not.toHaveBeenCalled();
    expect(f.box.press).not.toHaveBeenCalled();
  },
);

test.each([undefined, "Nama Facebook"])(
  "inbox and history never substitute the local account label (%p)",
  async (fbName) => {
    const f = fixture();
    const result = await f.service.replyToInbox({ ...options, fbName });
    expect(result.threads[0].status).toBe("submitted");
    const reads = f.page.evaluate.mock.calls.filter(([fn]) => fn === Thread.BUBBLES_JS);
    expect(reads.length).toBeGreaterThan(1);
    for (const [, args] of reads) expect(args.myName).toBeUndefined();
  },
);

test("automatic reply sends once, reserves before typing, then blocks a duplicate even with stale incoming history", async () => {
  const f = fixture();
  const first = await f.service.replyToInbox(options);
  expect(first.threads).toEqual([
    expect.objectContaining({ status: "submitted", deliveryVerified: true }),
  ]);
  expect(Data.reserveChatReply.mock.invocationCallOrder[0]).toBeLessThan(
    f.page.keyboard.insertText.mock.invocationCallOrder[0],
  );
  f.resetBubblesToStale();
  const second = await f.service.replyToInbox(options);
  expect(second.uncertain).toBe(true);
  expect(f.box.press).toHaveBeenCalledTimes(1);
  expect(f.page.keyboard.insertText).toHaveBeenCalledTimes(1);
});

test("new message arriving during AI generation cancels without reserving or typing", async () => {
  const f = fixture();
  AI.generateReply.mockImplementation(async () => {
    f.page.evaluate.mockImplementation(async (fn) =>
      fn === Thread.BUBBLES_JS ? [{ ...incoming, messageId: "mid.incoming-2" }] : null,
    );
    return "Balasan AI";
  });
  const result = await f.service.replyToInbox({ ...options, useAI: true });
  expect(result.threads[0]).toMatchObject({
    status: "failed",
    reason: expect.stringContaining("Pesan terakhir berubah"),
  });
  expect(Data.reserveChatReply).not.toHaveBeenCalled();
  expect(f.page.keyboard.insertText).not.toHaveBeenCalled();
  expect(f.box.press).not.toHaveBeenCalled();
});

test("unknown sender from recorded empty-label shape is skipped with no reservation", async () => {
  const f = fixture();
  f.page.evaluate.mockImplementation(async (fn) =>
    fn === Thread.BUBBLES_JS ? [{ ...incoming, out: null, directionVerified: false }] : null,
  );
  const result = await f.service.replyToInbox(options);
  expect(result.threads[0]).toMatchObject({
    status: "skipped",
    reason: expect.stringContaining("tidak dapat dipastikan"),
  });
  expect(Data.reserveChatReply).not.toHaveBeenCalled();
  expect(f.box.press).not.toHaveBeenCalled();
});

test("verified sender without a stable message ID is skipped", async () => {
  const f = fixture();
  f.page.evaluate.mockImplementation(async (fn) =>
    fn === Thread.BUBBLES_JS ? [{ ...incoming, messageId: null }] : null,
  );
  const result = await f.service.replyToInbox(options);
  expect(result.threads[0]).toMatchObject({ status: "skipped" });
  expect(Data.reserveChatReply).not.toHaveBeenCalled();
  expect(f.box.press).not.toHaveBeenCalled();
});

test("existing draft is preserved by the automatic path", async () => {
  const f = fixture();
  f.setDraft("Draft pemilik");
  await f.service.replyToInbox(options);
  expect(f.getDraft()).toBe("Draft pemilik");
  expect(Data.reserveChatReply).not.toHaveBeenCalled();
  expect(f.box.press).not.toHaveBeenCalled();
});

test("checkpoint stops inbox before discovery or follow-up", async () => {
  const f = fixture();
  f.page.goto.mockImplementation(async () =>
    f.setUrl("https://www.facebook.com/checkpoint/1501092823525282/"),
  );
  const result = await f.service.replyToInbox(options);
  expect(result).toMatchObject({ success: false, blocked: true });
  expect(Thread.collectThreadRows).not.toHaveBeenCalled();
  expect(f.box.press).not.toHaveBeenCalled();
});

test("timeout after Enter retains the reservation and stops later follow-up candidates", async () => {
  const f = fixture();
  f.service._readHistory = jest
    .fn()
    .mockResolvedValue([{ text: "Pesan kita", messageId: "mid.out", isOutgoing: true }]);
  f.page.waitForFunction.mockRejectedValue(new Error("timeout after Enter"));
  const candidates = [
    { key: "a", buyer: "Buyer", href: url },
    { key: "b", buyer: "Other", href: "/messages/t/456" },
  ];
  const result = await f.service.followUpThreads({ id: "owned-test" }, candidates, {
    useAI: false,
    replyText: "Follow-up lokal",
  });
  expect(result).toEqual([expect.objectContaining({ key: "a", status: "unverified" })]);
  expect(f.box.press).toHaveBeenCalledTimes(1);
  expect(Thread.openThreadByBuyer).toHaveBeenCalledTimes(1);
  expect(Data.updateChatReplyAttempt).not.toHaveBeenCalled();
  f.page.waitForFunction.mockResolvedValue();
  const retry = await f.service.followUpThreads({ id: "owned-test" }, candidates, {
    useAI: false,
    replyText: "Follow-up lokal",
  });
  expect(retry[0].status).toBe("unverified");
  expect(f.box.press).toHaveBeenCalledTimes(1);
});

test("navigation or a draft appearing during reservation prevents typing and Enter", async () => {
  for (const change of ["url", "draft"]) {
    const f = fixture();
    Data.reserveChatReply.mockImplementation(() => {
      if (change === "url") f.setUrl("https://www.facebook.com/messages/t/456");
      else f.setDraft("Draft baru");
      return true;
    });
    const result = await f.service.replyToInbox(options);
    expect(result.uncertain).toBe(true);
    expect(f.page.keyboard.insertText).not.toHaveBeenCalled();
    expect(f.box.press).not.toHaveBeenCalled();
    if (change === "draft") expect(f.getDraft()).toBe("Draft baru");
  }
});

test("incoming message after typing cancels Enter and retains the reservation", async () => {
  const f = fixture();
  f.page.keyboard.insertText.mockImplementation(async (text) => {
    f.setDraft(text);
    f.page.evaluate.mockImplementation(async (fn) =>
      fn === Thread.BUBBLES_JS ? [{ ...incoming, messageId: "mid.after-typing" }] : null,
    );
  });
  const result = await f.service.replyToInbox(options);
  expect(result.uncertain).toBe(true);
  expect(f.box.press).not.toHaveBeenCalled();
  expect(Data.reserveChatReply).toHaveBeenCalledTimes(1);
  expect(Data.updateChatReplyAttempt).not.toHaveBeenCalled();
  expect(f.getDraft()).toBe(options.replyText);
  // The existing ledger remains reserved even though Enter was not reached.
  expect(Data.reserveChatReply("owned-test", url, "another-hash")).toBe(false);
});

test("failure to persist submitted status remains ambiguous after one Enter", async () => {
  const f = fixture();
  Data.updateChatReplyAttempt.mockReturnValue(false);
  const result = await f.service.replyToInbox(options);
  expect(result.uncertain).toBe(true);
  expect(f.box.press).toHaveBeenCalledTimes(1);
});
