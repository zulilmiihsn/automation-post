const { apiRequest, ensureQueueIdle, requireFlag } = require("./core");

async function handleInbox(channel, flags) {
  const qs = flags.account ? `?accountId=${encodeURIComponent(String(flags.account))}` : "";
  if (channel === "facebook") return apiRequest("GET", `/api/chat/threads${qs}`);
  if (channel === "threads") return apiRequest("GET", `/api/threads/dm/threads${qs}`);
  if (channel === "instagram") return apiRequest("GET", `/api/instagram/threads${qs}`);
  if (channel === "x") return apiRequest("GET", `/api/x/dm/threads${qs}`);
  throw new Error("Channel inbox wajib: facebook | threads | instagram | x");
}

async function handleMessages(channel, threadKey) {
  if (!threadKey) throw new Error("Isi threadKey: messages <channel> <threadKey>");
  if (channel === "facebook") {
    const encoded = Buffer.from(threadKey, "utf8").toString("base64url");
    return apiRequest("GET", `/api/chat/threads/${encoded}/messages`);
  }
  const encoded = encodeURIComponent(threadKey);
  if (channel === "threads")
    return apiRequest("GET", `/api/threads/dm/threads/${encoded}/messages`);
  if (channel === "instagram")
    return apiRequest("GET", `/api/instagram/threads/${encoded}/messages`);
  if (channel === "x") return apiRequest("GET", `/api/x/dm/threads/${encoded}/messages`);
  throw new Error("Channel messages wajib: facebook | threads | instagram | x");
}

async function handleSyncInbox(channel, flags) {
  await ensureQueueIdle();
  const body = flags.account ? { accountId: String(flags.account) } : {};
  if (channel === "facebook") return apiRequest("POST", "/api/chat/sync", body);
  if (channel === "threads") return apiRequest("POST", "/api/threads/dm/sync", body);
  if (channel === "instagram") return apiRequest("POST", "/api/instagram/threads/sync", body);
  if (channel === "x") return apiRequest("POST", "/api/x/dm/sync", body);
  throw new Error("Channel sync-inbox wajib: facebook | threads | instagram | x");
}

async function handleSendDm(channel, flags) {
  await ensureQueueIdle();
  const accountId = requireFlag(flags, "account");
  const text = requireFlag(flags, "text");
  if (channel === "facebook") {
    const threadKey = requireFlag(flags, "thread", "thread key dari inbox facebook");
    return apiRequest("POST", "/api/chat/send", { accountId, threadKey, text });
  }
  if (channel === "threads") {
    const payload = { accountId, text };
    if (flags.thread) payload.threadUrl = String(flags.thread);
    if (flags.user) payload.username = String(flags.user);
    if (!payload.threadUrl && !payload.username) {
      throw new Error("Threads DM wajib --thread=<url> atau --user=<username>");
    }
    return apiRequest("POST", "/api/threads/dm/send", payload);
  }
  if (channel === "instagram") {
    const threadUrl = requireFlag(flags, "thread", "URL thread DM Instagram");
    return apiRequest("POST", "/api/instagram/send", { accountId, threadUrl, text });
  }
  if (channel === "x") {
    const threadUrl = requireFlag(flags, "thread", "URL thread DM X");
    return apiRequest("POST", "/api/x/dm/send", { accountId, threadUrl, text });
  }
  throw new Error("Channel send-dm wajib: facebook | threads | instagram | x");
}

async function handleFollowupDm(channel, flags) {
  await ensureQueueIdle();
  const body = flags.account ? { accountId: String(flags.account) } : {};
  if (channel === "facebook") return apiRequest("POST", "/api/chat/followup", body);
  if (channel === "threads") return apiRequest("POST", "/api/threads/dm/followup", body);
  if (channel === "instagram") return apiRequest("POST", "/api/instagram/followup", body);
  if (channel === "x") return apiRequest("POST", "/api/x/dm/followup", body);
  throw new Error("Channel followup-dm wajib: facebook | threads | instagram | x");
}

module.exports = {
  handleFollowupDm,
  handleInbox,
  handleMessages,
  handleSendDm,
  handleSyncInbox,
};
