const { apiRequest, requireFlag } = require("./core");

async function handleYouTube(sub, rest, flags) {
  if (!sub || sub === "status") {
    return apiRequest("GET", "/api/youtube/status");
  }
  if (sub === "accounts") {
    return apiRequest("GET", "/api/youtube/accounts");
  }
  if (sub === "add-account") {
    const name = rest.join(" ").trim() || String(flags.name || "").trim();
    if (!name) throw new Error("Isi nama channel: youtube add-account <nama>");
    return apiRequest("POST", "/api/youtube/accounts", { name });
  }
  if (sub === "auth-url") {
    const id = rest[0] || requireFlag(flags, "account");
    return apiRequest("POST", `/api/youtube/accounts/${encodeURIComponent(id)}/oauth/start`);
  }
  if (sub === "uploads") {
    const qs = new URLSearchParams();
    if (flags.account) qs.set("accountId", String(flags.account));
    if (flags.limit) qs.set("limit", String(flags.limit));
    const query = qs.toString();
    return apiRequest("GET", `/api/youtube/uploads${query ? `?${query}` : ""}`);
  }
  if (sub === "upload") {
    const accountId = requireFlag(flags, "account");
    const videoPath = requireFlag(flags, "video");
    const title = requireFlag(flags, "title");
    return apiRequest("POST", "/api/youtube/upload", {
      accountId,
      videoPath,
      title,
      description: String(flags.description || ""),
      format: String(flags.format || "shorts"),
      privacyStatus: String(flags.privacy || "private"),
      publishAt: flags["publish-at"] ? String(flags["publish-at"]) : null,
      tags: flags.tags
        ? String(flags.tags)
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean)
        : [],
      thumbnailPath: flags.thumbnail ? String(flags.thumbnail) : null,
      madeForKids: Boolean(flags["made-for-kids"]),
    });
  }
  throw new Error(`Sub-command youtube tidak dikenal: ${sub}`);
}

module.exports = { handleYouTube };
