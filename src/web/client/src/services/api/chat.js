import { requestJson, toBase64Url } from "./http";

export const chatApi = {
  getChatThreads: (params = {}) => {
    const qs = new URLSearchParams();
    if (params.accountId) qs.set("accountId", params.accountId);
    if (params.limit) qs.set("limit", params.limit);
    return requestJson(
      `/api/chat/threads?${qs.toString()}`,
      { parseError: false },
      "Failed to fetch chat threads",
    );
  },

  getChatMessages: (threadKey) =>
    requestJson(
      `/api/chat/threads/${toBase64Url(threadKey)}/messages`,
      { parseError: false },
      "Failed to fetch chat messages",
    ),

  readChatThread: (threadKey) =>
    requestJson(
      `/api/chat/threads/${toBase64Url(threadKey)}/read`,
      { method: "POST" },
      "Failed to read thread",
    ),

  syncChatInbox: (accountId, limit = 30) =>
    requestJson(
      "/api/chat/sync",
      { method: "POST", body: { accountId, limit } },
      "Failed to sync inbox",
    ),

  runChatFollowup: (accountId) =>
    requestJson(
      "/api/chat/followup",
      { method: "POST", body: { accountId } },
      "Failed to run followup",
    ),

  sendChatMessage: (accountId, threadKey, text) =>
    requestJson(
      "/api/chat/send",
      { method: "POST", body: { accountId, threadKey, text } },
      "Failed to send message",
    ),

  generateChatReply: (threadKey, engine) =>
    requestJson(
      "/api/chat/reply/generate",
      { method: "POST", body: { threadKey, engine } },
      "Failed to generate reply",
    ),

  planChatAgent: (instruction, engine) =>
    requestJson(
      "/api/chat/agent/plan",
      { method: "POST", body: { instruction, engine } },
      "Failed to plan chat agent",
    ),
};
