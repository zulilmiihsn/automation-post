const crypto = require("node:crypto");
const DataService = require("../services/dataService");
const QueueService = require("../services/queueService");
const Logger = require("../../utils/logger");
const { getXUsername, openXSession } = require("../../services/xBrowser");
const {
  isValidXUsername,
  normalizeXThreadUrl,
  normalizeXUsername,
  openXDmThread,
  readXDmHeaderUsername,
  readXDmInbox,
  readXDmMessages,
  sendXDmText,
} = require("../../services/xDm");
const { generateReply } = require("../../services/chatReplyService");

const dmLogger = new Logger("X-DM");
const MAX_DM_CHARS = 1000;
const FOLLOWUP_BATCH_LIMIT = 3;
const FOLLOWUP_SKIP_ERROR_CODES = new Set([
  "X_DM_THREAD_MISMATCH",
  "X_DM_COMPOSER_NOT_EMPTY",
  "X_DM_MESSAGE_INVALID",
  "X_DM_ATTEMPT_BLOCKED",
  "X_DM_COMPOSER_AMBIGUOUS",
  "X_DM_RECIPIENT_MISMATCH",
  "X_DM_USERNAME_INVALID",
  "X_DM_THREAD_URL_INVALID",
  "X_DM_SCROLL_NOT_BOTTOM",
  "X_DM_DIRECTION_UNVERIFIED",
  "X_DM_VIEWPORT_AMBIGUOUS",
]);

const hashText = (text) => crypto.createHash("sha256").update(String(text), "utf8").digest("hex");

function parseOptionalAccountId(req) {
  const raw = req?.body?.accountId;
  if (raw === undefined || raw === null || raw === "") {
    return { valid: true, accountId: null };
  }
  if (typeof raw !== "string" || !raw.trim() || raw.length > 100) {
    return { valid: false, accountId: null };
  }
  return { valid: true, accountId: raw.trim() };
}

function safeHasXDmAttempt(accountId, attemptHash) {
  if (typeof DataService.hasXDmAttempt !== "function") return false;
  try {
    return Boolean(DataService.hasXDmAttempt(accountId, attemptHash));
  } catch (error) {
    dmLogger.warn(
      `Gagal mengecek riwayat attempt DM X (fail-closed blokir): ${error?.message || error}`,
    );
    return true;
  }
}

function safeDeleteXDmAttempt(accountId, threadUrl, attemptHash) {
  if (typeof DataService.deleteXDmAttempt !== "function") return;
  if (!accountId || !threadUrl || !attemptHash) return;
  try {
    DataService.deleteXDmAttempt(accountId, threadUrl, attemptHash);
  } catch (_error) {
    // Best-effort release; the original pre-submit failure still propagates.
  }
}

function safeTouchXDmFollowupSkip(key) {
  if (typeof DataService.touchXDmFollowupSkip !== "function") return;
  if (!key) return;
  try {
    DataService.touchXDmFollowupSkip(key);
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

function createCodedError(code, message) {
  const error = /** @type {Error & { code?: string }} */ (new Error(message || code));
  error.code = code;
  return error;
}

function assertXAccountActive(account) {
  if (!account || !account.linked || !account.is_active) {
    throw createCodedError("X_ACCOUNT_INACTIVE", "Akun X tidak aktif atau belum login.");
  }
}

async function verifyXSessionIdentity(page, account, { requireStoredUsername = false } = {}) {
  const expectedUsername = normalizeXUsername(account?.username || "");
  if (requireStoredUsername && !isValidXUsername(expectedUsername)) {
    throw createCodedError(
      "X_ACCOUNT_USERNAME_MISSING",
      "Username akun X belum terverifikasi. Login ulang akun X terlebih dahulu.",
    );
  }
  let rawLive;
  try {
    rawLive = await getXUsername(page, dmLogger);
  } catch (error) {
    throw createCodedError(
      "X_ACCOUNT_IDENTITY_UNREADABLE",
      `Identitas sesi X tidak terbaca dari browser: ${error?.message || error}`,
    );
  }
  const liveUsername = normalizeXUsername(rawLive);
  if (!isValidXUsername(liveUsername)) {
    throw createCodedError("X_ACCOUNT_IDENTITY_UNREADABLE", "Identitas sesi X tidak valid.");
  }
  if (expectedUsername && liveUsername !== expectedUsername) {
    throw createCodedError(
      "X_ACCOUNT_IDENTITY_MISMATCH",
      `Identitas sesi X (@${liveUsername}) tidak cocok dengan akun tersimpan (@${expectedUsername}). Login ulang secara manual.`,
    );
  }
  return liveUsername;
}

async function withXDmSession(account, fn, { requireStoredUsername = false } = {}) {
  assertXAccountActive(account);
  const expectedUsername = normalizeXUsername(account.username || "");
  if (requireStoredUsername && !isValidXUsername(expectedUsername)) {
    throw createCodedError(
      "X_ACCOUNT_USERNAME_MISSING",
      "Username akun X belum terverifikasi. Login ulang akun X terlebih dahulu.",
    );
  }
  const session = await openXSession({
    profileDir: account.profile,
    accountName: account.name,
    retryLogin: false,
  });
  try {
    const liveUsername = await verifyXSessionIdentity(session.page, account, {
      requireStoredUsername,
    });
    return await fn(session.page, liveUsername);
  } finally {
    if (session?.browser) {
      await session.browser.close().catch(() => {});
    }
  }
}

class XDmController {
  static async listDmThreads(req, res) {
    const accountId = req.query?.accountId ? String(req.query.accountId).trim() : null;
    if (accountId && accountId.length > 100) {
      return res.status(400).json({ error: "Filter akun DM tidak valid." });
    }
    try {
      const threads = await DataService.listXDmThreads({ accountId, limit: 100 });
      return res.json(threads);
    } catch (error) {
      return res.status(500).json({ error: error?.message || "Gagal memuat daftar DM X." });
    }
  }

  static async getDmThreadMessages(req, res) {
    const key = String(req.params?.key || "").trim();
    if (!key) {
      return res.status(400).json({ error: "Kunci thread DM tidak valid." });
    }
    try {
      const messages = await DataService.getXDmMessages(key, { limit: 200 });
      return res.json(messages);
    } catch (error) {
      return res.status(500).json({ error: error?.message || "Gagal memuat pesan DM X." });
    }
  }

  static async syncDmThreads(req, res) {
    const parsed = parseOptionalAccountId(req);
    if (!parsed.valid) {
      return res.status(400).json({ error: "Akun X tidak valid." });
    }
    if (QueueService.isAnyRunning()) {
      return res
        .status(409)
        .json({ error: "Ada otomasi yang sedang berjalan. Tunggu sampai selesai." });
    }
    if (!tryAcquireDmOperation()) {
      return res
        .status(409)
        .json({ error: "Ada otomasi yang sedang berjalan. Tunggu sampai selesai." });
    }

    try {
      let accounts;
      if (parsed.accountId) {
        const account = await DataService.getXAccount(parsed.accountId);
        if (!account) {
          return res.status(404).json({ error: "Akun X tidak ditemukan." });
        }
        if (!account.linked || !account.is_active) {
          return res.status(409).json({ error: "Akun X tidak aktif atau belum login." });
        }
        accounts = [account];
      } else {
        accounts = ((await DataService.listXAccounts()) || []).filter(
          (item) => item.linked && item.is_active,
        );
      }

      let threads = 0;
      let messages = 0;
      let succeeded = 0;
      const errors = [];

      for (const account of accounts) {
        try {
          await withXDmSession(account, async (page) => {
            const inbox = (await readXDmInbox(page, { log: dmLogger })) || [];
            const budgetedRows = [
              ...inbox.filter((row) => row.source !== "requests").slice(0, 10),
              ...inbox.filter((row) => row.source === "requests").slice(0, 10),
            ];
            for (const row of budgetedRows) {
              await openXDmThread(page, { threadUrl: row.href });
              const headerUsername = normalizeXUsername(await readXDmHeaderUsername(page));
              if (!isValidXUsername(headerUsername)) {
                const reason = `Username header DM X tidak terbaca untuk ${row.href}; thread dilewati.`;
                dmLogger.warn(`Sync DM X skip (${account.name || account.id}): ${reason}`);
                errors.push({
                  accountId: account.id,
                  accountName: account.name || account.id,
                  threadUrl: row.href,
                  error: reason,
                });
                continue;
              }
              const rows =
                (await readXDmMessages(page, {
                  threadUrl: row.href,
                  username: headerUsername,
                  log: dmLogger,
                })) || [];
              const key = await DataService.upsertXDmThread({
                accountId: account.id,
                username: headerUsername,
                href: row.href,
                lastMessage: row.preview,
                source: row.source === "requests" ? "requests" : "inbox",
                overwriteUsername: true,
              });
              for (const item of rows) {
                const saved = await DataService.addXDmMessage(
                  key,
                  item.isOutgoing === true
                    ? "bot"
                    : item.isOutgoing === false
                      ? "human"
                      : "unknown",
                  item.text,
                  {
                    messageId: item.messageId,
                    directionVerified: item.directionVerified,
                    sentAt: item.sentAt || null,
                  },
                );
                if (saved) messages += 1;
              }
              threads += 1;
            }
          });
          succeeded += 1;
        } catch (accountError) {
          const message = accountError?.message || "Gagal menyinkronkan DM X.";
          dmLogger.warn(`Sync DM X gagal untuk ${account.name || account.id}: ${message}`);
          errors.push({
            accountId: account.id,
            accountName: account.name || account.id,
            error: message,
          });
        }
      }

      if (accounts.length > 0 && succeeded === 0) {
        const primaryError = errors[0]?.error || "Gagal menyinkronkan DM X.";
        return res
          .status(502)
          .json(errors.length > 1 ? { error: primaryError, errors } : { error: primaryError });
      }
      if (errors.length > 0) {
        return res.json({ success: true, threads, messages, errors });
      }
      return res.json({ success: true, threads, messages });
    } catch (error) {
      return res.status(502).json({ error: error?.message || "Gagal menyinkronkan DM X." });
    } finally {
      releaseDmOperation();
    }
  }

  static async sendDmMessage(req, res) {
    if (QueueService.isAnyRunning()) {
      return res
        .status(409)
        .json({ error: "Ada otomasi yang sedang berjalan. Tunggu sampai selesai." });
    }
    if (!tryAcquireDmOperation()) {
      return res
        .status(409)
        .json({ error: "Ada otomasi yang sedang berjalan. Tunggu sampai selesai." });
    }
    try {
      return await XDmController.sendDmMessageLocked(req, res);
    } finally {
      releaseDmOperation();
    }
  }

  static async sendDmMessageLocked(req, res) {
    const accountId = String(req.body?.accountId || "").trim();
    const account = accountId ? await DataService.getXAccount(accountId) : null;
    if (!account || !account.linked || !account.is_active) {
      return res.status(400).json({ error: "Akun X tidak valid, tidak aktif, atau belum login." });
    }
    const storedAccountUsername = normalizeXUsername(account.username || "");
    if (!isValidXUsername(storedAccountUsername)) {
      return res.status(400).json({
        error: "Username akun X belum terverifikasi. Login ulang akun X terlebih dahulu.",
      });
    }
    const threadUrl = normalizeXThreadUrl(req.body?.threadUrl || "");
    if (!threadUrl) {
      return res.status(400).json({ error: "URL thread DM X tidak valid." });
    }
    const text = String(req.body?.text || "").trim();
    if (!text || text.length > MAX_DM_CHARS) {
      return res
        .status(400)
        .json({ error: `Pesan wajib diisi, maksimal ${MAX_DM_CHARS} karakter.` });
    }

    try {
      const result = await withXDmSession(
        account,
        async (page) => {
          await openXDmThread(page, { threadUrl });
          const counterpart = normalizeXUsername(await readXDmHeaderUsername(page));
          if (!isValidXUsername(counterpart)) {
            return { skipped: "Identitas penerima di header DM tidak dapat diverifikasi." };
          }
          const before =
            (await readXDmMessages(page, {
              threadUrl,
              username: counterpart,
              requireBottom: true,
              log: dmLogger,
            })) || [];
          const last = before[before.length - 1];
          if (before.some((item) => !item.directionVerified)) {
            return { skipped: "Ada pesan yang arahnya tidak terverifikasi; kirim diblokir." };
          }
          if (!last || !last.directionVerified || !last.messageId || last.isOutgoing) {
            return { skipped: "Pesan terakhir bukan pembeli yang terverifikasi." };
          }
          const incomingHash = hashText(`${last.messageId}\0${last.text}`);
          if (safeHasXDmAttempt(account.id, incomingHash)) {
            return { skipped: "Pesan pembeli terakhir sudah pernah dibalas." };
          }

          let outcome;
          try {
            outcome = await sendXDmText(page, text, {
              threadUrl,
              username: counterpart,
              preflightMessages: before,
              beforeSubmit: async () => {
                if (normalizeXThreadUrl(page.url()) !== threadUrl) return false;
                const current =
                  (await readXDmMessages(page, {
                    threadUrl,
                    username: counterpart,
                    requireBottom: true,
                  })) || [];
                const latest = current[current.length - 1];
                if (current.some((item) => !item.directionVerified)) return false;
                if (!latest || latest.messageId !== last.messageId || latest.text !== last.text) {
                  return false;
                }
                return Boolean(await DataService.reserveXDm(account.id, threadUrl, incomingHash));
              },
              onSubmitted: (deliveryVerified) =>
                DataService.updateXDmAttempt(
                  account.id,
                  threadUrl,
                  incomingHash,
                  deliveryVerified ? "submitted" : "unverified",
                ),
              log: dmLogger,
            });
          } catch (error) {
            if (
              error?.code === "X_DM_ACCEPT_FAILED" ||
              error?.message === "X_DM_ACCEPT_FAILED" ||
              error?.submitted === false
            ) {
              safeDeleteXDmAttempt(account.id, threadUrl, incomingHash);
            }
            throw error;
          }

          const key = await DataService.upsertXDmThread({
            accountId: account.id,
            username: counterpart,
            href: threadUrl,
            lastMessage: text,
            overwriteUsername: true,
          });
          await DataService.addXDmMessage(key, "bot", text, {
            messageId: outcome?.deliveryVerified ? outcome.messageId || null : null,
            directionVerified: Boolean(outcome?.deliveryVerified),
            sentAt: outcome?.sentAt || null,
          });
          return outcome;
        },
        { requireStoredUsername: true },
      );

      if (result?.skipped) {
        return res.status(409).json({ error: result.skipped });
      }
      return res.json({
        ...result,
        message: result?.deliveryVerified
          ? "Terkirim dan terverifikasi di layar."
          : "Submit diamati; pengiriman belum terverifikasi.",
      });
    } catch (error) {
      return res.status(409).json({ error: error?.code || error?.message || "X_DM_FAILED" });
    }
  }

  static async runDmFollowup(req, res) {
    const parsed = parseOptionalAccountId(req);
    if (!parsed.valid) {
      return res.status(400).json({ error: "Akun X tidak valid." });
    }
    if (QueueService.isAnyRunning()) {
      return res
        .status(409)
        .json({ error: "Ada otomasi yang sedang berjalan. Tunggu sampai selesai." });
    }

    if (parsed.accountId) {
      const explicitAccount = await DataService.getXAccount(parsed.accountId);
      if (!explicitAccount) {
        return res.status(404).json({ error: "Akun X tidak ditemukan." });
      }
      if (!explicitAccount.linked || !explicitAccount.is_active) {
        return res.status(409).json({ error: "Akun X tidak aktif atau belum login." });
      }
      if (!isValidXUsername(normalizeXUsername(explicitAccount.username || ""))) {
        return res.status(409).json({
          error: "Username akun X belum terverifikasi. Login ulang akun X terlebih dahulu.",
        });
      }
    }

    const candidates =
      (await DataService.getXDmFollowupCandidates(
        parsed.accountId ? { limit: 25, accountId: parsed.accountId } : { limit: 25 },
      )) || [];
    if (!candidates.length) {
      return res.json({ success: true, handled: 0, uncertain: false });
    }
    // Re-check after the await above: a queue run may have started while
    // candidates were loading. Acquire only when still idle.
    if (QueueService.isAnyRunning()) {
      return res
        .status(409)
        .json({ error: "Ada otomasi yang sedang berjalan. Tunggu sampai selesai." });
    }
    if (!tryAcquireDmOperation()) {
      return res
        .status(409)
        .json({ error: "Ada otomasi yang sedang berjalan. Tunggu sampai selesai." });
    }

    let handled = 0;
    let uncertain = false;
    let session = null;
    let sessionAccountId = null;

    try {
      for (const thread of candidates) {
        if (handled >= FOLLOWUP_BATCH_LIMIT) break;
        let attemptAccountId = thread.account_id;
        let attemptUrl = normalizeXThreadUrl(thread.href);
        let attemptHash = null;

        try {
          const account = await DataService.getXAccount(thread.account_id);
          if (!account || !account.linked || !account.is_active) {
            safeTouchXDmFollowupSkip(thread.key);
            continue;
          }
          const expectedAccountUsername = normalizeXUsername(account.username || "");
          if (!isValidXUsername(expectedAccountUsername)) {
            throw createCodedError(
              "X_ACCOUNT_USERNAME_MISSING",
              "Username akun X belum terverifikasi. Login ulang akun X terlebih dahulu.",
            );
          }
          attemptAccountId = account.id;
          if (sessionAccountId !== account.id) {
            if (session?.browser) await session.browser.close().catch(() => {});
            session = null;
            sessionAccountId = null;
            const opened = await openXSession({
              profileDir: account.profile,
              accountName: account.name,
              retryLogin: false,
            });
            try {
              await verifyXSessionIdentity(opened.page, account, {
                requireStoredUsername: true,
              });
            } catch (identityError) {
              await opened.browser.close().catch(() => {});
              throw identityError;
            }
            session = opened;
            sessionAccountId = account.id;
          }

          const page = session.page;
          const threadUrl = normalizeXThreadUrl(thread.href);
          attemptUrl = threadUrl;
          if (!threadUrl) {
            safeTouchXDmFollowupSkip(thread.key);
            continue;
          }
          const counterpart = normalizeXUsername(thread.username);
          if (!isValidXUsername(counterpart)) {
            safeTouchXDmFollowupSkip(thread.key);
            continue;
          }

          await openXDmThread(page, { threadUrl });
          const headerUser = normalizeXUsername(await readXDmHeaderUsername(page));
          if (headerUser !== counterpart) {
            safeTouchXDmFollowupSkip(thread.key);
            continue;
          }

          const rows =
            (await readXDmMessages(page, {
              threadUrl,
              username: counterpart,
              log: dmLogger,
              requireBottom: true,
            })) || [];
          const last = rows[rows.length - 1];
          if (!last) {
            safeTouchXDmFollowupSkip(thread.key);
            continue;
          }
          if (!last.isOutgoing) {
            let savedAny = false;
            for (const item of rows) {
              const saved = await DataService.addXDmMessage(
                thread.key,
                item.isOutgoing === true ? "bot" : item.isOutgoing === false ? "human" : "unknown",
                item.text,
                {
                  messageId: item.messageId,
                  directionVerified: item.directionVerified,
                  sentAt: item.sentAt || null,
                },
              );
              if (saved) savedAny = true;
            }
            if (!savedAny) safeTouchXDmFollowupSkip(thread.key);
            continue;
          }
          if (!last.directionVerified || !last.messageId) {
            safeTouchXDmFollowupSkip(thread.key);
            continue;
          }
          if (rows.some((item) => !item.directionVerified)) {
            safeTouchXDmFollowupSkip(thread.key);
            continue;
          }

          const previousHash = hashText(`followup\0${last.messageId}\0${last.text}`);
          attemptHash = previousHash;

          let draft;
          try {
            draft = await generateReply({
              buyerMessage: last.text,
              history: rows
                .slice(-5)
                .map((row) => ({ text: row.text, isOutgoing: row.isOutgoing })),
              followup: true,
              username: counterpart,
            });
          } catch (_error) {
            continue;
          }

          const text = String(draft?.reply || "").trim();
          if (!text) continue;

          const outcome = await sendXDmText(page, text, {
            threadUrl,
            username: counterpart,
            allowAccept: false,
            preflightMessages: rows,
            beforeSubmit: async () => {
              if (normalizeXThreadUrl(page.url()) !== threadUrl) return false;
              const current =
                (await readXDmMessages(page, {
                  threadUrl,
                  username: counterpart,
                  requireBottom: true,
                })) || [];
              const latest = current[current.length - 1];
              if (current.some((item) => !item.directionVerified)) return false;
              if (!latest || latest.messageId !== last.messageId) return false;
              return Boolean(await DataService.reserveXDm(account.id, threadUrl, previousHash));
            },
            onSubmitted: (deliveryVerified) =>
              DataService.updateXDmAttempt(
                account.id,
                threadUrl,
                previousHash,
                deliveryVerified ? "submitted" : "unverified",
              ),
            log: dmLogger,
          });

          await DataService.addXDmMessage(thread.key, "bot", text, {
            messageId: outcome?.deliveryVerified ? outcome.messageId || null : null,
            directionVerified: Boolean(outcome?.deliveryVerified),
            sentAt: outcome?.sentAt || null,
          });

          if (outcome?.deliveryVerified) {
            await DataService.bumpXDmFollowup(thread.key);
            handled += 1;
          } else {
            uncertain = true;
            break;
          }
        } catch (error) {
          const code = String(error?.code || error?.message || "");
          if (code === "X_DM_ACCEPT_FAILED") {
            safeDeleteXDmAttempt(attemptAccountId, attemptUrl, attemptHash);
            safeTouchXDmFollowupSkip(thread.key);
            continue;
          }
          if (code === "X_DM_SUBMIT_UNCERTAIN") {
            uncertain = true;
            safeTouchXDmFollowupSkip(thread.key);
            break;
          }
          if (FOLLOWUP_SKIP_ERROR_CODES.has(code)) {
            safeTouchXDmFollowupSkip(thread.key);
            continue;
          }
          throw error;
        }
      }

      if (uncertain) {
        return res.status(409).json({
          success: false,
          error: "Follow-up DM X dihentikan karena ada pengiriman yang belum terverifikasi.",
          handled,
          uncertain: true,
        });
      }
      return res.json({ success: true, handled, uncertain: false });
    } catch (error) {
      return res.status(409).json({
        error: error?.message || "Follow-up DM X terhenti.",
        handled,
        uncertain,
      });
    } finally {
      if (session?.browser) {
        await session.browser.close().catch(() => {});
      }
      releaseDmOperation();
    }
  }
}

module.exports = XDmController;
