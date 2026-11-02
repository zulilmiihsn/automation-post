const fs = require("fs-extra");
const path = require("node:path");
const { db } = require("./database");
const { rootDir, threadsProfilesDir } = require("./storagePaths");

const POST_STATUSES = new Set(["posting", "published", "unverified", "failed", "skipped"]);

function parseThreadsAccount(row) {
	if (!row) return null;
	return {
		...row,
		linked: !!row.linked,
		is_active: !!row.is_active,
	};
}

function nextThreadsAccountId() {
	const ids = db.prepare("SELECT id FROM threads_accounts").all().map((row) => row.id);
	if (fs.existsSync(threadsProfilesDir)) {
		ids.push(...fs.readdirSync(threadsProfilesDir, { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.map((entry) => entry.name));
	}
	const maxNumber = [...new Set(ids)].reduce((max, id) => {
		const match = String(id).match(/^threads_(\d+)$/);
		return match ? Math.max(max, Number(match[1])) : max;
	}, 0);
	return `threads_${maxNumber + 1}`;
}

function getThreadsAccounts() {
	return db.prepare("SELECT * FROM threads_accounts ORDER BY id ASC").all().map(parseThreadsAccount);
}

function getThreadsAccount(id) {
	return parseThreadsAccount(db.prepare("SELECT * FROM threads_accounts WHERE id = ?").get(String(id)));
}

function addThreadsAccount(name) {
	const id = nextThreadsAccountId();
	const profile = `profiles/threads_accounts/${id}`;
	const safeName = String(name || id).trim().slice(0, 100) || id;
	db.prepare(`
		INSERT INTO threads_accounts (id, name, profile, linked, is_active)
		VALUES (?, ?, ?, 0, 1)
	`).run(id, safeName, profile);
	return getThreadsAccount(id);
}

function updateThreadsAccount(id, updateFn) {
	const row = db.prepare("SELECT * FROM threads_accounts WHERE id = ?").get(String(id));
	if (!row) return false;
	const account = parseThreadsAccount(row);
	updateFn(account);
	db.prepare(`
		UPDATE threads_accounts
		SET name = ?, profile = ?, username = ?, linked = ?, is_active = ?, last_error = ?
		WHERE id = ?
	`).run(
		String(account.name || row.name).slice(0, 100),
		account.profile || row.profile,
		account.username || null,
		account.linked ? 1 : 0,
		account.is_active ? 1 : 0,
		account.last_error ? String(account.last_error).slice(0, 1000) : null,
		String(id),
	);
	return true;
}

function markThreadsAccountLogin(id, { username = null } = {}) {
	db.prepare(`
		UPDATE threads_accounts
		SET linked = 1, username = COALESCE(?, username), last_login_at = CURRENT_TIMESTAMP, last_error = NULL
		WHERE id = ?
	`).run(username ? String(username).slice(0, 100) : null, String(id));
	return true;
}

function markThreadsAccountError(id, error) {
	db.prepare(`
		UPDATE threads_accounts
		SET last_error = ?
		WHERE id = ?
	`).run(String(error || "Login gagal").slice(0, 1000), String(id));
	return true;
}

async function deleteThreadsAccount(id) {
	const row = db.prepare("SELECT profile FROM threads_accounts WHERE id = ?").get(String(id));
	if (row?.profile) {
		const profilePath = path.resolve(rootDir, row.profile);
		const profilesRoot = path.resolve(rootDir, "profiles");
		if (profilePath.startsWith(`${profilesRoot}${path.sep}`) && await fs.pathExists(profilePath)) {
			await fs.remove(profilePath);
		}
	}
	db.prepare("DELETE FROM threads_accounts WHERE id = ?").run(String(id));
	return true;
}

function clampLimit(value, fallback = 50) {
	const number = Number(value);
	if (!Number.isFinite(number)) return fallback;
	return Math.min(Math.max(Math.trunc(number), 1), 200);
}

function recordThreadsAttempt({ accountId, listingId = null, text, imagePath = null }) {
	const result = db.prepare(`
		INSERT INTO threads_posts (account_id, listing_id, text, image_path, status)
		VALUES (?, ?, ?, ?, 'posting')
	`).run(
		String(accountId),
		listingId == null ? null : Number(listingId),
		String(text || "").slice(0, 2000),
		imagePath ? String(imagePath).slice(0, 1000) : null,
	);
	return Number(result.lastInsertRowid);
}

function markThreadsPost(id, { status = "published", postUrl = null, error = null } = {}) {
	const safeStatus = POST_STATUSES.has(status) ? status : "failed";
	db.prepare(`
		UPDATE threads_posts
		SET status = ?, post_url = ?, error = ?, posted_at = CURRENT_TIMESTAMP
		WHERE id = ?
	`).run(safeStatus, postUrl ? String(postUrl).slice(0, 1000) : null, error ? String(error).slice(0, 1000) : null, Number(id));
	return true;
}

function markThreadsPostFailed(id, error) {
	return markThreadsPost(id, { status: "failed", error });
}

function wasRecentlyPosted(accountId, listingId, days = 7) {
	if (listingId == null) return false;
	const safeDays = Math.max(1, Math.min(90, Number(days) || 7));
	const row = db.prepare(`
		SELECT 1 AS found
		FROM threads_posts
		WHERE account_id = ?
			AND listing_id = ?
			AND status = 'published'
			AND posted_at >= datetime('now', ?)
		LIMIT 1
	`).get(String(accountId), Number(listingId), `-${safeDays} days`);
	return Boolean(row);
}

function listThreadsPosts({ accountId = null, limit = 50 } = {}) {
	const safeLimit = clampLimit(limit);
	if (accountId) {
		return db.prepare(`
			SELECT * FROM threads_posts
			WHERE account_id = ?
			ORDER BY id DESC LIMIT ?
		`).all(String(accountId), safeLimit);
	}
	return db.prepare("SELECT * FROM threads_posts ORDER BY id DESC LIMIT ?").all(safeLimit);
}

module.exports = {
	POST_STATUSES,
	addThreadsAccount,
	deleteThreadsAccount,
	getThreadsAccount,
	getThreadsAccounts,
	listThreadsPosts,
	markThreadsAccountError,
	markThreadsAccountLogin,
	markThreadsPost,
	markThreadsPostFailed,
	recordThreadsAttempt,
	updateThreadsAccount,
	wasRecentlyPosted,
};
