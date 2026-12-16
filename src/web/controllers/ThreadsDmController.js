const crypto = require("node:crypto");
const DataService = require("../services/dataService");
const QueueService = require("../services/queueService");
const Logger = require("../../utils/logger");
const { openThreadsSession } = require("../../services/threadsBrowser");
const { getThreadsReplyAccountUsername } = require("../../services/threadsReplies");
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

function storedThreadFromResult(result) {
  if (!result || typeof result !== "object") return null;
  if ("thread" in result || "ambiguous" in result) return result.thread || null;
  return result;
}

function safeHasThreadsDmAttempt(accountId, attemptHash) {
  if (typeof DataService.hasThreadsDmAttempt !== "function") return false;
  try {
    return Boolean(DataService.hasThreadsDmAttempt(accountId, attemptHash));
  } catch (error) {
    dmLogger.warn(
      `Gagal mengecek riwayat attempt DM Threads (fail-closed blokir): ${error?.message || error}`,
    );
    return true;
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

function createCodedError(code, message) {
  const error = /** @type {Error & { code?: string }} */ (new Error(message || code));
  error.code = code;
  return error;
}

function assertThreadsAccountActive(account) {
  if (!account || !account.linked || !account.is_active) {
    throw createCodedError(
      "THREADS_ACCOUNT_INACTIVE",
      "Akun Threads tidak aktif atau belum login.",
    );
  }
}

async function verifyThreadsSessionIdentity(page, account, { requireStoredUsername = false } = {}) {
  const expectedUsername = normalizeThreadsUsername(account?.username || "");
  if (requireStoredUsername && !isValidThreadsDmUsername(expectedUsername)) {
    throw createCodedError(
      "THREADS_ACCOUNT_USERNAME_MISSING",
      "Username akun Threads belum terverifikasi. Login ulang akun Threads terlebih dahulu.",
    );
  }
  let rawLive;
  try {
    rawLive = await getThreadsReplyAccountUsername(page);
  } catch (error) {
    throw createCodedError(
      "THREADS_ACCOUNT_IDENTITY_UNREADABLE",
      `Identitas sesi Threads tidak terbaca dari browser: ${error?.message || error}`,
    );
  }
  const liveUsername = normalizeThreadsUsername(rawLive);
  if (!isValidThreadsDmUsername(liveUsername)) {
    throw createCodedError(
      "THREADS_ACCOUNT_IDENTITY_UNREADABLE",
      "Identitas sesi Threads tidak valid.",
    );
  }
  if (expectedUsername && liveUsername !== expectedUsername) {
    throw createCodedError(
      "THREADS_ACCOUNT_IDENTITY_MISMATCH",
      `Identitas sesi Threads (@${liveUsername}) tidak cocok dengan akun tersimpan (@${expectedUsername}). Login ulang secara manual.`,
    );
  }
  return liveUsername;
}

async function withThreadsDmSession(account, fn, { requireStoredUsername = false } = {}) {
  assertThreadsAccountActive(account);
  const expectedUsername = normalizeThreadsUsername(account.username || "");
  if (requireStoredUsername && !isValidThreadsDmUsername(expectedUsername)) {
    throw createCodedError(
      "THREADS_ACCOUNT_USERNAME_MISSING",
      "Username akun Threads belum terverifikasi. Login ulang akun Threads terlebih dahulu.",
    );
  }
  const session = await openThreadsSession({
    profileDir: account.profile,
    accountName: account.name,
    retryLogin: false,
  });
  try {
    const liveUsername = await verifyThreadsSessionIdentity(session.page, account, {
      requireStoredUsername,
    });
    return await fn(session.page, liveUsername);
  } finally {
    await session.browser.close().catch(() => {});
  }
}

class ThreadsDmController {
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
    const parsed = parseOptionalAccountId(req);
    if (!parsed.valid) {
      return res.status(400).json({ error: "Akun Threads tidak valid." });
    }
    if (QueueService.isAnyRunning())
      return res
        .status(409)
        .json({ error: "Ada otomasi yang sedang berjalan. Tunggu sampai selesai." });
    if (!tryAcquireDmOperation())
      return res
        .status(409)
        .json({ error: "Ada otomasi yang sedang berjalan. Tunggu sampai selesai." });
    try {
      let accounts;
      if (parsed.accountId) {
        const account = await DataService.getThreadsAccount(parsed.accountId);
        if (!account) {
          return res.status(404).json({ error: "Akun Threads tidak ditemukan." });
        }
        if (!account.linked || !account.is_active) {
          return res.status(409).json({ error: "Akun Threads tidak aktif atau belum login." });
        }
        accounts = [account];
      } else {
        accounts = (await DataService.getThreadsAccounts()).filter(
          (item) => item.linked && item.is_active,
        );
      }

      let threads = 0;
      let messages = 0;
      let succeeded = 0;
      const errors = [];

      for (const account of accounts) {
        try {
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
              if (!isValidThreadsDmUsername(headerUsername)) {
                const reason = `Username header tidak terbaca untuk ${row.href}; thread dilewati.`;
                dmLogger.warn(`Sync DM skip (${account.name || account.id}): ${reason}`);
                errors.push({
                  accountId: account.id,
                  accountName: account.name || account.id,
                  threadUrl: row.href,
                  error: reason,
                });
                continue;
              }
              const rows = await readThreadsDmMessages(page, {
                threadUrl: row.href,
                username: headerUsername,
                log: dmLogger,
              });
              const key = DataService.upsertThreadsDmThread({
                accountId: account.id,
                username: headerUsername,
                href: row.href,
                lastMessage: row.preview,
                source: row.source === "requests" ? "requests" : "inbox",
                overwriteUsername: true,
              });
              for (const item of rows) {
                const sender = !item.directionVerified
                  ? "unknown"
                  : item.isOutgoing
                    ? "bot"
                    : "human";
                const saved = DataService.addThreadsDmMessage(key, sender, item.text, {
                  messageId: item.messageId,
                  directionVerified: item.directionVerified,
                });
                if (saved) messages += 1;
              }
              threads += 1;
            }
          });
          succeeded += 1;
        } catch (accountError) {
          const message = accountError?.message || "Gagal menyinkronkan DM Threads.";
          dmLogger.warn(`Sync DM gagal untuk ${account.name || account.id}: ${message}`);
          errors.push({
            accountId: account.id,
            accountName: account.name || account.id,
            error: message,
          });
        }
      }

      if (accounts.length > 0 && succeeded === 0) {
        const primaryError = errors[0]?.error || "Gagal menyinkronkan DM Threads.";
        return res
          .status(502)
          .json(errors.length > 1 ? { error: primaryError, errors } : { error: primaryError });
      }
      if (errors.length > 0) {
        return res.json({ success: true, threads, messages, errors });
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
      return await ThreadsDmController.sendDmMessageLocked(req, res);
    } finally {
      releaseDmOperation();
    }
  }

  static async sendDmMessageLocked(req, res) {
    const account = await DataService.getThreadsAccount(String(req.body?.accountId || ""));
    if (!account || !account.linked || !account.is_active)
      return res
        .status(400)
        .json({ error: "Akun Threads tidak valid, tidak aktif, atau belum login." });
    const storedAccountUsername = normalizeThreadsUsername(account.username || "");
    if (!isValidThreadsDmUsername(storedAccountUsername))
      return res.status(400).json({
        error:
          "Username akun Threads belum terverifikasi. Login ulang akun Threads terlebih dahulu.",
      });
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
      const result = await withThreadsDmSession(
        account,
        async (page) => {
          if (threadUrl) {
            await openThreadsDmThread(page, { threadUrl });
            const counterpart = normalizeThreadsUsername(await readThreadsDmHeaderUsername(page));
            if (!isValidThreadsDmUsername(counterpart)) {
              return { skipped: "Identitas penerima di header DM tidak dapat diverifikasi." };
            }
            const before = await readThreadsDmMessages(page, {
              threadUrl,
              username: counterpart,
              requireBottom: true,
              log: dmLogger,
            });
            const last = before[before.length - 1];
            if (before.some((item) => !item.directionVerified))
              return {
                skipped: "Ada pesan yang arahnya tidak terverifikasi; kirim diblokir.",
              };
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
                  const current = await readThreadsDmMessages(page, {
                    username: counterpart,
                    requireBottom: true,
                  });
                  if (current.some((item) => !item.directionVerified)) return false;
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
          const hasCanonicalThread = Boolean(canonicalThreadUrl);
          const before = await readThreadsDmMessages(page, {
            threadUrl: canonicalThreadUrl,
            username,
            requireBottom: hasCanonicalThread,
            allowMissingGrid: !hasCanonicalThread,
            log: dmLogger,
          });
          const last = before[before.length - 1];
          if (before.some((item) => !item.directionVerified))
            return {
              skipped: "Ada pesan yang arahnya tidak terverifikasi; kirim diblokir.",
            };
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
                const current = await readThreadsDmMessages(page, {
                  username,
                  requireBottom: hasCanonicalThread,
                  allowMissingGrid: !hasCanonicalThread,
                });
                const latest = current[current.length - 1];
                if (current.some((item) => !item.directionVerified)) {
                  return false;
                }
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
                  (!isReplyingToVerifiedIncoming &&
                    safeHasThreadsDmAttempt(account.id, attemptHash))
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
        },
        { requireStoredUsername: true },
      );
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
    const parsed = parseOptionalAccountId(req);
    if (!parsed.valid) {
      return res.status(400).json({ error: "Akun Threads tidak valid." });
    }
    if (QueueService.isAnyRunning())
      return res
        .status(409)
        .json({ error: "Ada otomasi yang sedang berjalan. Tunggu sampai selesai." });
    if (parsed.accountId) {
      const explicitAccount = await DataService.getThreadsAccount(parsed.accountId);
      if (!explicitAccount) {
        return res.status(404).json({ error: "Akun Threads tidak ditemukan." });
      }
      if (!explicitAccount.linked || !explicitAccount.is_active) {
        return res.status(409).json({ error: "Akun Threads tidak aktif atau belum login." });
      }
      if (!isValidThreadsDmUsername(normalizeThreadsUsername(explicitAccount.username || ""))) {
        return res.status(409).json({
          error:
            "Username akun Threads belum terverifikasi. Login ulang akun Threads terlebih dahulu.",
        });
      }
    }
    const candidates = DataService.getThreadsDmFollowupCandidates(
      parsed.accountId ? { limit: 25, accountId: parsed.accountId } : { limit: 25 },
    );
    if (!candidates.length) return res.json({ success: true, handled: 0, uncertain: false });
    if (!tryAcquireDmOperation())
      return res
        .status(409)
        .json({ error: "Ada otomasi yang sedang berjalan. Tunggu sampai selesai." });
    let handled = 0;
    let uncertain = false;
    let session = null;
    let sessionAccountId = null;
    try {
      for (const thread of candidates) {
        if (handled >= 3) break;
        let attemptAccountId = thread.account_id;
        let attemptUrl = normalizeThreadsDmThreadUrl(thread.href);
        let attemptHash = null;
        try {
          const account = await DataService.getThreadsAccount(thread.account_id);
          if (!account || !account.linked || !account.is_active) {
            safeTouchThreadsDmFollowupSkip(thread.key);
            continue;
          }
          const expectedAccountUsername = normalizeThreadsUsername(account.username || "");
          if (!isValidThreadsDmUsername(expectedAccountUsername)) {
            throw createCodedError(
              "THREADS_ACCOUNT_USERNAME_MISSING",
              "Username akun Threads belum terverifikasi. Login ulang akun Threads terlebih dahulu.",
            );
          }
          attemptAccountId = account.id;
          if (sessionAccountId !== account.id) {
            if (session?.browser) await session.browser.close().catch(() => {});
            session = null;
            sessionAccountId = null;
            const opened = await openThreadsSession({
              profileDir: account.profile,
              accountName: account.name,
              retryLogin: false,
            });
            try {
              await verifyThreadsSessionIdentity(opened.page, account, {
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
              const sender = !item.directionVerified
                ? "unknown"
                : item.isOutgoing
                  ? "bot"
                  : "human";
              const saved = DataService.addThreadsDmMessage(thread.key, sender, item.text, {
                messageId: item.messageId,
                directionVerified: item.directionVerified,
              });
              if (saved) savedAny = true;
            }
            if (!savedAny) safeTouchThreadsDmFollowupSkip(thread.key);
            continue;
          }
          if (!last.directionVerified || !last.messageId) {
            safeTouchThreadsDmFollowupSkip(thread.key);
            continue;
          }
          if (rows.some((item) => !item.directionVerified)) {
            safeTouchThreadsDmFollowupSkip(thread.key);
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
              if (current.some((item) => !item.directionVerified)) return false;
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
            break;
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
            break;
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
            code === "THREADS_DM_SCROLL_NOT_BOTTOM" ||
            code === "THREADS_DM_GRID_MISSING" ||
            code === "THREADS_DM_GRID_AMBIGUOUS"
          ) {
            safeTouchThreadsDmFollowupSkip(thread.key);
            continue;
          }
          throw error;
        }
      }
      if (uncertain) {
        return res.status(409).json({
          success: false,
          error: "Follow-up DM Threads dihentikan karena ada pengiriman yang belum terverifikasi.",
          handled,
          uncertain: true,
        });
      }
      return res.json({ success: true, handled, uncertain: false });
    } catch (error) {
      return res.status(409).json({
        error: error.message || "Follow-up DM Threads terhenti.",
        handled,
        uncertain,
      });
    } finally {
      if (session?.browser) await session.browser.close().catch(() => {});
      releaseDmOperation();
    }
  }
}

module.exports = ThreadsDmController;
