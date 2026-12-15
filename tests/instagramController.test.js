jest.mock("../src/web/services/dataService", () => ({
  listInstagramAccounts: jest.fn(),
  getInstagramAccount: jest.fn(),
  addInstagramAccount: jest.fn(),
  deleteInstagramAccount: jest.fn(),
  getInstagramSchedule: jest.fn(),
  listInstagramPosts: jest.fn(),
  listInstagramSchedules: jest.fn(),
  getInstagramAnalytics: jest.fn(),
  getInstagramMessages: jest.fn(),
  listInstagramThreads: jest.fn(),
  getListings: jest.fn(),
  reserveInstagramDm: jest.fn(),
  updateInstagramDmAttempt: jest.fn(),
  upsertInstagramThread: jest.fn(),
  addInstagramMessage: jest.fn(),
  getInstagramFollowupCandidates: jest.fn(),
  bumpInstagramFollowup: jest.fn(),
}));
jest.mock("../src/web/services/queueService", () => ({
  isAnyRunning: jest.fn(() => false),
}));
jest.mock("../src/services/instagramBrowser", () => ({
  openInstagramSession: jest.fn(),
  isInstagramLoggedIn: jest.fn(async () => true),
  getInstagramUsername: jest.fn(async () => "shop"),
  readInstagramMetrics: jest.fn(),
  normalizeInstagramThreadUrl: jest.fn((value) => {
    try {
      const url = new URL(value);
      return url.hostname === "www.instagram.com" && /^\/direct\/t\/[^/]+\/?$/.test(url.pathname)
        ? `https://www.instagram.com/direct/t/${url.pathname.split("/")[3]}/`
        : null;
    } catch {
      return null;
    }
  }),
}));
jest.mock("../src/services/instagramDm", () => ({
  readInstagramInbox: jest.fn(),
  readInstagramThread: jest.fn(),
  sendInstagramText: jest.fn(),
}));
jest.mock("../src/services/chatReplyService", () => ({
  generateReply: jest.fn(),
}));

const data = require("../src/web/services/dataService");
const browser = require("../src/services/instagramBrowser");
const dm = require("../src/services/instagramDm");
const Controller = require("../src/web/controllers/InstagramController");

function response() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  };
}

describe("Instagram controller", () => {
  beforeEach(() => jest.clearAllMocks());

  test("lists accounts and validates new account names", async () => {
    data.listInstagramAccounts.mockReturnValue([{ id: "instagram_1", name: "IG" }]);
    const listRes = response();
    await Controller.listAccounts({}, listRes);
    expect(listRes.json).toHaveBeenCalledWith([{ id: "instagram_1", name: "IG" }]);

    const badRes = response();
    await Controller.createAccount({ body: { name: "" } }, badRes);
    expect(badRes.status).toHaveBeenCalledWith(400);

    data.addInstagramAccount.mockReturnValue({ id: "instagram_2", name: "Alun" });
    const okRes = response();
    await Controller.createAccount({ body: { name: "Alun", accountType: "business" } }, okRes);
    expect(data.addInstagramAccount).toHaveBeenCalledWith("Alun", "business");
  });

  test("syncs duplicate display names into separate thread keys", async () => {
    data.listInstagramAccounts.mockReturnValue([
      {
        id: "instagram_1",
        name: "IG",
        profile: "profiles/instagram_accounts/instagram_1",
        linked: true,
      },
    ]);
    browser.openInstagramSession.mockResolvedValue({
      page: {},
      browser: { close: jest.fn(async () => {}) },
    });
    dm.readInstagramInbox.mockResolvedValue([
      { buyer: "Instagram User", href: "https://www.instagram.com/direct/t/1/" },
      { buyer: "Instagram User", href: "https://www.instagram.com/direct/t/2/" },
    ]);
    dm.readInstagramThread.mockResolvedValue([
      { messageId: "m1", text: "Halo", isOutgoing: false, directionVerified: true },
    ]);
    data.upsertInstagramThread.mockImplementation(({ href }) => `key:${href}`);
    data.addInstagramMessage.mockReturnValue(1);

    const res = response();
    await Controller.syncThreads({}, res);
    expect(res.json).toHaveBeenCalledWith({ success: true, threads: 2, messages: 2 });
    const keys = data.addInstagramMessage.mock.calls.map((call) => call[0]);
    expect(keys).toEqual([
      "key:https://www.instagram.com/direct/t/1/",
      "key:https://www.instagram.com/direct/t/2/",
    ]);
  });

  test("sends a reply under the existing thread identity", async () => {
    data.getInstagramAccount.mockReturnValue({
      id: "instagram_1",
      name: "IG",
      profile: "profiles/instagram_accounts/instagram_1",
      linked: true,
    });
    browser.openInstagramSession.mockResolvedValue({
      page: {},
      browser: { close: jest.fn(async () => {}) },
    });
    dm.readInstagramThread.mockResolvedValue([
      { messageId: "m2", text: "Masih ada?", isOutgoing: false, directionVerified: true },
    ]);
    dm.sendInstagramText.mockResolvedValue({ status: "submitted", deliveryVerified: false });
    data.listInstagramThreads.mockReturnValue([
      { buyer: "buyer_1", href: "https://www.instagram.com/direct/t/42/" },
    ]);
    data.reserveInstagramDm.mockReturnValue(true);
    data.updateInstagramDmAttempt.mockReturnValue(true);
    data.upsertInstagramThread.mockReturnValue("instagram_1::buyer_1::");

    const res = response();
    await Controller.sendMessage(
      {
        body: {
          accountId: "instagram_1",
          threadUrl: "https://www.instagram.com/direct/t/42/",
          text: "Masih ada kak",
        },
      },
      res,
    );
    expect(data.upsertInstagramThread).toHaveBeenCalledWith(
      expect.objectContaining({ buyer: "42", href: "https://www.instagram.com/direct/t/42/" }),
    );
    expect(data.addInstagramMessage).toHaveBeenCalledWith(
      "instagram_1::buyer_1::",
      "bot",
      "Masih ada kak",
      expect.anything(),
    );
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ status: "submitted", deliveryVerified: false }),
    );
  });

  test("refuses a DM when the last message is not a verified buyer message", async () => {
    data.getInstagramAccount.mockReturnValue({
      id: "instagram_1",
      name: "IG",
      profile: "profiles/instagram_accounts/instagram_1",
      linked: true,
    });
    browser.openInstagramSession.mockResolvedValue({
      page: {},
      browser: { close: jest.fn(async () => {}) },
    });
    dm.readInstagramThread.mockResolvedValue([
      { messageId: "m1", text: "Halo", isOutgoing: true, directionVerified: true },
    ]);

    const res = response();
    await Controller.sendMessage(
      {
        body: {
          accountId: "instagram_1",
          threadUrl: "https://www.instagram.com/direct/t/42/",
          text: "Halo kak",
        },
      },
      res,
    );
    expect(res.status).toHaveBeenCalledWith(409);
    expect(dm.sendInstagramText).not.toHaveBeenCalled();
  });

  test("runFollowup halts batch without bumping or counting when deliveryVerified is false", async () => {
    const chatReply = require("../src/services/chatReplyService");
    data.getInstagramFollowupCandidates.mockReturnValue([
      { key: "ig_k1", account_id: "instagram_1", href: "https://www.instagram.com/direct/t/42/" },
      { key: "ig_k2", account_id: "instagram_1", href: "https://www.instagram.com/direct/t/43/" },
    ]);
    data.getInstagramAccount.mockReturnValue({
      id: "instagram_1",
      name: "IG",
      profile: "profiles/instagram_accounts/instagram_1",
      linked: true,
    });
    browser.openInstagramSession.mockResolvedValue({
      page: {},
      browser: { close: jest.fn(async () => {}) },
    });
    dm.readInstagramThread.mockResolvedValue([
      { messageId: "m1", text: "Apakah masih berminat?", isOutgoing: true, directionVerified: true },
    ]);
    chatReply.generateReply.mockResolvedValue({ reply: "Halo kak, unit masih ready", engine: "api" });
    dm.sendInstagramText.mockResolvedValue({ status: "submitted", deliveryVerified: false });

    const res = response();
    await Controller.runFollowup({}, res);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false, handled: 0, uncertain: true }),
    );
    expect(data.bumpInstagramFollowup).not.toHaveBeenCalled();
    expect(dm.sendInstagramText).toHaveBeenCalledTimes(1);
  });
});
