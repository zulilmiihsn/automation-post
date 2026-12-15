// @ts-check
const DataService = require("../../web/services/dataService");
const { normalizeThreadUrl, collectResolvedInboxRows } = require("../../services/chatThread");

/**
 * Synchronize visible Marketplace inbox rows into the local thread store.
 *
 * @param {import("../orchestrator")} ctx
 * @param {any} bot
 * @param {import("../../types").Account} account
 * @returns {Promise<void>}
 */
async function syncChatThreadList(ctx, bot, account) {
  try {
    const rows = await collectResolvedInboxRows(bot.page, 15);
    for (const r of rows) {
      try {
        DataService.upsertThread({
          accountId: account.id,
          buyer: r.buyer,
          topic: r.topic,
          href: normalizeThreadUrl(r.href) || "",
          lastMessage: r.line,
        });
      } catch (error) {
        ctx.logger.warn(`[${account.id}] Gagal menyimpan thread: ${error.message}`);
      }
    }
  } catch (error) {
    ctx.logger.warn(`[${account.id}] Sinkronisasi thread gagal: ${error.message}`);
  }
}

/**
 * Check and reply to inbox messages for a single account session.
 *
 * @param {import("../orchestrator")} ctx
 * @param {any} bot
 * @param {import("../../types").Account} account
 * @returns {Promise<void>}
 */
async function runSingleAccountChat(ctx, bot, account) {
  const displayName = account.fbName || account.name;
  ctx.logger.info(`[${displayName}] Memeriksa inbox...`);
  try {
    const res = await bot.replyToChats({
      pin: account.e2ee_pin,
      accountId: account.id,
      fbName: account.fbName,
    });
    if (res?.uncertain || res?.blocked || res?.success === false) ctx.stopped = true;
    for (const t of (res && res.threads) || []) {
      if (!["submitted", "unverified", "failed"].includes(t.status)) continue;
      try {
        DataService.recordAutomationEvent({
          actionType: "chat_reply",
          runId: ctx.runId,
          mode: "chat",
          accountId: account.id,
          result: t.status === "submitted" ? "success" : "failed",
          message: `${t.status}: ${t.buyer}: ${t.reply || t.reason || ""}`.slice(0, 200),
          metadata: { buyer: t.buyer, status: t.status, deliveryVerified: false },
        });
      } catch (_e) {}
    }
  } catch (e) {
    ctx.logger.error(`Error saat cek chat akun ${displayName}:`, e);
  }
}

/**
 * Run continuous chat sync, reply, and silent-thread follow-up loop across linked accounts.
 *
 * @param {import("../orchestrator")} ctx
 * @param {import("../../types").Account[]} linkedAccounts
 * @returns {Promise<void>}
 */
async function runChatMode(ctx, linkedAccounts) {
  const pool = new Map();
  try {
    let cycles = 0;
    while (!ctx.stopped) {
      for (const account of linkedAccounts) {
        if (ctx.stopped) break;
        const displayName = account.fbName || account.name;
        try {
          const bot = await ctx._getPooledBot(pool, account);
          ctx.logger.info(`[${displayName}] Memeriksa inbox...`);
          await ctx._syncChatThreadList(bot, account);
          const replyResult = await bot.replyToChats({
            pin: account.e2ee_pin,
            accountId: account.id,
            fbName: account.fbName,
          });
          if (replyResult?.uncertain || replyResult?.blocked || replyResult?.success === false) {
            ctx.logger.warn(
              `[${displayName}] Hasil chat ambigu atau reservasi sudah ada; proses akun dihentikan.`,
            );
            ctx.stopped = true;
            break;
          }
          // Follow-up sunyi 2 hari, maks 2 per thread
          try {
            const cands = DataService.getFollowupCandidates(account.id, 2, 2);
            if (cands.length > 0) {
              ctx.logger.info(`[${displayName}] Follow-up ${cands.length} thread sunyi...`);
              const results = await bot.followUpThreads(account, cands, {
                pin: account.e2ee_pin,
              });
              for (const r of results) {
                if (r.status !== "submitted" || !r.key) continue;
                try {
                  DataService.bumpFollowup(r.key);
                } catch (err) {
                  ctx.logger.warn(
                    `[${displayName}] Gagal bumpFollowup untuk ${r.key}: ${err?.message || err}`,
                  );
                }
                try {
                  DataService.recordAutomationEvent({
                    actionType: "chat_followup",
                    runId: ctx.runId,
                    mode: "chat",
                    accountId: account.id,
                    result: "success",
                    message: `Submit follow-up diamati (belum terverifikasi): ${r.buyer}`,
                    metadata: { status: "submitted", deliveryVerified: Boolean(r.deliveryVerified) },
                  });
                } catch (err) {
                  ctx.logger.warn(
                    `[${displayName}] Gagal mencatat event chat_followup: ${err?.message || err}`,
                  );
                }
              }
              if (
                results.some(
                  (result) =>
                    result.status === "unverified" ||
                    (result.status === "submitted" && result.deliveryVerified !== true),
                )
              ) {
                ctx.logger.warn(
                  `[${displayName}] Hasil follow-up ambigu atau belum terverifikasi; proses dihentikan.`,
                );
                ctx.stopped = true;
                break;
              }
            }
          } catch (e) {
            ctx.logger.warn(`Follow-up skip ${displayName}: ${e.message}`);
          }
        } catch (e) {
          ctx.logger.error(`Error saat cek chat akun ${displayName}:`, e);
          pool.delete(String(account.id));
        }
      }
      if (ctx.stopped) break;
      cycles++;
      if (ctx.chatCycles > 0 && cycles >= ctx.chatCycles) {
        ctx.logger.info(`Chat stop: batas ${ctx.chatCycles} siklus tercapai.`);
        break;
      }
      ctx.logger.info(
        `Semua akun selesai diperiksa. Ulang dalam ${Math.round(ctx.chatIntervalMs / 1000)} detik...`,
      );
      await ctx._sleepInterruptible(ctx.chatIntervalMs);
    }
  } finally {
    await ctx._closePool(pool);
  }
}

module.exports = {
  syncChatThreadList,
  runSingleAccountChat,
  runChatMode,
};
