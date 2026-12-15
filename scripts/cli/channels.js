const { apiRequest, ensureQueueIdle, requireFlag } = require("./core");

async function handleFb(sub, rest, flags) {
  if (sub === "stop") {
    return apiRequest("POST", "/api/stop-automation", { mode: "all" });
  }
  if (sub === "run") {
    await ensureQueueIdle();
    const mode = rest[0];
    if (!["marketplace", "viral", "sundul", "comment", "chat"].includes(mode)) {
      throw new Error("Mode fb run wajib: marketplace | viral | sundul | comment | chat");
    }
    if (mode === "sundul") {
      return apiRequest("POST", "/api/run-sundul", {
        autoMode: true,
        accountId: flags.account ? String(flags.account) : undefined,
      });
    }
    return apiRequest("POST", "/api/run-automation", {
      mode,
      accountId: flags.account ? String(flags.account) : undefined,
      targetUrl: flags.url ? String(flags.url) : undefined,
    });
  }
  if (sub === "chat-read") {
    const key = rest[0] || flags.thread;
    if (!key) throw new Error("Isi thread key: fb chat-read <threadKey>");
    const encoded = Buffer.from(String(key), "utf8").toString("base64url");
    return apiRequest("POST", `/api/chat/threads/${encoded}/read`);
  }
  if (sub === "chat-draft") {
    const threadKey = requireFlag(flags, "thread", "thread key dari inbox facebook");
    const payload = { threadKey };
    if (flags.engine) payload.engine = String(flags.engine);
    if (flags.text) payload.buyerMessage = String(flags.text);
    if (flags.account) payload.accountId = String(flags.account);
    return apiRequest("POST", "/api/chat/reply/generate", payload);
  }
  throw new Error(`Sub-command fb tidak dikenal: ${sub}`);
}

async function handleThreads(sub, rest, flags) {
  if (sub === "preview") {
    const id = rest[0] || flags.listing;
    if (!id) throw new Error("Isi listingId: threads preview <listingId>");
    return apiRequest("GET", `/api/threads/preview?listingId=${encodeURIComponent(String(id))}`);
  }
  if (sub === "posts") {
    const qs = flags.account ? `?accountId=${encodeURIComponent(String(flags.account))}` : "";
    return apiRequest("GET", `/api/threads/posts${qs}`);
  }
  if (sub === "post") {
    await ensureQueueIdle();
    const accountId = requireFlag(flags, "account");
    const listingId = Number(requireFlag(flags, "listing"));
    return apiRequest("POST", "/api/threads/run", {
      accountId,
      listingIds: [listingId],
      limit: 1,
      topic: String(flags.topic || ""),
      force: Boolean(flags.force),
    });
  }
  if (sub === "schedule") {
    const action = rest[0] || "list";
    if (action === "list") {
      const accountId = requireFlag(flags, "account");
      return apiRequest("GET", `/api/threads/schedules?accountId=${encodeURIComponent(accountId)}`);
    }
    if (action === "create") {
      const accountId = requireFlag(flags, "account");
      const listingId = Number(requireFlag(flags, "listing"));
      const scheduledLocal = requireFlag(
        flags,
        "at",
        "format WITA YYYY-MM-DDTHH:mm, mis. 2026-12-16T09:00",
      );
      const previewHash = requireFlag(
        flags,
        "preview-hash",
        "ambil dulu via threads preview <listingId>",
      );
      return apiRequest("POST", "/api/threads/schedules", {
        accountId,
        listingId,
        scheduledLocal,
        previewHash,
        topic: String(flags.topic || ""),
      });
    }
    if (action === "cancel") {
      const id = rest[1] || flags.id;
      if (!id) throw new Error("Isi scheduleId: threads schedule cancel <id>");
      return apiRequest("POST", `/api/threads/schedules/${encodeURIComponent(String(id))}/cancel`);
    }
    throw new Error(`Sub-command threads schedule tidak dikenal: ${action}`);
  }
  if (sub === "replies") {
    const postId = rest[0] || flags.post;
    if (!postId) throw new Error("Isi postId: threads replies <postId>");
    return apiRequest("GET", `/api/threads/posts/${encodeURIComponent(String(postId))}/replies`);
  }
  if (sub === "sync-replies") {
    await ensureQueueIdle();
    const postId = rest[0] || flags.post;
    if (!postId) throw new Error("Isi postId: threads sync-replies <postId>");
    return apiRequest(
      "POST",
      `/api/threads/posts/${encodeURIComponent(String(postId))}/replies/sync`,
    );
  }
  if (sub === "mark-reply") {
    const replyId = rest[0] || flags.id;
    if (!replyId) throw new Error("Isi replyId: threads mark-reply <replyId> [--handled=true]");
    const handled = flags.handled === undefined ? true : String(flags.handled) !== "false";
    return apiRequest(
      "POST",
      `/api/threads/replies/${encodeURIComponent(String(replyId))}/handled`,
      {
        handled,
      },
    );
  }
  if (sub === "interactions") {
    const params = new URLSearchParams();
    if (flags.account) params.set("accountId", String(flags.account));
    if (flags.status) params.set("status", String(flags.status));
    if (flags.limit) params.set("limit", String(flags.limit));
    const qs = params.toString();
    return apiRequest("GET", `/api/threads/interactions${qs ? `?${qs}` : ""}`);
  }
  if (sub === "search") {
    await ensureQueueIdle();
    const accountId = requireFlag(flags, "account");
    const query = requireFlag(flags, "query");
    return apiRequest("POST", "/api/threads/searches", {
      accountId,
      source: "search",
      targetType: "home",
      query,
    });
  }
  if (sub === "searches") {
    const accountId = requireFlag(flags, "account");
    const source = String(flags.source || "search");
    return apiRequest(
      "GET",
      `/api/threads/searches/latest?accountId=${encodeURIComponent(accountId)}&source=${encodeURIComponent(source)}`,
    );
  }
  if (sub === "search-get") {
    const id = rest[0] || flags.id;
    if (!id) throw new Error("Isi searchId: threads search-get <searchId>");
    return apiRequest("GET", `/api/threads/searches/${encodeURIComponent(String(id))}`);
  }
  throw new Error(`Sub-command threads tidak dikenal: ${sub}`);
}

async function handleIg(sub, rest, flags) {
  if (sub === "preview") {
    const id = rest[0] || flags.listing;
    if (!id) throw new Error("Isi listingId: ig preview <listingId>");
    return apiRequest("GET", `/api/instagram/preview?listingId=${encodeURIComponent(String(id))}`);
  }
  if (sub === "posts") {
    const qs = flags.account ? `?accountId=${encodeURIComponent(String(flags.account))}` : "";
    return apiRequest("GET", `/api/instagram/posts${qs}`);
  }
  if (sub === "post") {
    await ensureQueueIdle();
    const accountId = requireFlag(flags, "account");
    const listingId = Number(requireFlag(flags, "listing"));
    return apiRequest("POST", "/api/instagram/run", {
      accountId,
      listingIds: [listingId],
      limit: 1,
      force: Boolean(flags.force),
    });
  }
  if (sub === "schedule") {
    const action = rest[0] || "list";
    if (action === "list") {
      const accountId = requireFlag(flags, "account");
      return apiRequest(
        "GET",
        `/api/instagram/schedules?accountId=${encodeURIComponent(accountId)}`,
      );
    }
    if (action === "create") {
      const accountId = requireFlag(flags, "account");
      const listingId = Number(requireFlag(flags, "listing"));
      const scheduledAt = requireFlag(
        flags,
        "at",
        "format WITA YYYY-MM-DDTHH:mm, mis. 2026-12-16T09:00",
      );
      const previewHash = requireFlag(
        flags,
        "preview-hash",
        "ambil fingerprint via ig preview <listingId>",
      );
      return apiRequest("POST", "/api/instagram/schedules", {
        accountId,
        listingId,
        scheduledAt,
        previewHash,
      });
    }
    if (action === "cancel") {
      const id = rest[1] || flags.id;
      if (!id) throw new Error("Isi scheduleId: ig schedule cancel <id>");
      return apiRequest(
        "POST",
        `/api/instagram/schedules/${encodeURIComponent(String(id))}/cancel`,
      );
    }
    throw new Error(`Sub-command ig schedule tidak dikenal: ${action}`);
  }
  if (sub === "analytics") {
    const qs = flags.account ? `?accountId=${encodeURIComponent(String(flags.account))}` : "";
    return apiRequest("GET", `/api/instagram/analytics${qs}`);
  }
  if (sub === "metrics") {
    await ensureQueueIdle();
    const accountId = requireFlag(flags, "account");
    const postId = Number(rest[0] || requireFlag(flags, "post"));
    return apiRequest("POST", "/api/instagram/metrics/capture", { accountId, postId });
  }
  throw new Error(`Sub-command ig tidak dikenal: ${sub}`);
}

async function handleX(sub, rest, flags) {
  if (sub === "preview") {
    const id = rest[0] || flags.listing;
    if (!id) throw new Error("Isi listingId: x preview <listingId>");
    return apiRequest("GET", `/api/x/preview?listingId=${encodeURIComponent(String(id))}`);
  }
  if (sub === "posts") {
    const qs = flags.account ? `?accountId=${encodeURIComponent(String(flags.account))}` : "";
    return apiRequest("GET", `/api/x/posts${qs}`);
  }
  if (sub === "post") {
    await ensureQueueIdle();
    const accountId = requireFlag(flags, "account");
    const listingId = Number(requireFlag(flags, "listing"));
    return apiRequest("POST", "/api/x/run", {
      accountId,
      listingIds: [listingId],
      limit: 1,
      force: Boolean(flags.force),
    });
  }
  if (sub === "schedule") {
    const action = rest[0] || "list";
    if (action === "list") {
      const accountId = requireFlag(flags, "account");
      return apiRequest("GET", `/api/x/schedules?accountId=${encodeURIComponent(accountId)}`);
    }
    if (action === "create") {
      const accountId = requireFlag(flags, "account");
      const listingId = Number(requireFlag(flags, "listing"));
      const scheduledAt = requireFlag(
        flags,
        "at",
        "format WITA YYYY-MM-DDTHH:mm, mis. 2026-12-16T09:00",
      );
      const previewHash = requireFlag(
        flags,
        "preview-hash",
        "ambil fingerprint via x preview <listingId>",
      );
      return apiRequest("POST", "/api/x/schedules", {
        accountId,
        listingId,
        scheduledAt,
        previewHash,
      });
    }
    if (action === "cancel") {
      const id = rest[1] || flags.id;
      if (!id) throw new Error("Isi scheduleId: x schedule cancel <id>");
      return apiRequest("POST", `/api/x/schedules/${encodeURIComponent(String(id))}/cancel`);
    }
    throw new Error(`Sub-command x schedule tidak dikenal: ${action}`);
  }
  if (sub === "search") {
    await ensureQueueIdle();
    const accountId = requireFlag(flags, "account");
    const query = requireFlag(flags, "query");
    const limit = flags.limit ? Number(flags.limit) : 15;
    return apiRequest("POST", "/api/x/search", { accountId, query, limit });
  }
  if (sub === "searches") {
    const qs = flags.account ? `?accountId=${encodeURIComponent(String(flags.account))}` : "";
    return apiRequest("GET", `/api/x/searches${qs}`);
  }
  if (sub === "results") {
    const searchId = rest[0];
    if (!searchId) throw new Error("Isi searchId: x results <searchId>");
    return apiRequest("GET", `/api/x/searches/${encodeURIComponent(searchId)}/results`);
  }
  if (sub === "reply-draft") {
    const buyerMessage = requireFlag(flags, "text", "teks tweet buyer yang mau dibalas");
    return apiRequest("POST", "/api/x/replies/draft", {
      buyerMessage,
      author: String(flags.author || ""),
      query: String(flags.query || ""),
    });
  }
  if (sub === "reply") {
    await ensureQueueIdle();
    const accountId = requireFlag(flags, "account");
    const postUrl = requireFlag(flags, "url");
    const text = requireFlag(flags, "text");
    return apiRequest("POST", "/api/x/replies", { accountId, postUrl, text });
  }
  if (sub === "replies") {
    const qs = flags.account ? `?accountId=${encodeURIComponent(String(flags.account))}` : "";
    return apiRequest("GET", `/api/x/replies${qs}`);
  }
  throw new Error(`Sub-command x tidak dikenal: ${sub}`);
}

module.exports = {
  handleFb,
  handleIg,
  handleThreads,
  handleX,
};
