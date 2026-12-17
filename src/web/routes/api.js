const express = require("express");
const router = express.Router();
const multer = require("multer");
const { rateLimit } = require("express-rate-limit");
const path = require("node:path");
const crypto = require("node:crypto");
const fsPromises = require("node:fs/promises");
const fs = require("fs-extra");
const { IMAGE_MIME_EXTENSIONS, isValidImageBuffer } = require("../../utils/imageTypes");
const { VIDEO_MIME_EXTENSIONS, isValidVideoBuffer } = require("../../utils/videoTypes");

const AccountController = require("../controllers/AccountController");
const ListingController = require("../controllers/ListingController");
const SettingsController = require("../controllers/SettingsController");
const AutomationController = require("../controllers/AutomationController");
const AgentController = require("../controllers/AgentController");
const LogController = require("../controllers/LogController");
const HealthController = require("../controllers/HealthController");
const GroupController = require("../controllers/GroupController");
const ScheduleController = require("../controllers/ScheduleController");
const AnalyticsController = require("../controllers/AnalyticsController");
const ChatController = require("../controllers/ChatController");
const ThreadsController = require("../controllers/ThreadsController");
const ThreadsDmController = require("../controllers/ThreadsDmController");
const InstagramController = require("../controllers/InstagramController");
const XController = require("../controllers/XController");
const XDmController = require("../controllers/XDmController");
const ContentBankController = require("../controllers/ContentBankController");
const AffiliateMarketplaceController = require("../controllers/AffiliateMarketplaceController");
const YouTubeController = require("../controllers/YouTubeController");
const CatalogController = require("../controllers/CatalogController");

const ASSETS_DIR = path.join(__dirname, "../../../assets");
fs.ensureDirSync(ASSETS_DIR);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, ASSETS_DIR),
  filename: (_req, file, cb) => {
    cb(null, `${crypto.randomUUID()}${IMAGE_MIME_EXTENSIONS[file.mimetype]}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024, files: 10, fields: 10, fieldSize: 64 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (IMAGE_MIME_EXTENSIONS[file.mimetype]) {
      cb(null, true);
    } else {
      cb(new Error("Tipe file tidak didukung. Gunakan JPEG, PNG, GIF, atau WebP."));
    }
  },
});

function receiveImages(req, res, next) {
  upload.array("photos", 10)(req, res, (error) => {
    if (!error) return next();
    const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    return res
      .status(status)
      .json({ error: status === 413 ? "Ukuran setiap foto maksimal 10 MB." : error.message });
  });
}

async function validateImageSignatures(req, res, next) {
  const files = req.files || [];
  try {
    for (const file of files) {
      const handle = await fsPromises.open(file.path, "r");
      let buffer;
      try {
        buffer = Buffer.alloc(12);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        buffer = buffer.subarray(0, bytesRead);
      } finally {
        await handle.close();
      }
      if (!isValidImageBuffer(buffer, file.mimetype)) {
        await Promise.all(files.map((item) => fsPromises.unlink(item.path).catch(() => {})));
        return res.status(400).json({ error: "Isi file tidak cocok dengan format gambar." });
      }
    }
    return next();
  } catch (_error) {
    await Promise.all(files.map((item) => fsPromises.unlink(item.path).catch(() => {})));
    return res.status(400).json({ error: "Gagal memvalidasi file gambar." });
  }
}

const videoStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, ASSETS_DIR),
  filename: (_req, file, cb) => {
    const ext = VIDEO_MIME_EXTENSIONS[file.mimetype] || ".mp4";
    cb(null, `vid-${crypto.randomUUID()}${ext}`);
  },
});

const uploadVideo = multer({
  storage: videoStorage,
  limits: { fileSize: 256 * 1024 * 1024, files: 1, fields: 5, fieldSize: 32 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (VIDEO_MIME_EXTENSIONS[file.mimetype]) {
      cb(null, true);
    } else {
      cb(new Error("Format video wajib MP4, MOV, atau WebM."));
    }
  },
});

function receiveVideo(req, res, next) {
  uploadVideo.single("video")(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ error: "Ukuran video maksimal 256 MB." });
    }
    return res.status(400).json({ error: err.message || "Gagal memproses upload video." });
  });
}

async function validateVideoSignature(req, res, next) {
  const file = req.file;
  if (!file) return res.status(400).json({ error: "File video belum dipilih." });
  try {
    const handle = await fsPromises.open(file.path, "r");
    let buffer = Buffer.alloc(32);
    try {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      buffer = buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
    if (!isValidVideoBuffer(buffer, file.mimetype)) {
      await fsPromises.unlink(file.path).catch(() => {});
      return res
        .status(400)
        .json({ error: "Isi file tidak cocok dengan format video (MP4/MOV/WebM)." });
    }
    return next();
  } catch (_err) {
    await fsPromises.unlink(file.path).catch(() => {});
    return res.status(400).json({ error: "Gagal memvalidasi file video." });
  }
}

const logStreamLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Terlalu banyak koneksi log. Coba lagi sebentar." },
});

const sensitiveActionLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Terlalu banyak permintaan. Coba lagi sebentar." },
});

router.get("/accounts", AccountController.getAccounts);
router.put("/accounts/:id", AccountController.updateAccountById);
router.post("/accounts", AccountController.createAccount);
router.post("/accounts/:id/toggle", AccountController.toggleAccount);
router.post("/accounts/:id/link", AccountController.loginAccount);
router.post("/accounts/:id/logout", AccountController.logoutAccount);
router.delete("/accounts/:id", AccountController.deleteAccountById);
router.get("/listings", ListingController.getListings);
router.get("/listings/photo-health", ListingController.getPhotoHealth);
router.post("/listings/reset-failed", ListingController.resetFailedListings);
router.delete("/photos", ListingController.deletePhoto);
router.post("/listings", ListingController.createListing);
router.post("/listings/generate-tags", ListingController.generateTags);
router.post("/listings/generate-fields", ListingController.generateFields);
router.post("/listings/bulk-active", ListingController.bulkUpdateListingsActive);
router.post("/listings/bulk-feed", ListingController.bulkUpdateListingsFeed);
router.post("/listings/bulk-update", ListingController.bulkUpdateListings);
router.post("/listings/bulk-delete", ListingController.bulkDeleteListings);
router.post("/listings/trash", ListingController.trashListings);
router.post("/listings/restore", ListingController.restoreTrash);
router.get("/listings/trash", ListingController.listTrash);
router.post("/listings/trash/delete", ListingController.deleteTrashPermanent);
router.get("/photos/orphans", ListingController.listOrphans);
router.post("/photos/clean", ListingController.cleanOrphans);
router.post("/listings/clear-urls", ListingController.clearAllListingsUrls);
router.post("/listings/clone-to-appliance", ListingController.cloneToAppliance);
router.put("/listings/:id", ListingController.updateListingById);
router.delete("/listings/:id", ListingController.deleteListingById);
router.get("/config", SettingsController.getConfig);
router.post("/config", SettingsController.setConfig);
router.get("/settings/secrets", SettingsController.getSecrets);
router.put("/settings/secrets", sensitiveActionLimiter, SettingsController.updateSecrets);
router.delete("/settings/secrets/:key", sensitiveActionLimiter, SettingsController.deleteSecret);
router.post(
  "/settings/secrets/test/:group",
  sensitiveActionLimiter,
  SettingsController.testSecretGroup,
);
router.post("/upload", receiveImages, validateImageSignatures, ListingController.uploadImages);
router.post(
  "/upload-video",
  sensitiveActionLimiter,
  receiveVideo,
  validateVideoSignature,
  (req, res) => {
    return res.json({
      file: req.file.filename,
      path: `/assets/${req.file.filename}`,
      size: req.file.size,
      mime: req.file.mimetype,
    });
  },
);

router.post("/run-automation", AutomationController.runAutomation);
router.post("/stop-automation", AutomationController.stopAutomation);
router.get("/automation-status", AutomationController.getAutomationStatus);
router.post("/run-sundul", AutomationController.runSundul);
router.get("/threads/accounts", ThreadsController.listAccounts);
router.post("/threads/accounts", ThreadsController.createAccount);
router.delete("/threads/accounts/:id", ThreadsController.deleteAccount);
router.post("/threads/accounts/:id/login", ThreadsController.loginAccount);
router.post("/threads/accounts/:id/toggle", ThreadsController.toggleAccount);
router.post("/threads/accounts/:id/logout", ThreadsController.logoutAccount);
router.post("/threads/searches", ThreadsController.startSearch);
router.get("/threads/interactions", ThreadsController.listInteractions);
router.post("/threads/interactions/:id/check", ThreadsController.checkInteraction);
router.get("/threads/dm/threads", ThreadsDmController.listDmThreads);
router.get("/threads/dm/threads/:key/messages", ThreadsDmController.getDmThreadMessages);
router.post("/threads/dm/sync", ThreadsDmController.syncDmThreads);
router.post("/threads/dm/send", ThreadsDmController.sendDmMessage);
router.post("/threads/dm/followup", ThreadsDmController.runDmFollowup);
router.get("/threads/searches/latest", ThreadsController.getLatestSearch);
router.get("/threads/searches/:id", ThreadsController.getSearch);
router.post("/threads/searches/:id/stop", ThreadsController.stopAgentSearch);
router.get("/threads/schedules", ThreadsController.listSchedules);
router.post("/threads/schedules", ThreadsController.createSchedule);
router.post("/threads/schedules/:id/cancel", ThreadsController.cancelSchedule);
router.get("/threads/preview", ThreadsController.preview);
router.get("/threads/posts", ThreadsController.listPosts);
router.get("/threads/posts/:id/replies", ThreadsController.getReplies);
router.post("/threads/posts/:id/replies/sync", ThreadsController.syncReplies);
router.post("/threads/replies/:id/handled", ThreadsController.markReply);
router.post("/threads/posts/:id/resolve", ThreadsController.resolvePost);
router.post("/threads/run", AutomationController.runThreads);

// Instagram channel (Playwright browser, API-free)
router.get("/instagram/accounts", InstagramController.listAccounts);
router.post("/instagram/accounts", InstagramController.createAccount);
router.delete("/instagram/accounts/:id", InstagramController.deleteAccount);
router.post("/instagram/accounts/:id/toggle", InstagramController.toggleAccount);
router.post("/instagram/accounts/:id/logout", InstagramController.logoutAccount);
router.post("/instagram/login", AutomationController.loginInstagram);
router.post("/instagram/run", AutomationController.runInstagram);
router.get("/instagram/preview", InstagramController.preview);
router.get("/instagram/posts", InstagramController.listPosts);
router.get("/instagram/schedules", InstagramController.listSchedules);
router.post("/instagram/schedules", InstagramController.createSchedule);
router.post("/instagram/schedules/:id/cancel", InstagramController.cancelSchedule);
router.get("/instagram/analytics", InstagramController.analytics);
router.post("/instagram/metrics/capture", InstagramController.captureMetrics);
router.get("/instagram/threads", InstagramController.listThreads);
router.get("/instagram/threads/:key/messages", InstagramController.getThreadMessages);
router.post("/instagram/threads/sync", InstagramController.syncThreads);
router.post("/instagram/send", InstagramController.sendMessage);
router.post("/instagram/followup", InstagramController.runFollowup);

// X (Twitter) channel (Playwright browser, API-free)
router.get("/x/accounts", XController.listAccounts);
router.post("/x/accounts", XController.createAccount);
router.delete("/x/accounts/:id", XController.deleteAccount);
router.post("/x/accounts/:id/toggle", XController.toggleAccount);
router.post("/x/accounts/:id/logout", XController.logoutAccount);
router.post("/x/login", AutomationController.loginX);
router.post("/x/run", AutomationController.runX);
router.get("/x/preview", XController.preview);
router.get("/x/posts", XController.listPosts);
router.get("/x/schedules", XController.listSchedules);
router.post("/x/schedules", XController.createSchedule);
router.post("/x/schedules/:id/cancel", XController.cancelSchedule);
router.post("/x/search", XController.searchPosts);
router.get("/x/searches", XController.listSearches);
router.get("/x/searches/:id/results", XController.getSearchResults);
router.post("/x/replies/draft", XController.generateReplyDraft);
router.post("/x/replies", XController.replyToPost);
router.get("/x/replies", XController.listReplies);
router.get("/x/dm/threads", XDmController.listDmThreads);
router.get("/x/dm/threads/:key/messages", XDmController.getDmThreadMessages);
router.post("/x/dm/sync", XDmController.syncDmThreads);
router.post("/x/dm/send", XDmController.sendDmMessage);
router.post("/x/dm/followup", XDmController.runDmFollowup);
router.get("/stream-logs", logStreamLimiter, LogController.streamLogs);
router.post("/scrape", AutomationController.runScraper);

// AI Agent
router.post("/run-agent", AgentController.runAgent);
router.post("/stop-agent", AgentController.stopAgent);
router.get("/agent/stats", AgentController.getAgentStats);
router.get("/agent/interactions", AgentController.getAgentInteractions);
router.get("/agent/memories", AgentController.getAgentMemories);

// AI Intelligence
router.post("/listings/suggest-price", ListingController.suggestPrice);
router.post("/listings/detect-duplicates", ListingController.detectDuplicates);

// Persistent Logs
router.get("/logs", LogController.getLogs);
router.delete("/logs", LogController.clearLogs);
router.get("/logs/stats", LogController.getLogStats);

// Health & Agent Manifest
router.get("/health", HealthController.getHealth);
router.get("/health/action-budget", HealthController.getActionBudget);
router.get("/health/selectors", HealthController.getSelectorHealth);
router.get("/agent-manifest", HealthController.getAgentManifest);

// Groups
router.get("/groups", GroupController.getGroups);
router.post("/groups", GroupController.addGroup);
router.put("/groups/:id", GroupController.updateGroup);
router.delete("/groups/:id", GroupController.deleteGroup);
router.post("/groups/:id/toggle", GroupController.toggleGroup);
router.post("/groups/:id/activate-exclusive", GroupController.activateGroupExclusive);
router.post("/groups/:id/listings", GroupController.addListingToGroup);
router.delete("/groups/:id/listings/:listingId", GroupController.removeListingFromGroup);

// Schedules
router.get("/schedules", ScheduleController.getSchedules);
router.post("/schedules", ScheduleController.addSchedule);
router.put("/schedules/:id", ScheduleController.updateSchedule);
router.delete("/schedules/:id", ScheduleController.deleteSchedule);

// Notifications
router.get("/notifications", LogController.getNotifications);
router.get("/notifications/unread-count", LogController.getUnreadCount);
router.post("/notifications/:id/read", LogController.markNotificationRead);
router.post("/notifications/read-all", LogController.markAllNotificationsRead);
router.delete("/notifications", LogController.clearNotifications);

// Analytics & Reports
router.get("/analytics/activity", AnalyticsController.getAnalyticsActivity);
router.get("/analytics/listing-stats", AnalyticsController.getListingStats);
router.get("/reports/daily", AnalyticsController.getDailyReports);
router.get("/reports/daily/:date", AnalyticsController.getDailyReportDetails);
router.post("/reports/generate", AnalyticsController.generateReport);

// Katalog publik (etalase, field aman saja)
router.get("/catalog", CatalogController.getCatalog);

// Account presets (multi-platform 1-click target sets)
router.get("/account-presets", ContentBankController.listPresets);
router.post("/account-presets", ContentBankController.createPreset);
router.put("/account-presets/:id", ContentBankController.updatePreset);
router.delete("/account-presets/:id", ContentBankController.deletePreset);

// Bank Konten (strictly separated: space=growth | space=affiliate)
router.get("/content-bank", ContentBankController.listItems);
router.post("/content-bank", ContentBankController.createItem);
router.put("/content-bank/:id", ContentBankController.updateItem);
router.delete("/content-bank/:id", ContentBankController.deleteItem);
router.post("/content-bank/targets/:targetId/publish", ContentBankController.publishTarget);
router.post("/content-bank/targets/:targetId/cancel", ContentBankController.cancelTarget);

// Affiliate Link Vault & Playbook AI
router.get("/affiliate/items", ContentBankController.listAffiliateItems);
router.post("/affiliate/items", ContentBankController.createAffiliateItem);
router.put("/affiliate/items/:id", ContentBankController.updateAffiliateItem);
router.delete("/affiliate/items/:id", ContentBankController.deleteAffiliateItem);
router.post("/affiliate/draft", ContentBankController.draftAffiliatePlaybook);

// Affiliate Free Marketplace Open API Integrations (Shopee Affiliate & TikTok Shop)
router.get("/affiliate/integrations/status", AffiliateMarketplaceController.getIntegrationsStatus);
router.get("/affiliate/shopee/search", AffiliateMarketplaceController.searchShopee);
router.post("/affiliate/shopee/shortlink", AffiliateMarketplaceController.createShopeeShortLink);
router.get("/affiliate/tiktok/search", AffiliateMarketplaceController.searchTikTok);
router.post("/affiliate/marketplace/import", AffiliateMarketplaceController.importMarketplaceItem);

// YouTube Data API v3 (Video & Shorts, OAuth2, Zero Playwright)
router.get("/youtube/status", YouTubeController.getStatus);
router.get("/youtube/accounts", YouTubeController.listAccounts);
router.post("/youtube/accounts", YouTubeController.createAccount);
router.post("/youtube/accounts/:id/toggle", YouTubeController.toggleAccount);
router.post("/youtube/accounts/:id/logout", YouTubeController.logoutAccount);
router.delete("/youtube/accounts/:id", YouTubeController.deleteAccount);
router.post(
  "/youtube/accounts/:id/oauth/start",
  sensitiveActionLimiter,
  YouTubeController.startOAuth,
);
router.get("/youtube/oauth/callback", YouTubeController.oauthCallback);
router.get("/youtube/uploads", YouTubeController.listUploads);
router.post("/youtube/upload", YouTubeController.uploadDirect);

// Chat inbox
router.get("/chat/threads", ChatController.listThreads);
router.get("/chat/threads/:key/messages", ChatController.getThreadMessages);
router.post("/chat/sync", ChatController.syncInbox);
router.post("/chat/followup", ChatController.runFollowup);
router.post("/chat/threads/:key/read", ChatController.readThread);
router.post("/chat/send", ChatController.sendMessage);
router.post("/chat/reply/generate", ChatController.generateReply);
router.post("/chat/agent/plan", ChatController.planAgent);
router.post("/chat/drafts/approve", ChatController.approveDraft);

// Notification stream
router.get("/notifications/stream", LogController.streamNotifications);

module.exports = router;
