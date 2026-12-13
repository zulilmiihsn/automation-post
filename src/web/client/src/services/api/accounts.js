import { requestJson } from "./http";

export const accountsApi = {
  getAccounts: () =>
    requestJson("/api/accounts", { parseError: false }, "Failed to fetch accounts"),

  deleteAccount: (id) =>
    requestJson(`/api/accounts/${id}`, { method: "DELETE" }, "Failed to delete account"),

  getThreadsAccounts: () =>
    requestJson("/api/threads/accounts", { parseError: false }, "Failed to fetch Threads accounts"),

  createThreadsAccount: (data) =>
    requestJson(
      "/api/threads/accounts",
      { method: "POST", body: data },
      "Failed to create Threads account",
    ),

  deleteThreadsAccount: (id) =>
    requestJson(
      `/api/threads/accounts/${id}`,
      { method: "DELETE" },
      "Failed to delete Threads account",
    ),

  loginThreadsAccount: (id) =>
    requestJson(
      `/api/threads/accounts/${id}/login`,
      { method: "POST" },
      "Failed to start Threads login",
    ),
};
