const {
  CHANNEL_ACCOUNT_ENDPOINTS,
  apiRequest,
  ensureQueueIdle,
  getWitaDateKey,
  parseJsonInput,
  parseSqlTimestampMs,
  requireFlag,
  resolveChannelAccount,
  sleep,
} = require("./core");

const AFFILIATE_PLAYBOOK_LABELS = Object.freeze({
  post: "Post",
  comment: "Komentar",
  quote: "Quote",
  dm: "DM",
});

const AFFILIATE_STOP_WORDS = new Set(
  "dan yang untuk dengan dari ke di ini itu adalah ada atau tidak akan bisa lebih sangat juga pada oleh sebagai dapat murah promo diskon gratis sale jual beli produk termurah the and for with".split(
    " ",
  ),
);

const AFFILIATE_INTENT_WORDS = [
  "harga",
  "berapa",
  "ready",
  "masih",
  "spill",
  "link",
  "beli",
  "order",
  "cara",
  "rekomendasi",
  "mau",
  "cari",
  "gas",
  "cod",
  "checkout",
  "stok",
  "ada",
  "tanya",
];

const MAX_RESEARCH_REDIRECTS = 5;

function clampAffiliateScore(value, fallback = 50) {
  const num = Number(value);
  return Number.isFinite(num) ? Math.min(100, Math.max(0, Math.round(num))) : fallback;
}

function decodeHtmlEntities(text) {
  return String(text || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

function metaContent(html, keys) {
  for (const key of keys) {
    const pattern = new RegExp(
      `<meta[^>]+(?:property|name)=["']${key}["'][^>]*content=["']([^"']*)["']|<meta[^>]+content=["']([^"']*)["'][^>]*?(?:property|name)=["']${key}["']`,
      "i",
    );
    const match = html.match(pattern);
    const value = match?.[1] || match?.[2];
    if (value) return decodeHtmlEntities(value).trim();
  }
  return "";
}

function extractJsonLdProduct(html) {
  const blocks = [
    ...html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi),
  ];
  for (const block of blocks) {
    let parsed;
    try {
      parsed = JSON.parse(block[1].trim());
    } catch {
      continue;
    }
    const queue = [...(Array.isArray(parsed) ? parsed : [parsed])];
    while (queue.length) {
      const node = queue.shift();
      if (!node || typeof node !== "object") continue;
      if (Array.isArray(node["@graph"])) queue.push(...node["@graph"]);
      const types = Array.isArray(node["@type"]) ? node["@type"] : [node["@type"]];
      if (types.includes("Product")) return node;
    }
  }
  return null;
}

function detectAffiliateProgram(urlStr) {
  let host = "";
  try {
    host = new URL(urlStr).hostname.toLowerCase();
  } catch {
    return "other";
  }
  if (host.includes("shopee")) return "shopee";
  if (host.includes("tiktok")) return "tiktok";
  if (host.includes("tokopedia")) return "tokopedia";
  if (host.includes("lazada")) return "lazada";
  return "other";
}

function deriveAffiliateKeywords(text, max = 6) {
  const seen = new Set();
  const out = [];
  for (const word of String(text || "")
    .toLowerCase()
    .match(/[a-z0-9]+/g) || []) {
    if (word.length < 3 || AFFILIATE_STOP_WORDS.has(word) || seen.has(word)) continue;
    seen.add(word);
    out.push(word);
    if (out.length >= max) break;
  }
  return out.join(", ");
}

function cleanAffiliateProductName(raw) {
  const clean = decodeHtmlEntities(raw || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "";
  const parts = clean
    .split(/\s+[|\-–—]\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const head = parts.length && parts[0].length >= 8 ? parts[0] : clean;
  return head.slice(0, 120);
}

function deriveAffiliateTalkingPoints(description) {
  const clean = decodeHtmlEntities(description || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "";
  return clean
    .split(/(?<=[.!?])\s+/)
    .slice(0, 2)
    .join(" ")
    .slice(0, 300);
}

function isBlockedExternalHost(hostname) {
  const host = String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) return true;
  if (/^169\.254\./.test(host) || /^0\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (/^(?:fe80|fc|fd)[0-9a-f]*:/i.test(host)) return true;
  return false;
}

function isSafeExternalHttpsUrl(rawUrl) {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    if (isBlockedExternalHost(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

function extractXSearchResults(response) {
  if (Array.isArray(response)) return response;
  if (response && Array.isArray(response.results)) return response.results;
  return [];
}

async function fetchExternalHtmlSafely(startUrl, fetchImpl = fetch) {
  let currentUrl = startUrl;
  const headers = {
    "user-agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    accept: "text/html,application/xhtml+xml",
  };
  for (let hop = 0; hop <= MAX_RESEARCH_REDIRECTS; hop += 1) {
    if (!isSafeExternalHttpsUrl(currentUrl)) {
      throw new Error(
        `URL tujuan ditolak (wajib HTTPS publik, bukan host internal): ${currentUrl}`,
      );
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    let response;
    try {
      response = await fetchImpl(currentUrl, {
        redirect: "manual",
        signal: controller.signal,
        headers,
      });
    } finally {
      clearTimeout(timer);
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers?.get?.("location");
      if (!location) throw new Error(`Redirect tanpa header Location (HTTP ${response.status}).`);
      if (hop === MAX_RESEARCH_REDIRECTS) {
        throw new Error("Terlalu banyak redirect pada link affiliate.");
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }
    if (!response.ok) {
      throw new Error(`Gagal mengambil halaman produk (HTTP ${response.status}).`);
    }
    const html = (await response.text()).slice(0, 600000);
    return { html, finalUrl: response.url || currentUrl };
  }
  throw new Error("Terlalu banyak redirect pada link affiliate.");
}

async function researchAffiliateUrl(rawUrl, flags = {}, fetchImpl = fetch) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch {
    throw new Error("URL affiliate tidak valid.");
  }
  if (!isSafeExternalHttpsUrl(parsed.toString())) {
    throw new Error("URL affiliate wajib HTTPS publik (bukan localhost/IP privat).");
  }
  const originalUrl = parsed.toString();
  const { html, finalUrl } = await fetchExternalHtmlSafely(originalUrl, fetchImpl);
  const ld = extractJsonLdProduct(html);
  const title =
    metaContent(html, ["og:title", "twitter:title"]) ||
    String(ld?.name || "") ||
    html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ||
    "";
  const description =
    metaContent(html, ["og:description", "twitter:description", "description"]) ||
    String(ld?.description || "");
  const imageRaw = ld?.image;
  const image =
    metaContent(html, ["og:image", "twitter:image"]) ||
    (Array.isArray(imageRaw) ? imageRaw[0] : imageRaw) ||
    "";
  const detectedProgram =
    detectAffiliateProgram(originalUrl) !== "other"
      ? detectAffiliateProgram(originalUrl)
      : detectAffiliateProgram(finalUrl);
  const name = cleanAffiliateProductName(title) || new URL(finalUrl).hostname.replace(/^www\./, "");
  return {
    name,
    url: originalUrl,
    resolvedUrl: finalUrl,
    program: typeof flags.program === "string" && flags.program ? flags.program : detectedProgram,
    commission: typeof flags.commission === "string" ? flags.commission : "",
    keywords: deriveAffiliateKeywords(`${name} ${description}`),
    talkingPoints: deriveAffiliateTalkingPoints(description),
    disclosure: typeof flags.disclosure === "string" && flags.disclosure ? flags.disclosure : "#ad",
    score: flags.score !== undefined && flags.score !== true ? Number(flags.score) : 50,
    imageUrl: typeof image === "string" ? image : "",
    sourceTitle: decodeHtmlEntities(title).trim(),
  };
}

function scoreAffiliateForToday(item, queuedTodayIds) {
  const reasons = [];
  const breakdown = { priority: clampAffiliateScore(item?.score, 50) };
  let total = breakdown.priority;
  const commission = String(item?.commission || "").trim();
  const pct = commission.match(/(\d+(?:[.,]\d+)?)\s*%/);
  let commissionBonus = 0;
  if (pct) commissionBonus = Math.min(20, Math.round(Number(pct[1].replace(",", "."))));
  else if (/rp/i.test(commission)) commissionBonus = 5;
  breakdown.commission = commissionBonus;
  total += commissionBonus;
  if (commissionBonus) reasons.push(`komisi ${commission} (+${commissionBonus})`);
  const hasImage = Boolean(
    item?.image_path || item?.imagePath || item?.image_url || item?.imageUrl,
  );
  breakdown.image = hasImage ? 10 : 0;
  total += breakdown.image;
  if (hasImage) reasons.push("ada foto produk (+10)");
  breakdown.talkingPoints = item?.talking_points || item?.talkingPoints ? 10 : 0;
  total += breakdown.talkingPoints;
  if (breakdown.talkingPoints) reasons.push("poin jual lengkap (+10)");
  breakdown.keywords = item?.keywords ? 5 : 0;
  total += breakdown.keywords;
  if (breakdown.keywords) reasons.push("ada kata kunci (+5)");
  const createdMs = parseSqlTimestampMs(item?.created_at);
  breakdown.freshness = 0;
  if (Number.isFinite(createdMs)) {
    const ageDays = (Date.now() - createdMs) / 86400000;
    if (ageDays <= 7) {
      breakdown.freshness = 5;
      reasons.push("baru ditambahkan (+5)");
    } else if (ageDays > 30) {
      breakdown.freshness = -10;
      reasons.push("sudah lama tersimpan (-10)");
    }
  }
  total += breakdown.freshness;
  breakdown.queuedToday = queuedTodayIds.has(String(item?.id)) ? -25 : 0;
  total += breakdown.queuedToday;
  if (breakdown.queuedToday) reasons.push("sudah diantrekan hari ini (-25)");
  return { total: Math.min(100, Math.max(0, Math.round(total))), reasons, breakdown };
}

function scoreAffiliateCandidate(text, queries) {
  const lower = String(text || "").toLowerCase();
  const matchedKeywords = [];
  const matchedIntent = [];
  const terms = new Set();
  for (const query of queries) {
    for (const word of String(query)
      .toLowerCase()
      .match(/[a-z0-9]+/g) || []) {
      if (word.length >= 3) terms.add(word);
    }
  }
  let score = 0;
  for (const term of terms) {
    if (lower.includes(term)) {
      score += 3;
      matchedKeywords.push(term);
    }
  }
  for (const word of AFFILIATE_INTENT_WORDS) {
    if (new RegExp(`\\b${word}\\b`).test(lower)) {
      score += 2;
      matchedIntent.push(word);
    }
  }
  if (lower.length > 40) score += 1;
  const reasons = [];
  if (matchedKeywords.length) reasons.push(`kata kunci: ${matchedKeywords.slice(0, 5).join(", ")}`);
  if (matchedIntent.length) reasons.push(`niat beli: ${matchedIntent.slice(0, 5).join(", ")}`);
  return { score, reasons };
}

async function handleAffiliateResearch(rest, flags) {
  const rawUrl = rest[0] || flags.url;
  if (!rawUrl) throw new Error("Isi URL affiliate: affiliate research <url>");
  const proposal = await researchAffiliateUrl(rawUrl, flags);
  const items = await apiRequest("GET", "/api/affiliate/items").catch(() => []);
  const existing = (Array.isArray(items) ? items : []).find(
    (item) =>
      String(item.url || "") === proposal.url ||
      (proposal.resolvedUrl && String(item.url || "") === proposal.resolvedUrl),
  );
  if (existing && !flags.force) return { exists: true, item: existing, proposal };
  if (flags.create) {
    const created = await apiRequest("POST", "/api/affiliate/items", {
      name: proposal.name,
      url: proposal.url,
      program: proposal.program,
      commission: proposal.commission,
      keywords: proposal.keywords,
      talkingPoints: proposal.talkingPoints,
      disclosure: proposal.disclosure,
      score: proposal.score,
    });
    return { created, proposal };
  }
  return { proposal, note: "Mode cek saja. Tambah --create untuk menyimpan ke Daftar Link." };
}

async function handleAffiliateToday(flags) {
  const channel = String(flags.channel || "threads").toLowerCase();
  if (!Object.hasOwn(CHANNEL_ACCOUNT_ENDPOINTS, channel))
    throw new Error("Channel today wajib: threads | x | instagram | facebook.");
  const playbook = String(flags.playbook || "post").toLowerCase();
  if (!Object.hasOwn(AFFILIATE_PLAYBOOK_LABELS, playbook))
    throw new Error("Playbook wajib: post | comment | quote | dm.");
  const limit = Math.min(10, Math.max(1, Number(flags.limit) || 3));
  const items = await apiRequest("GET", "/api/affiliate/items");
  const queue = await apiRequest("GET", "/api/content-bank?space=affiliate").catch(() => []);
  const todayWita = getWitaDateKey(new Date());
  const queuedTodayIds = new Set();
  for (const row of Array.isArray(queue) ? queue : []) {
    const affId = row.affiliateItemId ?? row.affiliate_item_id;
    const createdMs = parseSqlTimestampMs(row.created_at || row.createdAt);
    const createdToday = Number.isFinite(createdMs) && getWitaDateKey(createdMs) === todayWita;
    if (affId !== undefined && affId !== null && createdToday) queuedTodayIds.add(String(affId));
  }
  const ranked = (Array.isArray(items) ? items : [])
    .map((item) => ({ item, ...scoreAffiliateForToday(item, queuedTodayIds) }))
    .sort((a, b) => b.total - a.total);
  const picked = [];
  const usedPrograms = new Set();
  for (const entry of ranked) {
    if (picked.length >= limit) break;
    const program = String(entry.item.program || "other").toLowerCase();
    if (usedPrograms.has(program)) continue;
    usedPrograms.add(program);
    picked.push(entry);
  }
  for (const entry of ranked) {
    if (picked.length >= limit) break;
    if (!picked.includes(entry)) picked.push(entry);
  }
  const explicitAccount = typeof flags.account === "string" ? flags.account.trim() : "";
  const needsAccount = Boolean(
    explicitAccount || (flags.queue && playbook === "post" && channel !== "facebook"),
  );
  const account = needsAccount ? await resolveChannelAccount(channel, explicitAccount) : null;
  const picks = [];
  for (const [index, entry] of picked.entries()) {
    const pick = {
      rank: index + 1,
      itemId: entry.item.id,
      name: entry.item.name,
      program: entry.item.program || "",
      commission: entry.item.commission || "",
      score: entry.total,
      reasons: entry.reasons,
      breakdown: entry.breakdown,
      accountId: account?.id || null,
    };
    try {
      const draftRes = await apiRequest("POST", "/api/affiliate/draft", {
        affiliateItemId: Number(entry.item.id),
        playbook,
        channel,
        contextText: "",
      });
      pick.draft = {
        text: draftRes?.draft || "",
        charCount: draftRes?.charCount ?? String(draftRes?.draft || "").length,
        maxChars: draftRes?.maxChars ?? null,
      };
      if (flags.queue && pick.draft.text) {
        const localImage = entry.item.image_path || entry.item.imagePath || null;
        let targets = [];
        if (playbook !== "post") {
          pick.queueWarning = `Playbook ${playbook} disimpan sebagai draft tanpa target auto-publish feed.`;
        } else if (channel === "facebook") {
          pick.queueWarning =
            "Auto-publish Bank Konten belum mendukung Facebook; disimpan sebagai draft tanpa target.";
        } else if (channel === "instagram" && !localImage) {
          pick.queueWarning =
            "Instagram wajib foto lokal; disimpan sebagai draft tanpa target. Upload foto dulu sebelum publish.";
        } else if (account?.id) {
          targets = [
            {
              channel,
              accountId: String(account.id),
              scheduledAt: typeof flags.scheduledAt === "string" ? flags.scheduledAt : null,
            },
          ];
        }
        const created = await apiRequest("POST", "/api/content-bank", {
          space: "affiliate",
          title: `${entry.item.name} · ${AFFILIATE_PLAYBOOK_LABELS[playbook]}`,
          text: pick.draft.text,
          imagePath: localImage,
          affiliateItemId: Number(entry.item.id),
          pillar: playbook,
          targets,
        });
        pick.queuedItemId = created?.id ?? null;
      }
    } catch (error) {
      pick.error = error?.message || String(error);
    }
    picks.push(pick);
  }
  return {
    generatedAt: new Date().toISOString(),
    dateWita: todayWita,
    channel,
    playbook,
    considered: ranked.length,
    ...(ranked.length === 0
      ? { note: "Belum ada link affiliate. Tambah dulu pakai affiliate research --create." }
      : {}),
    picks,
  };
}

async function handleAffiliateHunt(rest, flags) {
  const itemId = rest[0];
  if (!itemId) throw new Error("Isi itemId: affiliate hunt <itemId>");
  const channel = String(flags.channel || "threads").toLowerCase();
  if (!["threads", "x"].includes(channel)) throw new Error("Channel hunt wajib: threads | x.");
  const playbook = String(flags.playbook || "comment").toLowerCase();
  if (!["comment", "quote"].includes(playbook))
    throw new Error("Playbook hunt wajib: comment | quote.");
  const limit = Math.min(10, Math.max(1, Number(flags.limit) || 3));
  const items = await apiRequest("GET", "/api/affiliate/items");
  const item = (Array.isArray(items) ? items : []).find((row) => String(row.id) === String(itemId));
  if (!item) throw new Error(`Affiliate item ${itemId} tidak ditemukan.`);
  const queries = String(item.keywords || "")
    .split(/[,\n]/)
    .map((q) => q.trim())
    .filter(Boolean)
    .slice(0, 3);
  if (!queries.length) {
    const derived = deriveAffiliateKeywords(item.name, 3)
      .split(",")
      .map((q) => q.trim())
      .filter(Boolean);
    queries.push(...derived);
  }
  if (!queries.length)
    throw new Error("Item tidak punya kata kunci dan nama terlalu pendek untuk dicari.");
  const explicitAccount = typeof flags.account === "string" ? flags.account.trim() : "";
  const account = await resolveChannelAccount(channel, explicitAccount);
  if (!account?.id || !(account.linked === true || account.linked === 1)) {
    throw new Error(`Belum ada akun ${channel} yang login.`);
  }
  const ownUsername = String(account.username || "")
    .replace(/^@/, "")
    .toLowerCase();
  const byUrl = new Map();
  const errors = [];
  if (channel === "threads") {
    for (const query of queries) {
      try {
        await ensureQueueIdle();
        const started = await apiRequest("POST", "/api/threads/searches", {
          accountId: String(account.id),
          source: "search",
          targetType: "home",
          query,
        });
        const searchId = started?.id;
        if (!searchId) {
          errors.push({ query, error: "Server tidak mengembalikan ID pencarian Threads." });
          continue;
        }
        let searchResult = null;
        for (let attempt = 0; attempt < 30; attempt += 1) {
          await sleep(3000);
          searchResult = await apiRequest(
            "GET",
            `/api/threads/searches/${encodeURIComponent(String(searchId))}`,
          ).catch(() => null);
          if (searchResult?.status === "completed" || searchResult?.status === "failed") break;
        }
        if (!searchResult || searchResult.status !== "completed") {
          errors.push({
            query,
            error: `Pencarian Threads #${searchId} belum selesai (status: ${searchResult?.status || "timeout"})`,
          });
          continue;
        }
        const rows = searchResult.results || searchResult.items || searchResult.rows || [];
        for (const row of Array.isArray(rows) ? rows : []) {
          const postUrl = row.post_url || row.postUrl || row.href || row.url || "";
          const author = String(row.author || "").replace(/^@/, "");
          const text = String(row.body || row.text || "").trim();
          if (postUrl && text && !byUrl.has(postUrl)) byUrl.set(postUrl, { postUrl, author, text });
        }
      } catch (error) {
        errors.push({ query, error: error?.message || String(error) });
      }
    }
  } else {
    for (const query of queries.slice(0, 2)) {
      try {
        await ensureQueueIdle();
        const searchRes = await apiRequest("POST", "/api/x/search", {
          accountId: String(account.id),
          query,
          limit: 15,
        });
        const rows = extractXSearchResults(searchRes);
        for (const row of rows) {
          const postUrl = row.postUrl || row.post_url || row.href || row.url || "";
          const author = String(row.author || "").replace(/^@/, "");
          const text = String(row.text || row.body || "").trim();
          if (postUrl && text && !byUrl.has(postUrl)) byUrl.set(postUrl, { postUrl, author, text });
        }
      } catch (error) {
        errors.push({ query, error: error?.message || String(error) });
      }
    }
  }
  const scored = [...byUrl.values()]
    .filter((c) => !ownUsername || String(c.author).toLowerCase() !== ownUsername)
    .map((c) => ({ ...c, ...scoreAffiliateCandidate(c.text, queries) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  const candidates = [];
  for (const candidate of scored) {
    const entry = {
      postUrl: candidate.postUrl,
      author: candidate.author,
      excerpt: candidate.text.slice(0, 280),
      score: candidate.score,
      reasons: candidate.reasons,
    };
    try {
      const draftRes = await apiRequest("POST", "/api/affiliate/draft", {
        affiliateItemId: Number(item.id),
        playbook,
        channel,
        contextText: candidate.text.slice(0, 1000),
      });
      entry.draft = draftRes?.draft || "";
      if (flags.queue && entry.draft) {
        const created = await apiRequest("POST", "/api/content-bank", {
          space: "affiliate",
          title: `${item.name} · ${AFFILIATE_PLAYBOOK_LABELS[playbook]} · @${candidate.author}`,
          text: `${entry.draft}\n\n[Target: ${candidate.postUrl}]`,
          imagePath: item.image_path || item.imagePath || null,
          affiliateItemId: Number(item.id),
          pillar: playbook,
          targets: [],
        });
        entry.queuedItemId = created?.id ?? null;
        entry.queueNote =
          "Tersimpan sebagai draft (tanpa target auto-publish feed karena ini balasan/quote ke target spesifik).";
      }
    } catch (error) {
      entry.error = error?.message || String(error);
    }
    candidates.push(entry);
  }
  return {
    item: { id: item.id, name: item.name, url: item.url, program: item.program },
    channel,
    playbook,
    queries,
    accountId: String(account.id),
    considered: byUrl.size,
    errors,
    candidates,
  };
}

async function handleAffiliate(sub, rest, flags) {
  if (!sub || sub === "list") return apiRequest("GET", "/api/affiliate/items");
  if (sub === "queue") return apiRequest("GET", "/api/content-bank?space=affiliate");
  if (sub === "create") {
    const raw = parseJsonInput(flags);
    const payload = raw || {
      name: requireFlag(flags, "name"),
      url: requireFlag(flags, "url"),
      program: String(flags.program || "shopee"),
      commission: String(flags.commission || ""),
      score: flags.score !== undefined ? Number(flags.score) : 50,
      disclosure: String(flags.disclosure || "#ad"),
      notes: String(flags.notes || ""),
      imagePath: flags.image ? String(flags.image) : null,
    };
    return apiRequest("POST", "/api/affiliate/items", payload);
  }
  if (sub === "update") {
    const id = rest[0];
    if (!id) throw new Error("Isi ID link affiliate: affiliate update <id> --json='...'");
    const body = parseJsonInput(flags);
    if (!body) throw new Error("Wajib isi --json atau --json-file");
    return apiRequest("PUT", `/api/affiliate/items/${encodeURIComponent(id)}`, body);
  }
  if (sub === "delete") {
    const id = rest[0];
    if (!id) throw new Error("Isi ID link affiliate: affiliate delete <id>");
    return apiRequest("DELETE", `/api/affiliate/items/${encodeURIComponent(id)}`);
  }
  if (sub === "research") return handleAffiliateResearch(rest, flags);
  if (sub === "today") return handleAffiliateToday(flags);
  if (sub === "hunt") return handleAffiliateHunt(rest, flags);
  if (sub === "integrations") return apiRequest("GET", "/api/affiliate/integrations/status");
  if (sub === "shopee-search") {
    const keyword = rest.join(" ").trim() || String(flags.q || "").trim();
    if (!keyword) {
      throw new Error(
        "Isi kata kunci: affiliate shopee-search <keyword> [--sort=commission] [--limit=10]",
      );
    }
    const qs = new URLSearchParams({
      q: keyword,
      sort: String(flags.sort || "commission"),
      limit: String(flags.limit || 10),
      page: String(flags.page || 1),
    });
    const res = await apiRequest("GET", `/api/affiliate/shopee/search?${qs.toString()}`);
    if (flags.import && Array.isArray(res?.items) && res.items.length > 0) {
      const top = res.items[0];
      const imported = await apiRequest("POST", "/api/affiliate/marketplace/import", {
        provider: "shopee",
        name: top.name,
        url: top.offerUrl || top.productUrl,
        commission: top.commissionText,
        keywords: top.suggestedKeywords,
        talkingPoints: top.talkingPoints,
        score: top.suggestedScore,
        imageUrl: top.imageUrl,
        force: Boolean(flags.force),
      });
      return { ...res, importedTop: imported };
    }
    return res;
  }
  if (sub === "shopee-link") {
    const originUrl = rest[0] || String(flags.url || "").trim();
    if (!originUrl) {
      throw new Error("Isi URL produk Shopee: affiliate shopee-link <url> [--sub-ids=a,b]");
    }
    const subIds = flags["sub-ids"] ? String(flags["sub-ids"]).split(",") : [];
    return apiRequest("POST", "/api/affiliate/shopee/shortlink", { originUrl, subIds });
  }
  if (sub === "tiktok-search") {
    const keyword = rest.join(" ").trim() || String(flags.q || "").trim();
    if (!keyword) {
      throw new Error("Isi kata kunci: affiliate tiktok-search <keyword> [--limit=10]");
    }
    const qs = new URLSearchParams({
      q: keyword,
      limit: String(flags.limit || 10),
    });
    if (flags["page-token"]) qs.set("pageToken", String(flags["page-token"]));
    const res = await apiRequest("GET", `/api/affiliate/tiktok/search?${qs.toString()}`);
    if (flags.import && Array.isArray(res?.items) && res.items.length > 0) {
      const top = res.items[0];
      const imported = await apiRequest("POST", "/api/affiliate/marketplace/import", {
        provider: "tiktok",
        name: top.name,
        url: top.offerUrl || top.productUrl,
        commission: top.commissionText,
        keywords: top.suggestedKeywords,
        talkingPoints: top.talkingPoints,
        score: top.suggestedScore,
        imageUrl: top.imageUrl,
        force: Boolean(flags.force),
      });
      return { ...res, importedTop: imported };
    }
    return res;
  }
  if (sub === "draft") {
    const itemId = rest[0];
    if (!itemId) throw new Error("Isi itemId: affiliate draft <itemId>");
    return apiRequest("POST", "/api/affiliate/draft", {
      affiliateItemId: Number(itemId),
      playbook: String(flags.playbook || "post"),
      channel: String(flags.channel || "threads"),
      contextText: String(flags.context || ""),
    });
  }
  throw new Error(`Sub-command affiliate tidak dikenal: ${sub}`);
}

module.exports = {
  extractXSearchResults,
  fetchExternalHtmlSafely,
  handleAffiliate,
  isSafeExternalHttpsUrl,
  researchAffiliateUrl,
  scoreAffiliateCandidate,
  scoreAffiliateForToday,
};
