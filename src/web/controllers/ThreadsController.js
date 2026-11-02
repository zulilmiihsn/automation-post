const DataService = require("../services/dataService");
const QueueService = require("../services/queueService");

class ThreadsController {
	static async listAccounts(_req, res) {
		try {
			return res.json(await DataService.getThreadsAccounts());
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
			return res.status(409).json({ error: "Hentikan proses Threads yang sedang berjalan sebelum menghapus akun." });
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
			return res.status(409).json({ error: "Masih ada proses yang berjalan. Tunggu sampai selesai." });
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
				return res.status(409).json({ error: "Login Threads sedang berjalan. Jangan klik berulang." });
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
