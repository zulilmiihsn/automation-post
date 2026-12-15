const {
  classifyInstagramMessage,
  inboxBuyer,
  sendInstagramText,
} = require("../src/services/instagramDm");

function makePage({ message = "Halo kak", reserved = true } = {}) {
  let typed = "";
  let presses = 0;
  const composer = {
    count: async () => 1,
    click: async () => {},
    evaluate: async (fn) => fn({ value: "", innerText: typed }),
    first: () => composer,
  };
  return {
    typed: () => typed,
    presses: () => presses,
    url: () => "https://www.instagram.com/direct/t/42/",
    goto: async () => {},
    waitForFunction: async () => {},
    keyboard: {
      insertText: async (value) => {
        typed = value;
      },
      press: async (key) => {
        if (key === "Enter") presses += 1;
      },
    },
    locator: () => composer,
    reserved,
  };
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
  });

  test("parses a thread row from inbox preview text", () => {
    expect(inboxBuyer("Instagram User\nYou: halo permisi\n·\n10w")).toBe("Instagram User");
    expect(inboxBuyer("Requests\nGeneral")).toBeNull();
    expect(inboxBuyer("")).toBeNull();
  });

  test("reserves before typing and presses Enter exactly once", async () => {
    const page = makePage();
    const events = [];
    const result = await sendInstagramText(page, "api", "Halo kak", {
      ...options(),
      beforeSubmit: async () => {
        events.push("reserve");
        return true;
      },
      onSubmitted: async () => {
        events.push("submitted");
        return true;
      },
    });
    expect(result).toEqual({ status: "submitted", deliveryVerified: false });
    expect(events).toEqual(["reserve", "submitted"]);
    expect(page.presses()).toBe(1);
    expect(page.typed()).toBe("Halo kak");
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
