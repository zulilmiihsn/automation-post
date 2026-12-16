const ChatService = require("../src/services/chatService");
const {
  normalizeThreadUrl,
  openThreadByBuyer,
  sendTextToThread,
  BUBBLES_JS,
  readChatBubbles,
  resolveInboxThreadUrl,
  collectResolvedInboxRows,
  assertChatPageReady,
} = require("../src/services/chatThread");
const { chromium } = require("playwright");
// Local headless Chromium startup can exceed Jest's default 5s on this machine.
jest.setTimeout(30000);

test("resolver panel memakai link Messenger dan menolak identitas ambigu", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const row = {
      buyer: "Pembeli",
      topic: "2019 Honda Scoopy",
      rowText: "Pembeli · 2019 Honda Scoopy",
    };
    const html =
      '<div role="button">Pembeli · 2019 Honda Scoopy</div><div role="textbox" contenteditable="true" aria-label="Tulis ke Pembeli · 2019 Honda Scoopy"></div><button aria-label="Pengaturan Obrolan">Menu</button><a role="menuitem" href="/messages/t/123/">Buka di Messenger</a>';
    await page.setContent(html);
    await expect(resolveInboxThreadUrl(page, row)).resolves.toBe(
      "https://www.facebook.com/messages/t/123",
    );
    await page.setContent(
      html
        .replace("Tulis ke Pembeli", "Write to Pembeli")
        .replace("Pengaturan Obrolan", "Chat settings")
        .replace("Buka di Messenger", "Open in Messenger"),
    );
    await expect(resolveInboxThreadUrl(page, row)).resolves.toBe(
      "https://www.facebook.com/messages/t/123",
    );
    await page
      .locator('[role="textbox"]')
      .evaluate((el) => el.setAttribute("aria-label", "Write to Orang Lain"));
    await expect(resolveInboxThreadUrl(page, row, 1000)).rejects.toThrow("Identitas panel");
    await page.setContent(html + '<div role="button">Pembeli · 2019 Honda Scoopy</div>');
    await expect(resolveInboxThreadUrl(page, row)).rejects.toThrow("Baris inbox tidak unik");
    await page.setContent(html.replace("/messages/t/123/", "https://evil.example/messages/t/123"));
    await expect(resolveInboxThreadUrl(page, row)).rejects.toThrow("Link Messenger tidak valid");
  } finally {
    await browser.close();
  }
}, 30000);

test("sinkronisasi tetap mewajibkan panel terikat walau baris sudah memuat URL", async () => {
  const row = {
    buyer: "Pembeli",
    topic: "2019 Honda Scoopy",
    line: "Pembeli · 2019 Honda Scoopy",
    rowText: "Pembeli · 2019 Honda Scoopy",
    href: "/messages/t/123/",
  };
  const page = {
    goto: jest.fn(),
    url: () => "https://www.facebook.com/marketplace/inbox",
    waitForFunction: jest.fn(),
    evaluate: jest.fn().mockResolvedValue([row]),
  };
  page.locator = jest.fn(() => ({ filter: () => ({ evaluateAll: async () => [] }) }));
  await expect(collectResolvedInboxRows(page, 1)).rejects.toThrow("Baris inbox tidak unik");
});

function sendFixture({ appendOutgoing = true } = {}) {
  let value = "";
  const bubbles = [
    {
      text: "Halo kak",
      messageId: "mid.before-1",
      out: false,
      sys: false,
      directionVerified: true,
    },
  ];
  const box = {
    innerText: jest.fn(async () => value),
    click: jest.fn(),
    press: jest.fn(async () => {
      const sent = value;
      value = "";
      if (appendOutgoing && sent) {
        bubbles.push({
          text: `Anda mengirim\n${sent}\nTerkirim`,
          messageId: `mid.after-${bubbles.length}`,
          out: true,
          sys: false,
          directionVerified: true,
        });
      }
    }),
    elementHandle: jest.fn(async () => ({})),
  };
  const boxes = {
    filter: jest.fn().mockReturnThis(),
    first: jest.fn(() => box),
    count: jest.fn(async () => 1),
  };
  const page = {
    evaluate: jest.fn(async (fn) => (fn === BUBBLES_JS ? bubbles.map((b) => ({ ...b })) : null)),
    url: () => "https://www.facebook.com/messages/t/123",
    locator: jest.fn(() => boxes),
    keyboard: {
      insertText: jest.fn(async (text) => {
        value = text;
      }),
    },
    waitForFunction: jest.fn(),
    waitForTimeout: jest.fn(),
  };
  return { page, box };
}

test("manual submit memesan sebelum satu Enter dan memverifikasi bubble keluar baru", async () => {
  const { page, box } = sendFixture({ appendOutgoing: true });
  const beforeSubmit = jest.fn(async () => true);
  const onSubmitted = jest.fn();
  const result = await sendTextToThread(page, null, "Pesan uji", {
    threadUrl: page.url(),
    beforeSubmit,
    onSubmitted,
  });
  expect(result).toEqual({
    status: "submitted",
    deliveryVerified: true,
    messageId: "mid.after-1",
  });
  expect(beforeSubmit).toHaveBeenCalledTimes(1);
  expect(box.press).toHaveBeenCalledTimes(1);
  expect(beforeSubmit.mock.invocationCallOrder[0]).toBeLessThan(
    box.press.mock.invocationCallOrder[0],
  );
  expect(onSubmitted).toHaveBeenCalledTimes(1);
  expect(onSubmitted).toHaveBeenCalledWith(true);

  const unverifiedFixture = sendFixture({ appendOutgoing: false });
  const onUnverified = jest.fn();
  const unverifiedResult = await sendTextToThread(unverifiedFixture.page, null, "Pesan uji", {
    threadUrl: unverifiedFixture.page.url(),
    beforeSubmit: async () => true,
    onSubmitted: onUnverified,
  });
  expect(unverifiedResult).toEqual({
    status: "unverified",
    deliveryVerified: false,
    messageId: null,
  });
  expect(onUnverified).toHaveBeenCalledWith(false);
});

test("manual submit tidak menekan Enter bila reservasi ditolak", async () => {
  const { page, box } = sendFixture();
  await expect(
    sendTextToThread(page, null, "Pesan uji", {
      threadUrl: page.url(),
      beforeSubmit: async () => false,
      onSubmitted: jest.fn(),
    }),
  ).rejects.toMatchObject({ code: "CHAT_ATTEMPT_BLOCKED" });
  expect(box.press).not.toHaveBeenCalled();
});

test("manual submit ambigu tidak diulang", async () => {
  const { page, box } = sendFixture();
  page.waitForFunction.mockRejectedValue(new Error("timeout"));
  await expect(
    sendTextToThread(page, null, "Pesan uji", {
      threadUrl: page.url(),
      beforeSubmit: async () => true,
      onSubmitted: jest.fn(),
    }),
  ).rejects.toMatchObject({ code: "CHAT_SUBMIT_UNCERTAIN" });
  expect(box.press).toHaveBeenCalledTimes(1);
});

test("textbox terlepas setelah Enter tetap ambigu dan tidak dicatat submitted", async () => {
  const { page, box } = sendFixture();
  const onSubmitted = jest.fn();
  page.waitForFunction.mockImplementation(async (predicate) => {
    expect(predicate({ isConnected: false, innerText: "" })).toBe(false);
    expect(predicate({ isConnected: true, innerText: "masih ada" })).toBe(false);
    expect(predicate({ isConnected: true, innerText: "" })).toBe(true);
    throw new Error("textbox detached");
  });
  await expect(
    sendTextToThread(page, null, "Pesan uji", {
      threadUrl: page.url(),
      beforeSubmit: async () => true,
      onSubmitted,
    }),
  ).rejects.toMatchObject({ code: "CHAT_SUBMIT_UNCERTAIN" });
  expect(box.press).toHaveBeenCalledTimes(1);
  expect(onSubmitted).not.toHaveBeenCalled();
});

test("perubahan URL setelah Enter tidak dianggap submitted", async () => {
  const { page, box } = sendFixture();
  const target = page.url();
  const onSubmitted = jest.fn();
  box.press.mockImplementation(async () => {
    page.url = () => "https://www.facebook.com/messages/t/456";
  });
  await expect(
    sendTextToThread(page, null, "Pesan uji", {
      threadUrl: target,
      beforeSubmit: async () => true,
      onSubmitted,
    }),
  ).rejects.toMatchObject({ code: "CHAT_SUBMIT_UNCERTAIN" });
  expect(box.press).toHaveBeenCalledTimes(1);
  expect(onSubmitted).not.toHaveBeenCalled();
});

test("normalisasi hanya menerima URL thread Facebook yang valid", () => {
  expect(normalizeThreadUrl("/messages/t/123/?ref=notif")).toBe(
    "https://www.facebook.com/messages/t/123",
  );
  expect(normalizeThreadUrl("https://web.facebook.com/marketplace/inbox/thread/456?x=1")).toBe(
    "https://www.facebook.com/marketplace/inbox/thread/456",
  );
  expect(normalizeThreadUrl("https://facebook.com.evil.example/messages/t/123")).toBeNull();
  expect(normalizeThreadUrl("https://facebook.com/marketplace/inbox")).toBeNull();
  expect(normalizeThreadUrl("http://facebook.com/messages/t/123")).toBeNull();
});

test("identifikasi arah ambigu dan teks duplikat tidak diklaim aman", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(
      '<main role="main"><section role="log"><div role="article" data-message-id="a" aria-label="Pukul 12:00, Pembeli:">Pesan sama</div><div role="article" data-message-id="unknown">Tanpa nama</div><div role="article" data-message-id="b" aria-label="Pukul 12:01, Pembeli:">Pesan sama</div></section></main>',
    );
    const messages = await page.evaluate(BUBBLES_JS, { buyerFirst: "pembeli", myName: "penjual" });
    expect(messages.find((item) => item.text === "Pesan sama")).toMatchObject({
      directionVerified: true,
      duplicateText: true,
    });
    expect(messages.find((item) => item.text === "Tanpa nama")).toMatchObject({
      directionVerified: false,
    });
    expect(messages[messages.length - 1]).toMatchObject({
      text: "Pesan sama",
      duplicateText: true,
    });
  } finally {
    await browser.close();
  }
});

test("label pesan Facebook Indonesia mengenali Anda, tetapi pengirim kosong tetap ambigu", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(
      '<main role="main"><section role="log"><div role="article" data-message-id="m1" aria-label="Pukul Kamis 12:57, Anda: Balasan"><div role="presentation">Balasan</div></div><div role="article" data-message-id="m2" aria-label="Pukul 06.20, : Pertanyaan"><div role="presentation" aria-label="Masukkan, Pesan dikirim pukul 06.20 oleh Pembeli: Pertanyaan">Pertanyaan</div></div></section></main>',
    );
    const messages = await page.evaluate(BUBBLES_JS, { buyerFirst: "pembeli", myName: "penjual" });
    expect(messages.find((m) => m.text === "Balasan")).toMatchObject({
      out: true,
      directionVerified: true,
    });
    expect(messages.find((m) => m.text === "Pertanyaan")).toMatchObject({
      directionVerified: false,
    });
  } finally {
    await browser.close();
  }
});

test("pembungkus pesan bersarang tidak dihitung duplikat dan label dalam article tetap ditemukan", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const wrappers = '<div role="presentation">'.repeat(9) + "Balasan lama" + "</div>".repeat(9);
    await page.setContent(
      `<main role="main"><section role="log"><div role="article"><div data-message-id="mid.test-123" aria-label="Pukul 2 November 2026 19.30, Anda: Balasan lama">${wrappers}</div></div></section></main>`,
    );
    const messages = await page.evaluate(BUBBLES_JS, { buyerFirst: "pembeli", myName: "penjual" });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      text: "Balasan lama",
      messageId: "mid.test-123",
      out: true,
      directionVerified: true,
      duplicateText: false,
    });
  } finally {
    await browser.close();
  }
});

test("nama depan mirip, awalan Anda, dan posisi bubble tidak membuktikan identitas pengirim", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const authors = [
      "Sandi Saputra",
      "Sandi Sapularang",
      "Anda Putri",
      "You",
      "Rayyan Isan",
      "Rayyan Iqbal",
      "",
    ];
    await page.setContent(
      '<main role="main"><section role="log">' +
        authors
          .map(
            (author, index) =>
              `<div role="article"><div data-message-id="mid.${index}" aria-label="Pukul 12:00, ${author}: Pesan ${index}"><div role="presentation">Pesan ${index}</div></div></div>`,
          )
          .join("") +
        "</section></main>",
    );
    const messages = await page.evaluate(BUBBLES_JS, {
      buyerFirst: "Rayyan Isan",
      myName: "Sandi Sapularang",
    });
    expect(messages.map((m) => ({ out: m.out, verified: m.directionVerified }))).toEqual([
      { out: null, verified: false },
      { out: null, verified: false },
      { out: null, verified: false },
      { out: true, verified: true },
      { out: false, verified: true },
      { out: null, verified: false },
      { out: null, verified: false },
    ]);
    const shared = await page.evaluate(BUBBLES_JS, {
      buyerFirst: "Rayyan Isan",
      myName: "Rayyan Isan",
    });
    expect(shared.find((m) => m.text === "Pesan 4")).toMatchObject({
      out: false,
      directionVerified: true,
    });
  } finally {
    await browser.close();
  }
});

test("rekonstruksi log mempertahankan pesan pendek/nonteks dan tidak menebak pengirim kosong", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.route("**/*", (route) => route.abort());
    await page.setContent(
      require("node:fs").readFileSync(
        require("node:path").join(__dirname, "fixtures/chat-observed-dom.html"),
        "utf8",
      ),
    );
    const messages = await page.evaluate(BUBBLES_JS, { buyerFirst: "Buyer", myName: "Seller" });
    expect(messages).toHaveLength(5);
    expect(messages[0]).toMatchObject({
      messageId: "mid.fixture.incoming",
      out: null,
      directionVerified: false,
    });
    expect(messages[1]).toMatchObject({
      out: true,
      directionVerified: true,
      duplicateText: false,
    });
    expect(messages[2]).toMatchObject({ text: "P", out: false, directionVerified: true });
    expect(messages[3]).toMatchObject({ sys: false, out: false, directionVerified: true });
    expect(messages[4]).toMatchObject({
      messageId: "mid.fixture.media",
      out: null,
      directionVerified: false,
    });
    await page.setContent(
      '<main role="main"><section role="log"><div role="article" data-message-id="mid.long" aria-label="Pukul 12:00, Buyer: Long"><div role="presentation">' +
        "x".repeat(700) +
        "</div></div></section></main>",
    );
    expect(
      (await page.evaluate(BUBBLES_JS, { buyerFirst: "Buyer", myName: "Seller" }))[0].text,
    ).toHaveLength(700);
  } finally {
    await browser.close();
  }
});

test("gate PIN/restriksi hanya membaca DOM lokal, tidak mengisi atau menutup dialog", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.route("**/*", (route) => route.abort());
    const adapter = {
      url: () => "https://www.facebook.com/messages/t/123",
      evaluate: (fn) => page.evaluate(fn),
    };
    await page.setContent(
      '<h2>Masukkan PIN untuk memulihkan obrolan Anda</h2><input aria-label="PIN" type="password">',
    );
    await expect(assertChatPageReady(adapter)).rejects.toMatchObject({ code: "CHAT_PIN_REQUIRED" });
    expect(await page.locator("input").inputValue()).toBe("");
    await page.setContent("<h2>We suspended your account</h2>");
    await expect(assertChatPageReady(adapter)).rejects.toMatchObject({
      code: "CHAT_ACCOUNT_BLOCKED",
    });
    await page.setContent(
      '<h2>Conversation</h2><input type="password" aria-label="Unrelated password">',
    );
    await expect(assertChatPageReady(adapter)).resolves.toBeUndefined();
  } finally {
    await browser.close();
  }
});

test("sender hydration is read from the same message in the active thread log", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const url = "https://www.facebook.com/messages/t/123";
    const identity = { buyerFirst: "Buyer", myName: "Seller" };
    await page.route("**/*", (route) =>
      route.fulfill({
        contentType: "text/html",
        body:
          '<main role="main"><div data-message-id="other" aria-label="Pukul 12.00, Anda: sidebar">sidebar</div>' +
          '<section role="log"><div role="presentation">Hari ini</div><div role="article" data-message-id="mid.1" aria-label="Pukul 12.00, : Hello">Hello</div></section></main>',
      }),
    );
    await page.goto(url);
    const before = await readChatBubbles(page, identity, url, 0);
    expect(before).toEqual([expect.objectContaining({ messageId: "mid.1", out: null })]);
    await page.evaluate(() => {
      setTimeout(
        () =>
          document
            .querySelector('[data-message-id="mid.1"]')
            .setAttribute("aria-label", "Pukul 12.00, Buyer: Hello"),
        100,
      );
    });
    await expect(readChatBubbles(page, identity, url)).resolves.toEqual([
      expect.objectContaining({ messageId: "mid.1", out: false, directionVerified: true }),
    ]);
    await page.locator('[role="log"]').evaluate((log) => {
      const latest = document.createElement("div");
      latest.setAttribute("role", "article");
      latest.textContent = "Pesan baru";
      log.appendChild(latest);
    });
    const incomplete = await readChatBubbles(page, identity, url, 0);
    expect(incomplete.at(-1)).toMatchObject({
      messageId: null,
      out: null,
      directionVerified: false,
    });
  } finally {
    await browser.close();
  }
});

test("polling aborts when the open thread changes before a sender is hydrated", async () => {
  const url = "https://www.facebook.com/messages/t/123";
  let current = url;
  const page = {
    url: () => current,
    evaluate: jest.fn().mockResolvedValue([{ senderPending: true, messageId: "m1" }]),
    waitForTimeout: async () => {
      current = "https://www.facebook.com/messages/t/456";
    },
  };
  await expect(
    readChatBubbles(page, { buyerFirst: "Buyer", myName: "Seller" }, url),
  ).rejects.toThrow(/thread/i);
  expect(page.evaluate).toHaveBeenCalledTimes(1);
});

test("arah pesan tanpa bukti nama tidak dianggap berasal dari kita", async () => {
  const page = {
    url: () => "https://www.facebook.com/messages/t/123",
    evaluate: jest
      .fn()
      .mockResolvedValue([{ text: "Pesan", out: true, sys: false, directionVerified: false }]),
  };
  const service = new ChatService(page, "Akun Sendiri");
  await expect(service._readHistory("Pembeli", page.url())).resolves.toEqual([
    { text: "Pesan", messageId: null, isOutgoing: null },
  ]);
});

test.each([
  [[]],
  [[{ text: "Ada kabar?", isOutgoing: false }]],
  [[{ text: "Tidak jelas", isOutgoing: null }]],
])(
  "follow-up dilewati jika riwayat kosong atau pesan terakhir bukan dari kita",
  async (history) => {
    const page = {
      locator: jest.fn(),
      url: () => "https://www.facebook.com/messages/t/123",
      evaluate: jest.fn().mockResolvedValue(null),
    };
    const service = new ChatService(page, "TEST");
    service._openThreadByBuyer = jest.fn().mockResolvedValue(true);
    service._loadFullHistory = jest.fn().mockResolvedValue();
    service._readHistory = jest.fn().mockResolvedValue(history);
    const result = await service.followUpThreads({}, [
      { key: "k", buyer: "Pembeli", topic: "Motor" },
    ]);
    expect(result).toEqual([
      expect.objectContaining({
        status: "skipped",
        reason: "pesan-terakhir-tidak-terverifikasi-sebagai-pesan-kita",
      }),
    ]);
    expect(page.locator).not.toHaveBeenCalled();
  },
);

test("follow-up membatalkan Enter ketika ID pesan terakhir berubah meskipun teks sama", async () => {
  const { page, box } = sendFixture();
  const service = new ChatService(page, "TEST");
  service._openThreadByBuyer = jest.fn().mockResolvedValue(true);
  service._loadFullHistory = jest.fn();
  service._readHistory = jest
    .fn()
    .mockResolvedValueOnce([{ text: "Pesan sama", isOutgoing: true, messageId: "mid.old" }])
    .mockResolvedValueOnce([{ text: "Pesan sama", isOutgoing: true, messageId: "mid.new" }]);
  const result = await service.followUpThreads(
    { id: "akun-test" },
    [{ key: "k", buyer: "Pembeli", topic: "Motor", href: page.url() }],
    { useAI: false, replyText: "Follow-up" },
  );
  expect(result).toEqual([
    expect.objectContaining({
      status: "failed",
      reason: expect.stringContaining("Pesan terakhir berubah"),
    }),
  ]);
  expect(box.press).not.toHaveBeenCalled();
});

test("PIN menghentikan chat tanpa mengisi rahasia atau menekan Enter", async () => {
  const page = {
    url: () => "https://www.facebook.com/messages/t/123",
    evaluate: jest.fn().mockResolvedValue("pin"),
    keyboard: { press: jest.fn() },
    locator: jest.fn(),
  };
  const service = new ChatService(page, "TEST");
  await expect(service.handleE2eeUnlock("123456")).rejects.toMatchObject({
    code: "CHAT_PIN_REQUIRED",
  });
  expect(page.keyboard.press).not.toHaveBeenCalled();
  expect(page.locator).not.toHaveBeenCalled();
});

test("thread tanpa URL valid tidak dibuka berdasarkan nama", async () => {
  const page = { goto: jest.fn(), locator: jest.fn() };
  await expect(openThreadByBuyer(page, null, { buyer: "Pembeli", topic: "Motor" })).resolves.toBe(
    false,
  );
  expect(page.goto).not.toHaveBeenCalled();
});

test("thread dialihkan ke URL lain ditolak sebelum mencari textbox", async () => {
  const page = {
    goto: jest.fn().mockResolvedValue(),
    url: () => "https://www.facebook.com/messages/t/456",
    locator: jest.fn(),
  };
  await expect(openThreadByBuyer(page, null, { href: "/messages/t/123" })).resolves.toBe(false);
  expect(page.locator).not.toHaveBeenCalled();
});

test("thread benar dengan tepat satu textbox diterima", async () => {
  const boxes = {
    filter: jest.fn().mockReturnThis(),
    first: jest.fn().mockReturnThis(),
    waitFor: jest.fn().mockResolvedValue(),
    count: jest.fn().mockResolvedValue(1),
  };
  const page = {
    goto: jest.fn().mockResolvedValue(),
    url: () => "https://web.facebook.com/messages/t/123?ref=notif",
    evaluate: jest.fn().mockResolvedValue(null),
    locator: jest.fn().mockReturnValue(boxes),
  };
  await expect(openThreadByBuyer(page, null, { href: "/messages/t/123" })).resolves.toBe(true);
  expect(page.goto).not.toHaveBeenCalled();
});

test("follow-up tidak mencari thread hanya berdasarkan nama ketika topik kosong", async () => {
  const page = { locator: jest.fn() };
  const service = new ChatService(page, "TEST");
  await expect(service._openThreadByBuyer({ buyer: "Pembeli", topic: "" })).resolves.toBe(false);
  expect(page.locator).not.toHaveBeenCalled();
});
