const {
  CHANNEL_ACCOUNT_ENDPOINTS,
  apiRequest,
  ensureQueueIdle,
  parseJsonFlag,
  parseJsonInput,
  requireFlag,
} = require("./core");

async function handleStatus() {
  const [health, automation, fb, threads, ig, x, stores] = await Promise.all([
    apiRequest("GET", "/api/health"),
    apiRequest("GET", "/api/automation-status"),
    apiRequest("GET", "/api/accounts").catch(() => []),
    apiRequest("GET", "/api/threads/accounts").catch(() => []),
    apiRequest("GET", "/api/instagram/accounts").catch(() => []),
    apiRequest("GET", "/api/x/accounts").catch(() => []),
    apiRequest("GET", "/api/groups").catch(() => []),
  ]);
  const summarize = (rows) => {
    const list = Array.isArray(rows) ? rows : [];
    return { total: list.length, linked: list.filter((item) => item.linked).length };
  };
  return {
    server: health,
    queue: automation,
    stores: Array.isArray(stores) ? stores.length : 0,
    accounts: {
      facebook: summarize(fb),
      threads: summarize(threads),
      instagram: summarize(ig),
      x: summarize(x),
    },
  };
}

async function handleAccounts(sub, rest, flags) {
  if (sub === "toggle") {
    const [channel, accountId] = rest;
    if (!channel || !accountId) {
      throw new Error(
        "Format: accounts toggle <facebook|threads|instagram|x> <accountId> --active=true|false",
      );
    }
    const base = CHANNEL_ACCOUNT_ENDPOINTS[channel];
    if (!base) throw new Error(`Channel tidak dikenal: ${channel}`);
    const rawActive = requireFlag(flags, "active", "true atau false").toLowerCase();
    if (!["true", "false", "1", "0"].includes(rawActive)) {
      throw new Error("Flag --active wajib true atau false.");
    }
    const isActive = rawActive === "true" || rawActive === "1";
    return apiRequest("POST", `${base}/${encodeURIComponent(accountId)}/toggle`, { isActive });
  }
  if (sub) {
    const endpoint = CHANNEL_ACCOUNT_ENDPOINTS[sub];
    if (!endpoint) throw new Error(`Channel tidak dikenal: ${sub}`);
    return apiRequest("GET", endpoint);
  }
  const [facebook, threads, instagram, x] = await Promise.all([
    apiRequest("GET", CHANNEL_ACCOUNT_ENDPOINTS.facebook).catch(() => []),
    apiRequest("GET", CHANNEL_ACCOUNT_ENDPOINTS.threads).catch(() => []),
    apiRequest("GET", CHANNEL_ACCOUNT_ENDPOINTS.instagram).catch(() => []),
    apiRequest("GET", CHANNEL_ACCOUNT_ENDPOINTS.x).catch(() => []),
  ]);
  return { facebook, threads, instagram, x };
}

async function handleReports(sub, rest) {
  if (!sub || sub === "list") return apiRequest("GET", "/api/reports/daily");
  if (sub === "get") {
    const date = rest[0];
    if (!date) throw new Error("Isi tanggal: reports get YYYY-MM-DD");
    return apiRequest("GET", `/api/reports/daily/${encodeURIComponent(date)}`);
  }
  if (sub === "activity") return apiRequest("GET", "/api/analytics/activity");
  if (sub === "listings") return apiRequest("GET", "/api/analytics/listing-stats");
  if (sub === "generate") return apiRequest("POST", "/api/reports/generate");
  throw new Error(`Sub-command reports tidak dikenal: ${sub}`);
}

async function handleBudget(flags) {
  const qs = flags.account ? `?accountId=${encodeURIComponent(String(flags.account))}` : "";
  return apiRequest("GET", `/api/health/action-budget${qs}`);
}

async function handleLogs(flags) {
  const params = new URLSearchParams();
  if (flags.limit) params.set("limit", String(flags.limit));
  if (flags.level) params.set("level", String(flags.level));
  if (flags.source) params.set("source", String(flags.source));
  const qs = params.toString();
  return apiRequest("GET", `/api/logs${qs ? `?${qs}` : ""}`);
}

async function handleProducts(sub, rest, flags) {
  if (!sub || sub === "list") {
    const listings = await apiRequest("GET", "/api/listings");
    if (!flags.store) return listings;
    const groups = await apiRequest("GET", "/api/groups");
    const group = (groups || []).find((g) => String(g.id) === String(flags.store));
    if (!group) throw new Error(`Toko #${flags.store} tidak ditemukan.`);
    const ids = new Set(group.listings || []);
    return (listings || []).filter((item) => ids.has(item.id));
  }
  if (sub === "get") {
    const id = rest[0];
    if (!id) throw new Error("Isi ID produk: products get <id>");
    const listings = await apiRequest("GET", "/api/listings");
    const found = (listings || []).find((item) => String(item.id) === String(id));
    if (!found) throw new Error(`Produk #${id} tidak ditemukan.`);
    return found;
  }
  if (sub === "create") {
    const raw = parseJsonInput(flags);
    const payload = raw || {
      title: requireFlag(flags, "title"),
      price: Number(flags.price || 0),
      description: String(flags.desc || flags.description || ""),
      category: String(flags.category || ""),
      condition: String(flags.condition || "Bekas - Baik"),
      photos: flags.photos ? parseJsonFlag(flags.photos, "photos") : [],
      isActive: true,
      postMarketplace: flags.marketplace !== "false",
      autoFeed: flags.share === "true",
    };
    const created = await apiRequest("POST", "/api/listings", payload);
    if (flags.store && created && created.id) {
      await apiRequest("POST", `/api/groups/${encodeURIComponent(String(flags.store))}/listings`, {
        listingId: created.id,
      });
    }
    return created;
  }
  if (sub === "update") {
    const id = rest[0];
    if (!id) throw new Error("Isi ID produk: products update <id> --json='...'");
    const body = parseJsonInput(flags);
    if (!body) throw new Error("Wajib isi --json atau --json-file");
    return apiRequest("PUT", `/api/listings/${encodeURIComponent(id)}`, body);
  }
  if (sub === "delete") {
    const id = rest[0];
    if (!id) throw new Error("Isi ID produk: products delete <id>");
    return apiRequest("POST", "/api/listings/trash", { ids: [Number(id)] });
  }
  throw new Error(`Sub-command products tidak dikenal: ${sub}`);
}

async function handlePosts(sub, rest, flags) {
  if (!sub || sub === "list") {
    const space = flags.space === "affiliate" ? "affiliate" : "growth";
    const items = await apiRequest("GET", `/api/content-bank?space=${space}`);
    if (!flags.status) return items;
    const want = String(flags.status).toLowerCase();
    return (items || []).filter((item) => String(item.status || "draft").toLowerCase() === want);
  }
  if (sub === "create") {
    const raw = parseJsonInput(flags);
    const payload = raw || {
      space: flags.space === "affiliate" ? "affiliate" : "growth",
      title: String(flags.title || ""),
      text: requireFlag(flags, "text"),
      imagePath: flags.image ? String(flags.image) : null,
      pillar: flags.pillar ? String(flags.pillar) : "",
      affiliateItemId: flags["affiliate-id"] ? Number(flags["affiliate-id"]) : null,
      targets: parseJsonFlag(flags.targets, "targets") || [],
    };
    return apiRequest("POST", "/api/content-bank", payload);
  }
  if (sub === "update") {
    const id = rest[0];
    if (!id) throw new Error("Isi ID post: posts update <id> --json='...'");
    const body = parseJsonInput(flags);
    if (!body) throw new Error("Wajib isi --json atau --json-file");
    return apiRequest("PUT", `/api/content-bank/${encodeURIComponent(id)}`, body);
  }
  if (sub === "publish") {
    const targetId = rest[0];
    if (!targetId) throw new Error("Isi targetId: posts publish <targetId>");
    await ensureQueueIdle();
    return apiRequest("POST", `/api/content-bank/targets/${encodeURIComponent(targetId)}/publish`);
  }
  if (sub === "cancel") {
    const targetId = rest[0];
    if (!targetId) throw new Error("Isi targetId: posts cancel <targetId>");
    return apiRequest("POST", `/api/content-bank/targets/${encodeURIComponent(targetId)}/cancel`);
  }
  if (sub === "delete") {
    const id = rest[0];
    if (!id) throw new Error("Isi ID post: posts delete <id>");
    return apiRequest("DELETE", `/api/content-bank/${encodeURIComponent(id)}`);
  }
  throw new Error(`Sub-command posts tidak dikenal: ${sub}`);
}

async function handlePresets(sub, rest, flags) {
  if (!sub || sub === "list") return apiRequest("GET", "/api/account-presets");
  if (sub === "create") {
    const raw = parseJsonInput(flags);
    const payload = raw || {
      name: requireFlag(flags, "name"),
      targets: parseJsonFlag(requireFlag(flags, "targets"), "targets"),
    };
    return apiRequest("POST", "/api/account-presets", payload);
  }
  if (sub === "delete") {
    const id = rest[0];
    if (!id) throw new Error("Isi ID preset: presets delete <id>");
    return apiRequest("DELETE", `/api/account-presets/${encodeURIComponent(id)}`);
  }
  throw new Error(`Sub-command presets tidak dikenal: ${sub}`);
}

module.exports = {
  handleAccounts,
  handleBudget,
  handleLogs,
  handlePosts,
  handlePresets,
  handleProducts,
  handleReports,
  handleStatus,
};
