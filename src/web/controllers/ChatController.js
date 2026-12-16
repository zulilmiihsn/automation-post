const path = require("node:path");
const { createHash } = require("node:crypto");
const DataService = require("../services/dataService");
const QueueService = require("../services/queueService");
const FacebookBot = require("../../core/bot");
const ChatReplyService = require("../../services/chatReplyService");
const ChatAgentPlanner = require("../../services/chatAgentPlanner");
const Logger = require("../../utils/logger");

const chatLogger = new Logger("CHAT-WEB");
const {
  readChatBubbles,
  MAX_THREADS_PER_SYNC,
  collectResolvedInboxRows,
  normalizeThreadUrl,
  openThreadByBuyer,
  sendTextToThread,
} = require("../../services/chatThread");

function accountProfileDir(account) {
  return path.isAbsolute(account.profile)
    ? account.profile
    : path.join(process.cwd(), account.profile);
}

function normalizeText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

async function listingContextForThread(thread) {
  const topic = normalizeText(thread.topic);
  const listings = await DataService.getListings();
  const matches = listings.filter((listing) => topic && normalizeText(listing.title) === topic);
  if (matches.length !== 1) {
    throw Object.assign(new Error("Listing percakapan tidak ditemukan atau judulnya tidak unik."), {
      code: "CHAT_LISTING_UNVERIFIED",
    });
  }
  const { title, price, condition, description, location } = matches[0];
  return { title, price, condition, description, location };
}

const busyAccounts = new Set();

async function withAccountLock(accountId, fn) {
  const key = String(accountId);
  if (
    busyAccounts.has(key) ||
    (typeof QueueService.isAnyRunning === "function" && QueueService.isAnyRunning())
  ) {
    /** @type {Error & { code?: string }} */
    const err = new Error("Akun sibuk, tunggu aksi berjalan selesai.");
    err.code = "ACCOUNT_BUSY";
    throw err;
  }
  busyAccounts.add(key);
  if (typeof QueueService.setExternalBusy === "function") QueueService.setExternalBusy(true);
  try {
    return await fn();
  } finally {
    busyAccounts.delete(key);
    if (typeof QueueService.setExternalBusy === "function") QueueService.setExternalBusy(false);
  }
}

async function openThread(bot, thread) {
  return openThreadByBuyer(bot.page, null, thread, 30000);
}

class ChatController {
  static async listThreads(req, res) {
    try {
      res.json(
        DataService.listThreads({
          accountId: req.query.accountId || null,
          limit: req.query.limit ? parseInt(req.query.limit, 10) : 50,
        }),
      );
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }

  static async getThreadMessages(req, res) {
    try {
      const key = Buffer.from(req.params.key, "base64url").toString("utf8");
      res.json({
        messages: DataService.getMessages(key),
        drafts: DataService.listDrafts(key),
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }

  static async syncInbox(req, res) {
    const { accountId, limit } = req.body || {};
    const requested = Number(limit);
    const target =
      Number.isFinite(requested) && requested > 0
        ? Math.min(Math.max(Math.trunc(requested), 1), MAX_THREADS_PER_SYNC)
        : MAX_THREADS_PER_SYNC;
    try {
      const accounts = await DataService.getAccounts();
      const targets = accountId
        ? accounts.filter((a) => String(a.id) === String(accountId) && a.linked && a.isActive)
        : accounts.filter((a) => a.linked && a.isActive);
      if (targets.length === 0)
        return res
          .status(400)
          .json({ error: "Akun tidak ditemukan, belum tertaut, atau tak aktif." });
      let total = 0;
      const skipped = [];
      for (const account of targets) {
        try {
          total += await withAccountLock(account.id, async () => {
            let count = 0;
            const bot = new FacebookBot({
              accountName: account.fbName || account.name,
              userDataDir: accountProfileDir(account),
            });
            try {
              await bot.init();
              const rows = await collectResolvedInboxRows(bot.page, target);

              for (const r of rows.slice(0, target)) {
                DataService.upsertThread({
                  accountId: account.id,
                  buyer: r.buyer,
                  topic: r.topic,
                  href: normalizeThreadUrl(r.href) || "",
                  lastMessage: r.line,
                });
                count++;
              }
            } finally {
              await bot.close().catch(() => {});
            }
            return count;
          });
        } catch (e) {
          if (e.code === "ACCOUNT_BUSY") skipped.push(account.id);
          else throw e;
        }
      }
      res.json({ success: true, threads: total, skipped, limit: target });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }

  static async sendMessage(req, res) {
    const { accountId, threadKey, text } = req.body || {};
    const clean = String(text || "")
      .trim()
      .slice(0, 1000);
    if (!accountId || !threadKey || !clean)
      return res.status(400).json({ error: "accountId + threadKey + text wajib." });
    try {
      const accounts = await DataService.getAccounts();
      const account = accounts.find((a) => String(a.id) === String(accountId));
      if (!account) return res.status(400).json({ error: "Akun tak ditemukan." });
      if (!account.linked || !account.isActive)
        return res.status(400).json({ error: "Akun belum tertaut atau tidak aktif." });
      const thread = DataService.listThreads({ accountId: account.id, limit: 200 }).find(
        (t) => t.key === threadKey,
      );
      if (!thread) return res.status(400).json({ error: "Thread tak ditemukan." });
      let outcome;
      try {
        outcome = await withAccountLock(account.id, async () => {
          const bot = new FacebookBot({
            accountName: account.fbName || account.name,
            userDataDir: accountProfileDir(account),
          });
          try {
            await bot.init();
            if (!(await openThread(bot, thread)))
              throw new Error("Thread tak terbuka (kandidat tak cocok).");
            const target = normalizeThreadUrl(thread.href);
            if (!target) throw new Error("URL thread tidak tersedia atau tidak valid.");
            const hash = createHash("sha256").update(`manual\0${clean}`).digest("hex");
            return await sendTextToThread(bot.page, null, clean, {
              threadUrl: target,
              buyerFirst: thread.buyer || "",
              beforeSubmit: async () => {
                const current = await readChatBubbles(
                  bot.page,
                  { buyerFirst: thread.buyer || "" },
                  target,
                );
                if (
                  !current.length ||
                  current.some((b) => !b.sys && (!b.directionVerified || b.duplicateText))
                )
                  return false;
                return DataService.reserveChatReply(account.id, target, hash);
              },
              onSubmitted: (deliveryVerified) =>
                DataService.updateChatReplyAttempt(
                  account.id,
                  target,
                  hash,
                  deliveryVerified ? "confirmed" : "unverified",
                ),
            });
          } finally {
            await bot.close().catch(() => {});
          }
        });
      } catch (e) {
        if (
          [
            "ACCOUNT_BUSY",
            "CHAT_ATTEMPT_BLOCKED",
            "CHAT_SUBMIT_UNCERTAIN",
            "CHAT_PIN_REQUIRED",
            "CHAT_ACCOUNT_BLOCKED",
          ].includes(e.code)
        ) {
          return res.status(409).json({ error: e.message, code: e.code });
        }
        throw e;
      }
      const deliveryVerified = Boolean(outcome?.deliveryVerified);
      res.json({
        success: true,
        status: outcome?.status || (deliveryVerified ? "submitted" : "unverified"),
        deliveryVerified,
        messageId: outcome?.messageId || null,
        message: deliveryVerified
          ? "Terkirim dan terverifikasi di layar."
          : "Submit diamati; pengiriman belum terverifikasi.",
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }

  static async readThread(req, res) {
    try {
      const key = Buffer.from(req.params.key, "base64url").toString("utf8");
      const all = DataService.listThreads({ limit: 500 });
      const thread = all.find((t) => t.key === key);
      if (!thread) return res.status(400).json({ error: "Thread tak ditemukan." });
      const accounts = await DataService.getAccounts();
      const account = accounts.find((a) => String(a.id) === String(thread.account_id));
      if (!account) return res.status(400).json({ error: "Akun tak ditemukan." });
      if (!account.linked || !account.isActive)
        return res.status(400).json({ error: "Akun belum tertaut atau tidak aktif." });
      const bot = new FacebookBot({
        accountName: account.fbName || account.name,
        userDataDir: accountProfileDir(account),
      });
      let count = 0;
      let ambiguous = 0;
      try {
        await withAccountLock(account.id, async () => {
          await bot.init();
          if (!(await openThread(bot, thread)))
            throw new Error("Thread tak terbuka (kandidat tak cocok).");
          const bubbles = await readChatBubbles(
            bot.page,
            {
              buyerFirst: thread.buyer || "",
            },
            thread.href,
          );
          for (const b of bubbles) {
            if (!b.sys && (!b.directionVerified || b.duplicateText)) {
              ambiguous++;
              continue;
            }
            const sender = b.sys ? "system" : b.out ? "bot" : "buyer";
            const have = DataService.getMessages(key, 200).some(
              (m) => m.text === b.text && m.sender === sender,
            );
            if (have) continue;
            DataService.addMessage(key, sender, b.text, b.sentAt || null);
            count++;
          }
        });
      } catch (e) {
        if (e.code === "ACCOUNT_BUSY") return res.status(409).json({ error: e.message });
        throw e;
      } finally {
        await bot.close().catch(() => {});
      }
      res.json({ success: true, messages: count, ambiguous, complete: ambiguous === 0 });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }

  static async runFollowup(req, res) {
    const { accountId } = req.body || {};
    try {
      const accounts = await DataService.getAccounts();
      const targets = accountId
        ? accounts.filter((a) => String(a.id) === String(accountId) && a.linked && a.isActive)
        : accounts.filter((a) => a.linked && a.isActive);
      if (targets.length === 0)
        return res
          .status(400)
          .json({ error: "Akun tidak ditemukan, belum tertaut, atau tak aktif." });
      const all = [];
      const skippedFu = [];
      const isResultUnverified = (result) =>
        result.status === "unverified" ||
        (result.status === "submitted" && result.deliveryVerified !== true);
      for (const account of targets) {
        const cands = DataService.getFollowupCandidates(account.id, 2, 3);
        if (cands.length === 0) continue;
        try {
          await withAccountLock(account.id, async () => {
            const bot = new FacebookBot({
              accountName: account.fbName || account.name,
              userDataDir: accountProfileDir(account),
            });
            try {
              await bot.init();
              const results = await bot.followUpThreads(account, cands, { pin: account.e2ee_pin });
              for (const r of results) {
                if (r.status === "submitted" && r.deliveryVerified === true && r.key) {
                  try {
                    DataService.bumpFollowup(r.key);
                  } catch (bumpErr) {
                    chatLogger.warn(
                      `[${account.id}] Gagal bumpFollowup untuk ${r.key}: ${bumpErr?.message || bumpErr}`,
                    );
                  }
                }
                all.push({ account: account.id, ...r });
              }
            } finally {
              await bot.close().catch(() => {});
            }
          });
          if (all.some(isResultUnverified)) break;
        } catch (e) {
          if (e.code === "ACCOUNT_BUSY") {
            skippedFu.push(account.id);
            continue;
          }
          throw e;
        }
      }
      const uncertain = all.some(isResultUnverified);
      if (uncertain) {
        return res.status(409).json({
          success: false,
          error: "Follow-up chat dihentikan karena ada pengiriman yang belum terverifikasi.",
          uncertain: true,
          results: all,
          skipped: skippedFu,
        });
      }
      res.json({ success: true, uncertain: false, results: all, skipped: skippedFu });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }

  static async planAgent(req, res) {
    try {
      const { instruction, engine } = req.body || {};
      const cleanInstruction = String(instruction || "").trim();
      if (!cleanInstruction) return res.status(400).json({ error: "Instruksi agent wajib." });
      if (cleanInstruction.length > 1000)
        return res.status(400).json({ error: "Instruksi maksimal 1000 karakter." });

      const accounts = (await DataService.getAccounts()).filter(
        (account) => account.linked && account.isActive,
      );
      if (accounts.length === 0)
        return res.status(400).json({ error: "Tidak ada akun aktif yang terhubung." });

      const plan = await ChatAgentPlanner.planChatAgent({
        instruction: cleanInstruction,
        accounts,
        engine,
      });

      res.json({
        success: true,
        plan,
        accounts: accounts.map((account) => ({
          id: String(account.id),
          name: account.fbName || account.name || String(account.id),
        })),
      });
    } catch (err) {
      const status =
        err.code === "INVALID_ENGINE" ||
        err.code === "MISSING_INSTRUCTION" ||
        err.code === "NO_ACCOUNTS" ||
        err.code === "INVALID_PLAN" ||
        err.code === "INVALID_PLAN_ACCOUNT"
          ? 400
          : err.code === "HARNESS_TIMEOUT"
            ? 504
            : 502;
      res.status(status).json({ error: err.message });
    }
  }

  static async generateReply(req, res) {
    try {
      const { threadKey, engine } = req.body || {};
      if (!threadKey) return res.status(400).json({ error: "threadKey wajib." });
      const thread = DataService.listThreads({ limit: 500 }).find((item) => item.key === threadKey);
      if (!thread) return res.status(400).json({ error: "Thread tak ditemukan." });

      const messages = DataService.getMessages(threadKey, 50);
      const lastBuyer = [...messages].reverse().find((message) => message.sender === "buyer");
      if (!lastBuyer) return res.status(400).json({ error: "Belum ada pesan pembeli." });

      const history = messages
        .filter((message) => message.sender !== "system")
        .slice(-8)
        .map((message) => ({
          text: message.text,
          isOutgoing: message.sender === "bot" || message.sender === "human",
        }));

      const result = await ChatReplyService.generateReply({
        buyerMessage: lastBuyer.text,
        listingContext: await listingContextForThread(thread),
        history,
        engine,
        username: thread.buyer,
      });

      res.json({ success: true, ...result });
    } catch (err) {
      const status = ["INVALID_ENGINE", "MISSING_MESSAGE", "CHAT_LISTING_UNVERIFIED"].includes(
        err.code,
      )
        ? 400
        : err.code === "HARNESS_TIMEOUT"
          ? 504
          : 502;
      res.status(status).json({ error: err.message });
    }
  }

  static async approveDraft(req, res) {
    try {
      const draft = DataService.listDrafts(req.body.threadKey, "pending").find(
        (d) => String(d.id) === String(req.body.draftId),
      );
      if (!draft) return res.status(400).json({ error: "Draf tak ditemukan." });
      DataService.setDraftStatus(draft.id, "approved");
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
}

module.exports = ChatController;
