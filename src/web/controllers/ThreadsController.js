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
const ThreadsDmController = require("./ThreadsDmController");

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
    return ThreadsDmController.listDmThreads(req, res);
  }

  static getDmThreadMessages(req, res) {
    return ThreadsDmController.getDmThreadMessages(req, res);
  }

  static syncDmThreads(req, res) {
    return ThreadsDmController.syncDmThreads(req, res);
  }

  static sendDmMessage(req, res) {
    return ThreadsDmController.sendDmMessage(req, res);
  }

  static runDmFollowup(req, res) {
    return ThreadsDmController.runDmFollowup(req, res);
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

  static async toggleAccount(req, res) {
    try {
      const isActive = Boolean(req.body?.isActive);
      const updated = await DataService.toggleThreadsAccount(req.params.id, isActive);
      if (!updated) return res.status(404).json({ error: "Akun Threads tidak ditemukan." });
      return res.json({ success: true, account: updated });
    } catch (error) {
      return res
        .status(500)
        .json({ error: `Gagal mengubah status akun Threads: ${error.message}` });
    }
  }

  static async logoutAccount(req, res) {
    if (QueueService.isAnyRunning()) {
      return res
        .status(409)
        .json({ error: "Masih ada proses yang berjalan. Tunggu sampai selesai." });
    }
    try {
      const updated = await DataService.logoutThreadsAccount(req.params.id);
      if (!updated) return res.status(404).json({ error: "Akun Threads tidak ditemukan." });
      return res.json({ success: true, account: updated });
    } catch (error) {
      return res.status(500).json({ error: `Gagal keluar dari akun Threads: ${error.message}` });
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
