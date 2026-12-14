const DataService = require("../services/dataService");
const QueueService = require("../services/queueService");
const InteractionStore = require("../services/threadsInteractionStore");
const path = require("node:path");
const { ASSETS_ROOT } = require("../../utils/assetFiles");
const {
  LISTING_PROMO_REPLY,
  buildThreadsText,
  getThreadsContentFingerprint,
  resolveThreadsImage,
  selectListingsForThreads,
} = require("../../services/threadsContent");
const { normalizeThreadsPostUrl } = require("../../services/threadsReplies");
const { annotateBuyerSignals } = require("../../services/threadsBuyerSignals");
const crypto = require("node:crypto");
const Logger = require("../../utils/logger");
const { openThreadsSession } = require("../../services/threadsBrowser");
const {
  isValidThreadsDmUsername,
  normalizeThreadsDmThreadUrl,
  normalizeThreadsUsername,
  openThreadsDmByUsername,
  openThreadsDmThread,
  readThreadsDmHeaderUsername,
  readThreadsDmInbox,
  readThreadsDmMessages,
  sendThreadsDmText,
} = require("../../services/threadsDm");
const { generateReply } = require("../../services/chatReplyService");

const dmLogger = new Logger("THREADS-DM");
const hashText = (text) => crypto.createHash("sha256").update(String(text), "utf8").digest("hex");

function storedThreadFromResult(result) {
  if (!result || typeof result !== "object") return null;
  if ("thread" in result || "ambiguous" in result) return result.thread || null;
  return result;
}

function safeHasThreadsDmAttempt(accountId, attemptHash) {
  if (typeof DataService.hasThreadsDmAttempt !== "function") return false;
  try {
    return Boolean(DataService.hasThreadsDmAttempt(accountId, attemptHash));
  } catch (_error) {
    return false;
  }
}

function safeDeleteThreadsDmAttempt(accountId, threadUrl, attemptHash) {
  if (typeof DataService.deleteThreadsDmAttempt !== "function") return;
  if (!accountId || !threadUrl || !attemptHash) return;
  try {
    DataService.deleteThreadsDmAttempt(accountId, threadUrl, attemptHash);
  } catch (_error) {
    // Best-effort release; the original pre-submit failure still propagates.
  }
}

function safeTouchThreadsDmFollowupSkip(key) {
  if (typeof DataService.touchThreadsDmFollowupSkip !== "function") return;
  if (!key) return;
  try {
    DataService.touchThreadsDmFollowupSkip(key);
  } catch (_error) {
    // Best-effort cooldown; the candidate is already being skipped.
  }
}

let dmOperationBusy = false;

function tryAcquireDmOperation() {
  if (dmOperationBusy) return false;
  dmOperationBusy = true;
  if (typeof QueueService.setExternalBusy === "function") QueueService.setExternalBusy(true);
  return true;
}

function releaseDmOperation() {
  dmOperationBusy = false;
  if (typeof QueueService.setExternalBusy === "function") QueueService.setExternalBusy(false);
}

async function withThreadsDmSession(account, fn) {
  if (!account || !account.linked) throw new Error("Akun Threads belum login.");
  const session = await openThreadsSession({
    profileDir: account.profile,
    accountName: account.name,
    retryLogin: false,
  });
  try {
    return await fn(session.page);
  } finally {
    await session.browser.close().catch(() => {});
  }
}

async function sendSearch(res, search) {
  if (
    !search ||
    !["feed", "conversation", "agent"].includes(search.source) ||
    (search.status !== "completed" && !(search.source === "agent" && search.status === "failed"))
  )
    return res.json(search);
  let listings;
  try {
    listings = await DataService.getListings();
  } catch (_error) {
    return res
      .status(503)
      .json({ error: "Katalog tidak dapat dibaca; hasil Threads belum dapat disajikan." });
  }
  return res.json(annotateBuyerSignals(search, listings));
}

class ThreadsController {
  static listInteractions(req, res) {
    const { accountId, status, beforeId, limit } = req.query || {};
    if (
      (accountId !== undefined &&
        (typeof accountId !== "string" || !accountId || accountId.length > 100)) ||
      (status !== undefined &&
        (typeof status !== "string" ||
          !["queued", "running", "unverified", "verified", "failed"].includes(status))) ||
      (beforeId !== undefined &&
        (typeof beforeId !== "string" ||
          !/^\d+$/.test(beforeId) ||
          !Number.isSafeInteger(Number(beforeId)) ||
          Number(beforeId) <= 0)) ||
      (limit !== undefined &&
        (typeof limit !== "string" ||
          !/^\d+$/.test(limit) ||
          !Number.isSafeInteger(Number(limit)) ||
          Number(limit) <= 0))
    ) {
      return res.status(400).json({ error: "Filter riwayat interaksi tidak valid." });
    }
    return res.json(
      InteractionStore.listInteractions({
        accountId: accountId ?? null,
        status: status ?? null,
        beforeId: beforeId === undefined ? null : Number(beforeId),
        limit: limit === undefined ? 20 : Number(limit),
      }),
    );
  }

  static checkInteraction(req, res) {
    const id = Number(req.params.id);
    const accountId = req.body?.accountId;
    if (
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      typeof accountId !== "string" ||
      !accountId ||
      accountId.length > 100
    )
      return res.status(400).json({ error: "Pilih ID dan akun interaksi yang valid." });
    const row = InteractionStore.getInteraction(id);
    if (!row || row.account_id !== accountId)
      return res.status(404).json({ error: "Interaksi tidak ditemukan pada akun tersebut." });
    if (QueueService.isAnyRunning())
      return res.status(409).json({ error: "Tunggu otomasi lain selesai sebelum memeriksa." });
    const reason = InteractionStore.recheckBlockedReason(row);
    if (reason) return res.status(409).json({ error: reason });
    const attempt = InteractionStore.reserveInteractionCheck(id, accountId);
    if (!attempt)
      return res.status(409).json({ error: "Status berubah atau pemeriksaan sudah berjalan." });
    const queue = QueueService.getQueue("threads");
    if (!queue.startThreadsInteractionCheck(id, attempt)) {
      InteractionStore.failInteractionCheck(id, attempt, "Pemeriksaan tidak dapat dimulai.");
      return res
        .status(409)
        .json({ error: "Pemeriksaan tidak dapat dimulai. Tidak ada aksi yang dikirim ulang." });
    }
    queue.once("done", () =>
      InteractionStore.failInteractionCheck(
        id,
        attempt,
        "Proses berakhir sebelum hasil pemeriksaan tersimpan.",
      ),
    );
    return res.json({
      success: true,
      id,
      attempt,
      message: "Pemeriksaan baca-saja dimulai. Tidak mengirim ulang.",
    });
  }

  static startSearch(req, res) {
    if (QueueService.isAnyRunning())
      return res.status(409).json({ error: "Tunggu otomasi lain selesai sebelum mencari." });
    const {
      accountId,
      query = "",
      source = "search",
      targetType = "home",
      target = "",
      aiConsent = false,
      engine = "api",
      allowInteractions = false,
    } = req.body || {};
    if (typeof allowInteractions !== "boolean" || (allowInteractions && source !== "agent"))
      return res.status(400).json({ error: "Izin interaksi tidak valid." });
    const allowedTargets = {
      search: ["home"],
      feed: ["home", "topic", "profile"],
      conversation: ["post"],
      agent: ["goal"],
    };
    if (
      typeof accountId !== "string" ||
      !accountId ||
      !Object.hasOwn(allowedTargets, source) ||
      !allowedTargets[source].includes(targetType) ||
      typeof query !== "string" ||
      (source === "search" ? !query.trim() : Boolean(query.trim())) ||
      query.trim().length > 100 ||
      /[\r\n\x00-\x1f]/.test(query) ||
      typeof target !== "string" ||
      target.length > (targetType === "post" ? 2048 : targetType === "goal" ? 500 : 100) ||
      /[\r\n\x00-\x1f]/.test(target) ||
      (targetType === "home" && target.trim()) ||
      (targetType === "goal" && (!target.trim() || aiConsent !== true)) ||
      !["api", "codex"].includes(engine) ||
      (source !== "agent" && engine !== "api")
    ) {
      return res.status(400).json({
        error:
          "Pilih akun dan sumber yang valid; agent memerlukan tujuan dan persetujuan pengiriman ke penyedia AI.",
      });
    }
    let normalizedTarget = target.trim();
    if (targetType === "profile") {
      if (/^https?:\/\//i.test(normalizedTarget)) {
        try {
          const url = new URL(normalizedTarget);
          if (
            url.protocol !== "https:" ||
            !/^(?:www\.)?threads\.(?:com|net)$/i.test(url.hostname) ||
            !/^\/@[a-z0-9._]{1,30}\/?$/i.test(url.pathname)
          )
            throw new Error("invalid");
          normalizedTarget = url.pathname.replace(/^\/@|\/$/g, "");
        } catch (_error) {
          return res
            .status(400)
            .json({ error: "Masukkan @username atau URL profil Threads yang valid." });
        }
      } else normalizedTarget = normalizedTarget.replace(/^@/, "");
      if (!/^[a-z0-9._]{1,30}$/i.test(normalizedTarget))
        return res
          .status(400)
          .json({ error: "Masukkan @username atau URL profil Threads yang valid." });
    }
    if (targetType === "topic" && !normalizedTarget)
      return res.status(400).json({ error: "Masukkan nama topik Threads." });
    if (targetType === "post") {
      normalizedTarget = normalizeThreadsPostUrl(normalizedTarget);
      if (!normalizedTarget)
        return res.status(400).json({ error: "Masukkan URL posting Threads yang valid." });
    }
    const account = DataService.getThreadsAccount(accountId);
    if (!account || !account.linked || !account.is_active)
      return res.status(400).json({ error: "Akun Threads tidak aktif atau belum login." });
    const id =
      source === "agent"
        ? DataService.createThreadsSearch(
            accountId,
            query.trim(),
            source,
            targetType,
            normalizedTarget,
            engine,
            allowInteractions,
          )
        : DataService.createThreadsSearch(
            accountId,
            query.trim(),
            source,
            targetType,
            normalizedTarget,
          );
    const queue = QueueService.getQueue("threads");
    if (!queue.startThreadsSearch(id)) {
      DataService.failThreadsSearch(id, "Proses pencarian tidak dapat dimulai.");
      return res.status(409).json({ error: "Pencarian tidak dapat dimulai; periksa proses lain." });
    }
    queue.once("done", () =>
      DataService.failThreadsSearch(id, "Proses pencarian berhenti sebelum hasil disimpan."),
    );
    return res.json({ success: true, id });
  }

  static stopAgentSearch(req, res) {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0)
      return res.status(400).json({ error: "ID agent tidak valid." });
    if (!DataService.requestThreadsAgentStop(id))
      return res.status(409).json({ error: "Agent sudah berhenti atau tidak ditemukan." });
    return res.json({
      success: true,
      message: "Agent berhenti setelah langkah yang sedang berjalan selesai.",
    });
  }

  static async getLatestSearch(req, res) {
    const { accountId, source = "search" } = req.query;
    if (
      typeof accountId !== "string" ||
      !accountId ||
      !["search", "feed", "conversation", "agent"].includes(source)
    )
      return res.status(400).json({ error: "Pilih akun dan sumber Threads yang valid." });
    return sendSearch(res, DataService.getLatestThreadsSearch(accountId, source));
  }

  static async getSearch(req, res) {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0)
      return res.status(400).json({ error: "ID pencarian tidak valid." });
    const search = DataService.getThreadsSearch(id);
    if (!search) return res.status(404).json({ error: "Pencarian tidak ditemukan." });
    return sendSearch(res, search);
  }

  static getReplies(req, res) {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0)
      return res.status(400).json({ error: "ID posting tidak valid." });
    const post = DataService.getThreadsPost(id);
    if (!post) return res.status(404).json({ error: "Posting tidak ditemukan." });
    return res.json(DataService.getThreadsReplies(id));
  }

  static syncReplies(req, res) {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0)
      return res.status(400).json({ error: "ID posting tidak valid." });
    const post = DataService.getThreadsPost(id);
    if (!post || post.status !== "published" || !normalizeThreadsPostUrl(post.post_url))
      return res
        .status(400)
        .json({ error: "Posting terverifikasi dengan URL yang valid diperlukan." });
    if (QueueService.isAnyRunning())
      return res
        .status(409)
        .json({ error: "Tunggu otomasi lain selesai sebelum memeriksa balasan." });
    if (!QueueService.getQueue("threads").startThreadsReplySync(id))
      return res.status(409).json({ error: "Pemeriksaan balasan tidak dapat dimulai." });
    return res.json({ success: true, message: "Pemeriksaan balasan dimulai." });
  }

  static markReply(req, res) {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0 || typeof req.body?.handled !== "boolean")
      return res.status(400).json({ error: "ID atau status balasan tidak valid." });
    if (!DataService.setThreadsReplyHandled(id, req.body.handled))
      return res.status(404).json({ error: "Balasan tidak ditemukan." });
    return res.json({ success: true });
  }

  static async createSchedule(req, res) {
    try {
      const { accountId, listingId, scheduledLocal, previewHash, topic = "" } = req.body || {};
      if (
        typeof accountId !== "string" ||
        !accountId ||
        !Number.isSafeInteger(Number(listingId)) ||
        Number(listingId) <= 0 ||
        typeof topic !== "string" ||
        topic.length > 100 ||
        /[\r\n\x00-\x1f]/.test(topic)
      ) {
        return res.status(400).json({ error: "Akun, listing, atau topik tidak valid." });
      }
      if (
        typeof scheduledLocal !== "string" ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(scheduledLocal)
      )
        return res.status(400).json({ error: "Tanggal dan jam WITA tidak valid." });
      const date = new Date(`${scheduledLocal}:00+08:00`);
      if (
        !Number.isFinite(date.getTime()) ||
        new Date(date.getTime() + 8 * 3600_000).toISOString().slice(0, 16) !== scheduledLocal ||
        date.getTime() <= Date.now() + 30_000
      )
        return res
          .status(400)
          .json({ error: "Pilih waktu WITA yang valid dan setidaknya 30 detik dari sekarang." });
      const account = DataService.getThreadsAccount(accountId);
      if (!account || !account.linked || !account.is_active)
        return res.status(400).json({ error: "Akun Threads tidak aktif atau belum login." });
      const [listing] = selectListingsForThreads(await DataService.getListings(), {
        listingIds: [Number(listingId)],
      });
      if (!listing)
        return res.status(404).json({ error: "Listing tidak ditemukan atau tidak aktif." });
      const expectedHash = getThreadsContentFingerprint(listing);
      if (!expectedHash) return res.status(400).json({ error: "Gambar listing tidak ditemukan." });
      if (previewHash !== expectedHash)
        return res
          .status(409)
          .json({ error: "Teks atau gambar berubah sejak preview. Muat ulang dan periksa lagi." });
      const id = DataService.createThreadsSchedule({
        accountId,
        listingId: Number(listingId),
        topic: topic.trim(),
        scheduledAt: date.toISOString().slice(0, 19).replace("T", " "),
        expectedHash,
      });
      if (!id)
        return res.status(409).json({
          error:
            "Listing ini sudah memiliki jadwal aktif atau belum terverifikasi untuk akun tersebut.",
        });
      return res.json({ success: true, id });
    } catch (error) {
      return res.status(500).json({ error: `Gagal menyimpan jadwal: ${error.message}` });
    }
  }

  static listSchedules(req, res) {
    const accountId = req.query?.accountId;
    if (typeof accountId !== "string" || !accountId)
      return res.status(400).json({ error: "Akun wajib dipilih." });
    try {
      const rows = DataService.listThreadsSchedules(accountId);
      return res.json(
        rows.map(
          ({
            id,
            account_id,
            listing_id,
            topic,
            scheduled_at,
            status,
            attempt_id,
            post_url,
            error,
          }) => ({
            id,
            account_id,
            listing_id,
            topic,
            scheduled_at,
            status,
            attempt_id,
            post_url,
            error,
          }),
        ),
      );
    } catch (error) {
      return res.status(500).json({ error: `Gagal memuat jadwal: ${error.message}` });
    }
  }

  static cancelSchedule(req, res) {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0)
      return res.status(400).json({ error: "ID jadwal tidak valid." });
    if (!DataService.cancelThreadsSchedule(id))
      return res.status(409).json({ error: "Jadwal sudah berjalan atau tidak ditemukan." });
    return res.json({ success: true });
  }

  static async preview(req, res) {
    try {
      const id = Number(req.query?.listingId);
      if (!Number.isInteger(id) || id <= 0)
        return res.status(400).json({ error: "Pilih listing yang valid." });
      const [listing] = selectListingsForThreads(await DataService.getListings(), {
        listingIds: [id],
      });
      if (!listing)
        return res.status(404).json({ error: "Listing tidak ditemukan atau tidak aktif." });
      const image = resolveThreadsImage(listing);
      const imageUrl = image
        ? `/assets/${path.relative(ASSETS_ROOT, image).split(path.sep).map(encodeURIComponent).join("/")}`
        : null;
      return res.json({
        listingId: listing.id,
        title: listing.title,
        text: buildThreadsText(listing),
        promoReply: LISTING_PROMO_REPLY,
        imageUrl,
        previewHash: image ? getThreadsContentFingerprint(listing) : null,
      });
    } catch (error) {
      return res.status(500).json({ error: `Gagal membuat preview: ${error.message}` });
    }
  }

  static listPosts(req, res) {
    try {
      const accountId = typeof req.query?.accountId === "string" ? req.query.accountId : null;
      const posts = DataService.listThreadsPosts({ accountId, limit: 50 });
      return res.json(
        posts.map(
          ({ id, account_id, listing_id, status, post_url, error, attempted_at, posted_at }) => ({
            id,
            account_id,
            listing_id,
            status,
            post_url,
            error,
            attempted_at,
            posted_at,
          }),
        ),
      );
    } catch (error) {
      return res.status(500).json({ error: `Gagal memuat riwayat Threads: ${error.message}` });
    }
  }

  static resolvePost(req, res) {
    if (QueueService.isAnyRunning())
      return res
        .status(409)
        .json({ error: "Tunggu proses yang berjalan selesai sebelum menyelesaikan status." });
    const id = Number(req.params.id);
    const { status, postUrl } = req.body || {};
    if (!Number.isSafeInteger(id) || id <= 0 || !["published", "failed"].includes(status)) {
      return res.status(400).json({ error: "Status atau ID tidak valid." });
    }
    let safeUrl = null;
    if (status === "published") {
      try {
        const url = new URL(postUrl);
        if (
          url.protocol !== "https:" ||
          !/(^|\.)threads\.(com|net)$/i.test(url.hostname) ||
          !/^\/@[^/]+\/post\/[^/]+\/?$/.test(url.pathname) ||
          url.username ||
          url.password
        )
          throw new Error("invalid");
        safeUrl = `${url.origin}${url.pathname}`;
      } catch {
        return res.status(400).json({ error: "Masukkan URL posting Threads yang valid." });
      }
    }
    const updated = DataService.resolveThreadsPost(id, { status, postUrl: safeUrl });
    if (!updated)
      return res.status(409).json({ error: "Status sudah berubah atau tidak dapat diselesaikan." });
    return res.json({ success: true });
  }

  static listDmThreads(req, res) {
    const accountId = req.query?.accountId ? String(req.query.accountId) : null;
    if (accountId && accountId.length > 100)
      return res.status(400).json({ error: "Filter akun DM tidak valid." });
    return res.json(DataService.listThreadsDmThreads({ accountId }));
  }

  static getDmThreadMessages(req, res) {
    const key = String(req.params?.key || "");
    return res.json(DataService.getThreadsDmMessages(key));
  }

  static async syncDmThreads(req, res) {
    if (QueueService.isAnyRunning())
      return res
        .status(409)
        .json({ error: "Ada otomasi yang sedang berjalan. Tunggu sampai selesai." });
    if (!tryAcquireDmOperation())
      return res
        .status(409)
        .json({ error: "Ada otomasi yang sedang berjalan. Tunggu sampai selesai." });
    try {
      const accounts = (await DataService.getThreadsAccounts()).filter((item) => item.linked);
      let threads = 0;
      let messages = 0;
      for (const account of accounts) {
        await withThreadsDmSession(account, async (page) => {
          const inbox = await readThreadsDmInbox(page, { log: dmLogger });
          const budgetedRows = [
            ...inbox.filter((row) => row.source !== "requests").slice(0, 10),
            ...inbox.filter((row) => row.source === "requests").slice(0, 10),
          ];
          for (const row of budgetedRows) {
            await openThreadsDmThread(page, { threadUrl: row.href });
            const headerUsername = normalizeThreadsUsername(
              await readThreadsDmHeaderUsername(page),
            );
            const rows = await readThreadsDmMessages(page, {
              threadUrl: row.href,
              username: headerUsername || normalizeThreadsUsername(row.username),
              log: dmLogger,
            });
            let storedUsername = null;
            if (!headerUsername && typeof DataService.listThreadsDmThreads === "function") {
              const storedRows =
                DataService.listThreadsDmThreads({ accountId: account.id, limit: 200 }) || [];
              const byHref = storedRows.find(
                (item) =>
                  normalizeThreadsDmThreadUrl(item.href) === normalizeThreadsDmThreadUrl(row.href),
              );
              const candidate = normalizeThreadsUsername(byHref?.username);
              if (isValidThreadsDmUsername(candidate)) storedUsername = candidate;
            }
            const key = DataService.upsertThreadsDmThread({
              accountId: account.id,
              username: headerUsername || storedUsername || row.username,
              href: row.href,
              lastMessage: row.preview,
              source: row.source === "requests" ? "requests" : "inbox",
              overwriteUsername: Boolean(headerUsername),
            });
            for (const item of rows) {
              const saved = DataService.addThreadsDmMessage(
                key,
                item.isOutgoing ? "bot" : "human",
                item.text,
                { messageId: item.messageId, directionVerified: item.directionVerified },
              );
              if (saved) messages += 1;
            }
            threads += 1;
          }
        });
      }
      return res.json({ success: true, threads, messages });
    } catch (error) {
      return res.status(502).json({ error: error.message || "Gagal menyinkronkan DM Threads." });
    } finally {
      releaseDmOperation();
    }
  }

  static async sendDmMessage(req, res) {
    if (QueueService.isAnyRunning())
      return res
        .status(409)
        .json({ error: "Ada otomasi yang sedang berjalan. Tunggu sampai selesai." });
    if (!tryAcquireDmOperation())
      return res
        .status(409)
        .json({ error: "Ada otomasi yang sedang berjalan. Tunggu sampai selesai." });
    try {
      return await ThreadsController.sendDmMessageLocked(req, res);
    } finally {
      releaseDmOperation();
    }
  }

  static async sendDmMessageLocked(req, res) {
    const account = await DataService.getThreadsAccount(String(req.body?.accountId || ""));
    if (!account || !account.linked)
      return res.status(400).json({ error: "Akun Threads tidak valid atau belum login." });
    const text = String(req.body?.text || "").trim();
    if (!text || text.length > 1000)
      return res.status(400).json({ error: "Pesan maksimal 1000 karakter." });
    const hasUsername = typeof req.body?.username === "string" && req.body.username.trim();
    const hasThreadUrl = typeof req.body?.threadUrl === "string" && req.body.threadUrl.trim();
    if (Boolean(hasUsername) === Boolean(hasThreadUrl))
      return res.status(400).json({ error: "Isi username atau URL thread DM, tidak keduanya." });
    const username = normalizeThreadsUsername(req.body?.username || "");
    if (hasUsername && !isValidThreadsDmUsername(username))
      return res.status(400).json({ error: "Username Threads tidak valid." });
    const threadUrl = normalizeThreadsDmThreadUrl(req.body?.threadUrl || "");
    if (hasThreadUrl && !threadUrl)
      return res.status(400).json({ error: "URL thread DM Threads tidak valid." });

    try {
      const result = await withThreadsDmSession(account, async (page) => {
        if (threadUrl) {
          await openThreadsDmThread(page, { threadUrl });
          const counterpart = normalizeThreadsUsername(await readThreadsDmHeaderUsername(page));
          if (!isValidThreadsDmUsername(counterpart)) {
            return { skipped: "Identitas penerima di header DM tidak dapat diverifikasi." };
          }
          const before = await readThreadsDmMessages(page, {
            threadUrl,
            username: counterpart,
            log: dmLogger,
          });
          const last = before[before.length - 1];
          if (!last || !last.directionVerified || !last.messageId || last.isOutgoing)
            return { skipped: "Pesan terakhir bukan pembeli yang terverifikasi." };
          const incomingHash = hashText(`${last.messageId}\0${last.text}`);
          let outcome;
          try {
            outcome = await sendThreadsDmText(page, text, {
              threadUrl,
              username: counterpart,
              beforeSubmit: async () => {
                if (normalizeThreadsDmThreadUrl(page.url()) !== threadUrl) return false;
                const current = await readThreadsDmMessages(page, { username: counterpart });
                const latest = current[current.length - 1];
                if (!latest || latest.messageId !== last.messageId || latest.text !== last.text)
                  return false;
                return DataService.reserveThreadsDm(account.id, threadUrl, incomingHash);
              },
              onSubmitted: (deliveryVerified) =>
                DataService.updateThreadsDmAttempt(
                  account.id,
                  threadUrl,
                  incomingHash,
                  deliveryVerified ? "submitted" : "unverified",
                ),
              log: dmLogger,
            });
          } catch (error) {
            if (
              error?.code === "THREADS_DM_ACCEPT_FAILED" ||
              error?.message === "THREADS_DM_ACCEPT_FAILED"
            ) {
              safeDeleteThreadsDmAttempt(account.id, threadUrl, incomingHash);
            }
            throw error;
          }
          const key = DataService.upsertThreadsDmThread({
            accountId: account.id,
            username: counterpart,
            href: threadUrl,
            lastMessage: text,
            overwriteUsername: true,
          });
          DataService.addThreadsDmMessage(key, "bot", text, {
            messageId: outcome.deliveryVerified ? outcome.messageId || null : null,
            directionVerified: outcome.deliveryVerified,
          });
          return outcome;
        }

        const storedResult =
          typeof DataService.getThreadsDmThreadByUsername === "function"
            ? DataService.getThreadsDmThreadByUsername(account.id, username)
            : null;
        if (storedResult && typeof storedResult === "object" && storedResult.ambiguous) {
          return { skipped: "Ditemukan lebih dari satu thread DM untuk username tersebut." };
        }
        const storedThread = storedThreadFromResult(storedResult);
        const storedThreadUrl = storedThread
          ? normalizeThreadsDmThreadUrl(storedThread.href)
          : null;
        let canonicalThreadUrl = null;
        if (storedThreadUrl) {
          canonicalThreadUrl = storedThreadUrl;
          await openThreadsDmThread(page, { threadUrl: storedThreadUrl });
          const headerUser = normalizeThreadsUsername(await readThreadsDmHeaderUsername(page));
          if (headerUser !== username) {
            return {
              skipped: "Identitas penerima di header DM tidak cocok dengan username tujuan.",
            };
          }
        } else {
          const inbox = await readThreadsDmInbox(page, { log: dmLogger });
          const inboxMatches = inbox.filter(
            (row) => normalizeThreadsUsername(row.username) === username,
          );
          if (inboxMatches.length > 1) {
            return { skipped: "Ditemukan lebih dari satu thread DM untuk username tersebut." };
          }
          const existingThreadUrl = inboxMatches[0]
            ? normalizeThreadsDmThreadUrl(inboxMatches[0].href)
            : null;
          canonicalThreadUrl = existingThreadUrl;
          if (existingThreadUrl) {
            await openThreadsDmThread(page, { threadUrl: existingThreadUrl });
            const headerUser = normalizeThreadsUsername(await readThreadsDmHeaderUsername(page));
            if (headerUser !== username) {
              return {
                skipped: "Identitas penerima di header DM tidak cocok dengan username tujuan.",
              };
            }
          } else {
            await openThreadsDmByUsername(page, username, { log: dmLogger });
            canonicalThreadUrl = normalizeThreadsDmThreadUrl(page.url());
          }
        }
        const before = await readThreadsDmMessages(page, {
          threadUrl: canonicalThreadUrl,
          username,
          log: dmLogger,
        });
        const last = before[before.length - 1];
        if (last && (last.isOutgoing || !last.directionVerified) && last.text === text)
          return { skipped: "Pesan yang sama sudah terverifikasi terkirim pada percakapan ini." };
        const isReplyingToVerifiedIncoming = Boolean(
          last && last.directionVerified && last.messageId && !last.isOutgoing,
        );
        const attemptUrl =
          canonicalThreadUrl || `https://www.threads.com/messages/new/@${username}`;
        const attemptHash = isReplyingToVerifiedIncoming
          ? hashText(`${last.messageId}\0${last.text}`)
          : hashText(`new\0${username}\0${last?.messageId || ""}\0${text}`);
        const lastCount = last ? before.filter((item) => item.text === last.text).length : 0;
        const guardHash = hashText(`u\0${username}\0${last?.text || ""}\0${lastCount}\0${text}`);
        if (
          safeHasThreadsDmAttempt(account.id, guardHash) ||
          (!isReplyingToVerifiedIncoming && safeHasThreadsDmAttempt(account.id, attemptHash))
        ) {
          return {
            skipped:
              "Pesan yang sama sudah pernah dikirim ke username ini. Periksa kembali sebelum mengulang.",
          };
        }
        let outcome;
        try {
          outcome = await sendThreadsDmText(page, text, {
            threadUrl: canonicalThreadUrl,
            username,
            beforeSubmit: async () => {
              if (
                canonicalThreadUrl &&
                normalizeThreadsDmThreadUrl(page.url()) !== canonicalThreadUrl
              ) {
                return false;
              }
              const current = await readThreadsDmMessages(page, { username });
              const latest = current[current.length - 1];
              if (
                latest &&
                (latest.isOutgoing || !latest.directionVerified) &&
                latest.text === text
              ) {
                return false;
              }
              if (
                isReplyingToVerifiedIncoming &&
                (!latest || latest.messageId !== last.messageId || latest.text !== last.text)
              ) {
                return false;
              }
              if (
                safeHasThreadsDmAttempt(account.id, guardHash) ||
                (!isReplyingToVerifiedIncoming && safeHasThreadsDmAttempt(account.id, attemptHash))
              ) {
                return false;
              }
              const reservedPrimary = DataService.reserveThreadsDm(
                account.id,
                attemptUrl,
                attemptHash,
              );
              if (!reservedPrimary) return false;
              let reservedGuard = false;
              try {
                reservedGuard = Boolean(
                  DataService.reserveThreadsDm(account.id, attemptUrl, guardHash),
                );
              } catch (error) {
                safeDeleteThreadsDmAttempt(account.id, attemptUrl, attemptHash);
                throw error;
              }
              if (!reservedGuard) {
                safeDeleteThreadsDmAttempt(account.id, attemptUrl, attemptHash);
                return false;
              }
              return true;
            },
            onSubmitted: (deliveryVerified) => {
              const status = deliveryVerified ? "submitted" : "unverified";
              const updatedPrimary = DataService.updateThreadsDmAttempt(
                account.id,
                attemptUrl,
                attemptHash,
                status,
              );
              const updatedGuard = DataService.updateThreadsDmAttempt(
                account.id,
                attemptUrl,
                guardHash,
                status,
              );
              return Boolean(updatedPrimary && updatedGuard);
            },
            log: dmLogger,
          });
        } catch (error) {
          if (
            error?.code === "THREADS_DM_ACCEPT_FAILED" ||
            error?.message === "THREADS_DM_ACCEPT_FAILED"
          ) {
            safeDeleteThreadsDmAttempt(account.id, attemptUrl, attemptHash);
            safeDeleteThreadsDmAttempt(account.id, attemptUrl, guardHash);
          }
          throw error;
        }
        const finalUrl = normalizeThreadsDmThreadUrl(outcome.threadUrl);
        if (
          !canonicalThreadUrl &&
          outcome.deliveryVerified &&
          finalUrl &&
          finalUrl !== attemptUrl
        ) {
          DataService.reserveThreadsDm(account.id, finalUrl, attemptHash);
          DataService.updateThreadsDmAttempt(account.id, finalUrl, attemptHash, "submitted");
        }
        const persistUrl = canonicalThreadUrl || (outcome.deliveryVerified ? finalUrl : null);
        if (persistUrl) {
          const key = DataService.upsertThreadsDmThread({
            accountId: account.id,
            username,
            href: persistUrl,
            lastMessage: text,
            overwriteUsername: true,
          });
          DataService.addThreadsDmMessage(key, "bot", text, {
            messageId: outcome.deliveryVerified ? outcome.messageId || null : null,
            directionVerified: outcome.deliveryVerified,
          });
        }
        return outcome;
      });
      if (result.skipped) return res.status(409).json({ error: result.skipped });
      return res.json({
        ...result,
        message: result.deliveryVerified
          ? "Terkirim dan terverifikasi di layar."
          : "Submit diamati; pengiriman belum terverifikasi.",
      });
    } catch (error) {
      return res.status(409).json({ error: error?.code || error?.message || "THREADS_DM_FAILED" });
    }
  }

  static async runDmFollowup(req, res) {
    if (QueueService.isAnyRunning())
      return res
        .status(409)
        .json({ error: "Ada otomasi yang sedang berjalan. Tunggu sampai selesai." });
    const candidates = DataService.getThreadsDmFollowupCandidates({ limit: 25 });
    if (!candidates.length) return res.json({ success: true, handled: 0, uncertain: false });
    if (!tryAcquireDmOperation())
      return res
        .status(409)
        .json({ error: "Ada otomasi yang sedang berjalan. Tunggu sampai selesai." });
    let handled = 0;
    let uncertain = false;
    const sessions = new Map();
    try {
      for (const thread of candidates) {
        if (handled >= 3) break;
        let attemptAccountId = thread.account_id;
        let attemptUrl = normalizeThreadsDmThreadUrl(thread.href);
        let attemptHash = null;
        try {
          const account = await DataService.getThreadsAccount(thread.account_id);
          if (!account || !account.linked) {
            safeTouchThreadsDmFollowupSkip(thread.key);
            continue;
          }
          attemptAccountId = account.id;
          let session = sessions.get(account.id);
          if (!session) {
            session = await openThreadsSession({
              profileDir: account.profile,
              accountName: account.name,
              retryLogin: false,
            });
            sessions.set(account.id, session);
          }
          const page = session.page;
          const threadUrl = normalizeThreadsDmThreadUrl(thread.href);
          attemptUrl = threadUrl;
          if (!threadUrl) {
            safeTouchThreadsDmFollowupSkip(thread.key);
            continue;
          }
          const counterpart = normalizeThreadsUsername(thread.username);
          if (!isValidThreadsDmUsername(counterpart)) {
            safeTouchThreadsDmFollowupSkip(thread.key);
            continue;
          }
          await openThreadsDmThread(page, { threadUrl });
          const headerUser = normalizeThreadsUsername(await readThreadsDmHeaderUsername(page));
          if (headerUser !== counterpart) {
            safeTouchThreadsDmFollowupSkip(thread.key);
            continue;
          }
          const rows = await readThreadsDmMessages(page, {
            threadUrl,
            username: counterpart,
            log: dmLogger,
            requireBottom: true,
          });
          const last = rows[rows.length - 1];
          if (!last) {
            safeTouchThreadsDmFollowupSkip(thread.key);
            continue;
          }
          if (!last.isOutgoing) {
            let savedAny = false;
            for (const item of rows) {
              const saved = DataService.addThreadsDmMessage(
                thread.key,
                item.isOutgoing ? "bot" : "human",
                item.text,
                { messageId: item.messageId, directionVerified: item.directionVerified },
              );
              if (saved) savedAny = true;
            }
            if (!savedAny) safeTouchThreadsDmFollowupSkip(thread.key);
            continue;
          }
          if (!last.directionVerified || !last.messageId) {
            safeTouchThreadsDmFollowupSkip(thread.key);
            continue;
          }
          const previousHash = hashText(`followup\0${last.messageId}\0${last.text}`);
          attemptHash = previousHash;
          let draft;
          try {
            draft = await generateReply({
              buyerMessage: last.text,
              history: rows.slice(-5).map((row) => row.text),
              followup: true,
              username: counterpart,
            });
          } catch (_error) {
            continue;
          }
          const text = String(draft?.reply || "").trim();
          if (!text) continue;
          const outcome = await sendThreadsDmText(page, text, {
            threadUrl,
            username: counterpart,
            allowAccept: false,
            beforeSubmit: async () => {
              if (normalizeThreadsDmThreadUrl(page.url()) !== threadUrl) return false;
              const current = await readThreadsDmMessages(page, {
                username: counterpart,
                requireBottom: true,
              });
              const latest = current[current.length - 1];
              if (!latest || latest.messageId !== last.messageId) return false;
              return DataService.reserveThreadsDm(account.id, threadUrl, previousHash);
            },
            onSubmitted: (deliveryVerified) =>
              DataService.updateThreadsDmAttempt(
                account.id,
                threadUrl,
                previousHash,
                deliveryVerified ? "submitted" : "unverified",
              ),
            log: dmLogger,
          });
          DataService.addThreadsDmMessage(thread.key, "bot", text, {
            messageId: outcome.deliveryVerified ? outcome.messageId || null : null,
            directionVerified: outcome.deliveryVerified,
          });
          if (outcome.deliveryVerified) {
            DataService.bumpThreadsDmFollowup(thread.key);
            handled += 1;
          } else {
            uncertain = true;
          }
        } catch (error) {
          const code = String(error?.code || error?.message || "");
          if (code === "THREADS_DM_ACCEPT_FAILED") {
            safeDeleteThreadsDmAttempt(attemptAccountId, attemptUrl, attemptHash);
            safeTouchThreadsDmFollowupSkip(thread.key);
            continue;
          }
          if (code === "THREADS_DM_SUBMIT_UNCERTAIN") {
            uncertain = true;
            safeTouchThreadsDmFollowupSkip(thread.key);
            continue;
          }
          if (
            code === "THREADS_DM_THREAD_MISMATCH" ||
            code === "THREADS_DM_COMPOSER_NOT_EMPTY" ||
            code === "THREADS_DM_MESSAGE_INVALID" ||
            code === "THREADS_DM_ATTEMPT_BLOCKED" ||
            code === "THREADS_DM_COMPOSER_AMBIGUOUS" ||
            code === "THREADS_DM_RECIPIENT_MISMATCH" ||
            code === "THREADS_DM_USERNAME_INVALID" ||
            code === "THREADS_DM_THREAD_URL_INVALID" ||
            code === "THREADS_DM_SCROLL_NOT_BOTTOM"
          ) {
            safeTouchThreadsDmFollowupSkip(thread.key);
            continue;
          }
          throw error;
        }
      }
      return res.json({ success: true, handled, uncertain });
    } catch (error) {
      return res.status(409).json({
        error: error.message || "Follow-up DM Threads terhenti.",
        handled,
        uncertain,
      });
    } finally {
      for (const session of sessions.values()) await session.browser.close().catch(() => {});
      releaseDmOperation();
    }
  }

  static async listAccounts(_req, res) {
    try {
      const accounts = await DataService.getThreadsAccounts();
      return res.json(accounts);
    } catch (error) {
      return res.status(500).json({ error: `Gagal memuat akun Threads: ${error.message}` });
    }
  }

  static async createAccount(req, res) {
    try {
      const account = await DataService.addThreadsAccount(req.body?.name || "");
      return res.json(account);
    } catch (error) {
      return res.status(500).json({ error: `Gagal membuat akun Threads: ${error.message}` });
    }
  }

  static async deleteAccount(req, res) {
    if (QueueService.isAnyRunning()) {
      return res
        .status(409)
        .json({ error: "Hentikan proses Threads yang sedang berjalan sebelum menghapus akun." });
    }
    try {
      const account = await DataService.getThreadsAccount(req.params.id);
      if (!account) return res.status(404).json({ error: "Akun Threads tidak ditemukan." });
      await DataService.deleteThreadsAccount(account.id);
      return res.json({ success: true, message: "Akun Threads dan profile Chrome dihapus." });
    } catch (error) {
      return res.status(500).json({ error: `Gagal menghapus akun Threads: ${error.message}` });
    }
  }

  static async loginAccount(req, res) {
    if (QueueService.isAnyRunning()) {
      return res
        .status(409)
        .json({ error: "Masih ada proses yang berjalan. Tunggu sampai selesai." });
    }
    try {
      const account = await DataService.getThreadsAccount(req.params.id);
      if (!account) return res.status(404).json({ error: "Akun Threads tidak ditemukan." });
      await DataService.updateThreadsAccount(account.id, (item) => {
        // Re-verify from scratch. This clears a stale/incorrect "linked"
        // state from the old feed-link detector.
        item.linked = false;
        item.username = null;
        item.last_error = null;
      });
      const started = QueueService.getQueue("threads").startThreadsLogin({
        accountId: account.id,
        profileDir: account.profile,
        accountName: account.name,
      });
      if (!started) {
        return res
          .status(409)
          .json({ error: "Login Threads sedang berjalan. Jangan klik berulang." });
      }
      return res.json({
        success: true,
        message: `Browser login ${account.name} dibuka. Login manual, lalu tunggu sampai halaman Threads terbuka.`,
      });
    } catch (error) {
      return res.status(500).json({ error: `Gagal membuka login Threads: ${error.message}` });
    }
  }
}

module.exports = ThreadsController;
