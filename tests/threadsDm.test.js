const {
  classifyThreadsDmMessage,
  isValidThreadsDmUsername,
  normalizeThreadsDmThreadUrl,
  normalizeThreadsUsername,
  readThreadsDmInbox,
  sendThreadsDmText,
} = require("../src/services/threadsDm");

function makePage({ recipientOk = true, inbox = null } = {}) {
  const state = {
    url: "https://www.threads.com/messages/t/42",
    typed: "",
    presses: 0,
    rows: [{ text: "Apa masih ada?", justify: "flex-start" }],
    inbox: inbox || { rows: [], empty: true },
  };
  const composer = {
    count: async () => 1,
    first: () => composer,
    click: async () => {},
    evaluate: async (fn) => fn({ innerText: state.typed }),
    waitFor: async () => {},
  };
  return {
    state,
    url: () => state.url,
    goto: async (url) => {
      state.url = url;
    },
    waitForTimeout: async () => {},
    waitForFunction: async () => {},
    keyboard: {
      insertText: async (value) => {
        state.typed = value;
      },
      press: async (key) => {
        if (key !== "Enter") return;
        state.presses += 1;
        state.rows.push({ text: state.typed, justify: "flex-end" });
        state.typed = "";
      },
    },
    locator: () => composer,
    getByRole: () => ({ count: async () => 0, first: () => ({ click: async () => {} }) }),
    evaluate: async (script) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_RECIPIENT")) return recipientOk;
      if (source.includes("THREADS_DM_MESSAGES")) return state.rows;
      if (source.includes("THREADS_DM_INBOX")) return state.inbox;
      return null;
    },
  };
}

describe("Threads DM guards", () => {
  test("normalizes usernames and thread URLs strictly", () => {
    expect(normalizeThreadsUsername(" @Buyer_1 ")).toBe("buyer_1");
    expect(isValidThreadsDmUsername("buyer_1")).toBe(true);
    expect(isValidThreadsDmUsername("buyer 1")).toBe(false);
    expect(normalizeThreadsDmThreadUrl("https://www.threads.com/messages/t/42/")).toBe(
      "https://www.threads.com/messages/t/42",
    );
    expect(normalizeThreadsDmThreadUrl("/messages/t/42")).toBe(
      "https://www.threads.com/messages/t/42",
    );
    expect(normalizeThreadsDmThreadUrl("https://www.threads.com/messages/new")).toBeNull();
    expect(normalizeThreadsDmThreadUrl("https://threads.com.evil.com/messages/t/42")).toBeNull();
  });

  test("classifies direction only from bubble alignment evidence", () => {
    expect(classifyThreadsDmMessage({ justify: "flex-end" })).toEqual({
      isOutgoing: true,
      directionVerified: true,
    });
    expect(classifyThreadsDmMessage({ justify: "flex-start" })).toEqual({
      isOutgoing: false,
      directionVerified: true,
    });
    expect(classifyThreadsDmMessage({ justify: "normal" })).toEqual({
      isOutgoing: false,
      directionVerified: false,
    });
    expect(classifyThreadsDmMessage({})).toEqual({
      isOutgoing: false,
      directionVerified: false,
    });
  });

  test("reserves before typing and verifies the outgoing bubble after Enter", async () => {
    const page = makePage();
    const events = [];
    const result = await sendThreadsDmText(page, "Halo kak, masih ada", {
      threadUrl: "https://www.threads.com/messages/t/42",
      username: "buyer123",
      beforeSubmit: async () => {
        events.push("reserve");
        return true;
      },
      onSubmitted: async () => {
        events.push("submitted");
        return true;
      },
    });
    expect(result).toEqual({
      status: "submitted",
      threadUrl: "https://www.threads.com/messages/t/42",
      deliveryVerified: true,
    });
    expect(events).toEqual(["reserve", "submitted"]);
    expect(page.state.presses).toBe(1);
  });

  test("does not type or press Enter when reservation is blocked", async () => {
    const page = makePage();
    await expect(
      sendThreadsDmText(page, "Halo", {
        threadUrl: "https://www.threads.com/messages/t/42",
        username: "buyer123",
        beforeSubmit: async () => false,
        onSubmitted: async () => true,
      }),
    ).rejects.toThrow("THREADS_DM_ATTEMPT_BLOCKED");
    expect(page.state.presses).toBe(0);
    expect(page.state.rows).toHaveLength(1);
  });

  test("stops before reserving when the recipient cannot be verified", async () => {
    const page = makePage({ recipientOk: false });
    let reserved = false;
    await expect(
      sendThreadsDmText(page, "Halo", {
        threadUrl: "https://www.threads.com/messages/t/42",
        username: "buyer123",
        beforeSubmit: async () => {
          reserved = true;
          return true;
        },
        onSubmitted: async () => true,
      }),
    ).rejects.toThrow("THREADS_DM_RECIPIENT_MISMATCH");
    expect(reserved).toBe(false);
    expect(page.state.presses).toBe(0);
  });

  test("marks uncertain when the submission callback fails", async () => {
    const page = makePage();
    await expect(
      sendThreadsDmText(page, "Halo", {
        threadUrl: "https://www.threads.com/messages/t/42",
        username: "buyer123",
        beforeSubmit: async () => true,
        onSubmitted: async () => false,
      }),
    ).rejects.toMatchObject({ code: "THREADS_DM_SUBMIT_UNCERTAIN" });
    expect(page.state.presses).toBe(1);
  });

  test("reads inbox rows and accepts a genuinely empty inbox", async () => {
    const page = makePage({
      inbox: {
        rows: [{ href: "/messages/t/42/", username: "buyer123", preview: "Apa masih ada?" }],
        empty: false,
      },
    });
    await expect(readThreadsDmInbox(page)).resolves.toEqual([
      {
        href: "https://www.threads.com/messages/t/42",
        username: "buyer123",
        preview: "Apa masih ada?",
      },
    ]);

    const emptyPage = makePage({ inbox: { rows: [], empty: true } });
    await expect(readThreadsDmInbox(emptyPage)).resolves.toEqual([]);

    const brokenPage = makePage({ inbox: { rows: [], empty: false } });
    await expect(readThreadsDmInbox(brokenPage)).rejects.toThrow("THREADS_DM_INBOX_UNRESOLVED");
  });
});
