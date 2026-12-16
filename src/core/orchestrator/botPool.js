// @ts-check
const path = require("node:path");
const FacebookBot = require("../bot");

/**
 * Single-browser pool: returns the active FacebookBot for `account` if already
 * open, otherwise closes any other open pooled browser first before launching
 * a fresh instance (enforces global single-browser invariant).
 *
 * @param {import("../orchestrator")} ctx
 * @param {Map<string, any>} pool
 * @param {import("../../types").Account} account
 * @returns {Promise<any>}
 */
async function getPooledBot(ctx, pool, account) {
  const key = String(account.id);
  for (const [otherKey, otherBot] of Array.from(pool.entries())) {
    if (otherKey === key) continue;
    try {
      await Promise.resolve(otherBot.close?.()).catch(() => {});
    } catch (_e) {}
    ctx?.activeBots?.delete(otherBot);
    pool.delete(otherKey);
  }

  let bot = pool.get(key);
  if (bot && bot.page && !bot.page.isClosed?.()) return bot;
  if (bot) {
    await evictPooledBot(ctx, pool, key);
  }
  const displayName = account.fbName || account.name;
  bot = new FacebookBot({
    accountName: displayName,
    userDataDir: path.isAbsolute(account.profile)
      ? account.profile
      : path.join(process.cwd(), account.profile),
  });
  ctx.activeBots.add(bot);
  try {
    await bot.init();
  } catch (err) {
    ctx.activeBots.delete(bot);
    pool.delete(key);
    try {
      await bot.close?.();
    } catch (_err) {}
    throw err;
  }
  pool.set(key, bot);
  return bot;
}

/**
 * Close and remove a single bot from the pool and active tracking.
 *
 * @param {import("../orchestrator") | null | undefined} ctx
 * @param {Map<string, any>} pool
 * @param {string | number} accountId
 * @returns {Promise<void>}
 */
async function evictPooledBot(ctx, pool, accountId) {
  const key = String(accountId);
  const bot = pool.get(key);
  if (bot) {
    try {
      await Promise.resolve(bot.close?.()).catch(() => {});
    } catch (_e) {}
    ctx?.activeBots?.delete(bot);
  }
  pool.delete(key);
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
      await Promise.resolve(bot.close?.()).catch(() => {});
    } catch (_e) {}
    ctx?.activeBots?.delete(bot);
  }
  pool.clear();
}

module.exports = { getPooledBot, evictPooledBot, closePool };
