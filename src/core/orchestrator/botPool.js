// @ts-check
const path = require("node:path");
const FacebookBot = require("../bot");

/**
 * Get an active pooled FacebookBot for an account, or launch a fresh instance.
 *
 * @param {import("../orchestrator")} ctx
 * @param {Map<string, any>} pool
 * @param {import("../../types").Account} account
 * @returns {Promise<any>}
 */
async function getPooledBot(ctx, pool, account) {
  const key = String(account.id);
  let bot = pool.get(key);
  if (bot && bot.page && !bot.page.isClosed?.()) return bot;
  if (bot) {
    try {
      await bot.close();
    } catch (_e) {}
    ctx.activeBots.delete(bot);
    pool.delete(key);
  }
  const displayName = account.fbName || account.name;
  bot = new FacebookBot({
    accountName: displayName,
    userDataDir: path.isAbsolute(account.profile)
      ? account.profile
      : path.join(process.cwd(), account.profile),
  });
  ctx.activeBots.add(bot);
  await bot.init();
  pool.set(key, bot);
  return bot;
}

/**
 * Close all bots held by a pool and remove them from active tracking.
 *
 * @param {import("../orchestrator")} ctx
 * @param {Map<string, any>} pool
 * @returns {Promise<void>}
 */
async function closePool(ctx, pool) {
  for (const bot of pool.values()) {
    try {
      ctx.activeBots.delete(bot);
      await bot.close();
    } catch (_e) {}
  }
  pool.clear();
}

module.exports = { getPooledBot, closePool };
