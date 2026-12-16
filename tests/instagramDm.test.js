const {
  classifyInstagramMessage,
  inboxBuyer,
  sendInstagramText,
} = require("../src/services/instagramDm");

function makePage({
  message = "Halo kak",
  reserved = true,
  rows = null,
  appendOnEnter = false,
} = {}) {
  let typed = "";
  let presses = 0;
  const currentRows = Array.isArray(rows) ? rows.map((r) => ({ ...r })) : null;
  const composer = {
    count: async () => 1,
    click: async () => {},
    evaluate: async (fn) => fn({ value: "", innerText: typed }),
    first: () => composer,
  };
  const page = {
    typed: () => typed,
    presses: () => presses,
    url: () => "https://www.instagram.com/direct/t/42/",
    goto: async () => {},
    waitForFunction: async () => {},
    waitForTimeout: async () => {},
    keyboard: {
      insertText: async (value) => {
        typed = value;
      },
      press: async (key) => {
        if (key === "Enter") {
          presses += 1;
          if (appendOnEnter && currentRows) {
            currentRows.push({ sender: "shop", text: typed });
          }
        }
      },
    },
    locator: () => composer,
    reserved,
  };
  if (currentRows) {
    page.evaluate = async () => currentRows.map((r) => ({ ...r }));
  }
  return page;
}

const options = (overrides = {}) => ({
  threadUrl: "https://www.instagram.com/direct/t/42/",
  beforeSubmit: async () => true,
  onSubmitted: async () => true,
  ...overrides,
});

describe("Instagram DM guarded submit", () => {
  test("classifies direction only from an exact sender label", () => {
    expect(classifyInstagramMessage({ sender: "shop" }, "shop")).toEqual({
      isOutgoing: true,
      directionVerified: true,
    });
    expect(classifyInstagramMessage({ sender: "buyer_1" }, "shop")).toEqual({
      isOutgoing: false,
      directionVerified: true,
    });
    expect(classifyInstagramMessage({ sender: "shopping" }, "shop")).toEqual({
      isOutgoing: false,
      directionVerified: true,
    });
    expect(classifyInstagramMessage({ side: "in" }, "shop")).toEqual({
      isOutgoing: null,
      directionVerified: false,
    });
    expect(classifyInstagramMessage({ side: "out" }, "shop")).toEqual({
      isOutgoing: null,
      directionVerified: false,
    });
    expect(classifyInstagramMessage({}, "shop")).toEqual({
      isOutgoing: null,
      directionVerified: false,
    });
    expect(
      classifyInstagramMessage(
        { sender: "shop", text: "[Pesan nonteks: isi tidak dapat diverifikasi]" },
        "shop",
      ),
    ).toEqual({
      isOutgoing: null,
      directionVerified: false,
    });
    expect(
      classifyInstagramMessage(
        { sender: "buyer_1", text: "[Pesan nonteks: isi tidak dapat diverifikasi]" },
        "shop",
      ),
    ).toEqual({
      isOutgoing: null,
      directionVerified: false,
    });
    // No sender label (reel/clip share rows): bubble alignment decides.
    expect(classifyInstagramMessage({ justify: "flex-end", text: "some.clip" }, "shop")).toEqual({
      isOutgoing: true,
      directionVerified: true,
    });
    expect(classifyInstagramMessage({ justify: "flex-start", text: "some.clip" }, "shop")).toEqual({
      isOutgoing: false,
      directionVerified: true,
    });
    // Label evidence wins over alignment when both exist.
    expect(
      classifyInstagramMessage({ sender: "shop", justify: "flex-start", text: "halo" }, "shop"),
    ).toEqual({
      isOutgoing: true,
      directionVerified: true,
    });
    // Placeholder rows stay unverified even with alignment.
    expect(
      classifyInstagramMessage(
        { justify: "flex-end", text: "[Pesan nonteks: isi tidak dapat diverifikasi]" },
        "shop",
      ),
    ).toEqual({
      isOutgoing: null,
      directionVerified: false,
    });
  });

  test("parses a thread row from inbox preview text", () => {
    expect(inboxBuyer("Instagram User\nYou: halo permisi\n·\n10w")).toBe("Instagram User");
    expect(inboxBuyer("Requests\nGeneral")).toBeNull();
    expect(inboxBuyer("")).toBeNull();
  });

  test("reserves before typing, presses Enter once, and marks unverified when username is absent", async () => {
    const page = makePage();
    const events = [];
    const submittedFlags = [];
    const result = await sendInstagramText(page, "api", "Halo kak", {
      ...options(),
      beforeSubmit: async () => {
        events.push("reserve");
        return true;
      },
      onSubmitted: async (verified) => {
        events.push("submitted");
        submittedFlags.push(verified);
        return true;
      },
    });
    expect(result).toEqual({ status: "unverified", deliveryVerified: false, messageId: null });
    expect(events).toEqual(["reserve", "submitted"]);
    expect(submittedFlags).toEqual([false]);
    expect(page.presses()).toBe(1);
    expect(page.typed()).toBe("Halo kak");
  });

  test("verifies delivery via post-submit readback when a new outgoing row appears with exact text", async () => {
    const page = makePage({
      rows: [{ sender: "buyer_1", text: "Masih ada?" }],
      appendOnEnter: true,
    });
    const submittedFlags = [];
    const result = await sendInstagramText(page, "api", "Masih ready kak", {
      ...options({ username: "shop" }),
      onSubmitted: async (verified) => {
        submittedFlags.push(verified);
        return true;
      },
    });
    expect(result).toEqual({
      status: "submitted",
      deliveryVerified: true,
      messageId: expect.stringMatching(/^[a-f0-9]{32}$/),
    });
    expect(submittedFlags).toEqual([true]);

    // When no new outgoing row appears after Enter -> deliveryVerified: false, status: unverified
    const unverifiedPage = makePage({
      rows: [
        { sender: "buyer_1", text: "Masih ada?" },
        { sender: "shop", text: "Masih ready kak" },
      ],
      appendOnEnter: false,
    });
    const unverifiedFlags = [];
    const unverifiedResult = await sendInstagramText(unverifiedPage, "api", "Masih ready kak", {
      ...options({ username: "shop" }),
      onSubmitted: async (verified) => {
        unverifiedFlags.push(verified);
        return true;
      },
    });
    expect(unverifiedResult).toEqual({
      status: "unverified",
      deliveryVerified: false,
      messageId: null,
    });
    expect(unverifiedFlags).toEqual([false]);
  });

  test("does not type or press Enter when reservation is blocked", async () => {
    const page = makePage();
    await expect(
      sendInstagramText(page, "api", "Halo", options({ beforeSubmit: async () => false })),
    ).rejects.toThrow("INSTAGRAM_ATTEMPT_BLOCKED");
    expect(page.presses()).toBe(0);
    expect(page.typed()).toBe("");
  });

  test("marks uncertain when submission callback fails", async () => {
    const page = makePage();
    await expect(
      sendInstagramText(page, "api", "Halo", options({ onSubmitted: async () => false })),
    ).rejects.toMatchObject({ code: "INSTAGRAM_SUBMIT_UNCERTAIN" });
    expect(page.presses()).toBe(1);
  });
});
