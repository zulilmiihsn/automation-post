function ensureSchema(db) {
  db.exec(`
		CREATE TABLE IF NOT EXISTS accounts (
			id TEXT PRIMARY KEY, name TEXT NOT NULL, profile TEXT NOT NULL,
			fbName TEXT, fbPic TEXT, targetGroups TEXT DEFAULT '[]',
			linked INTEGER DEFAULT 0, isActive INTEGER DEFAULT 1, e2ee_pin TEXT DEFAULT ''
		);
		CREATE TABLE IF NOT EXISTS listings (
			id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, price INTEGER DEFAULT 0,
			description TEXT, category TEXT, condition TEXT, availability TEXT, location TEXT,
			tags TEXT, sku TEXT, targetGroup TEXT DEFAULT 'berau', maxGroups INTEGER DEFAULT 20,
			status TEXT DEFAULT 'pending', last_posted DATETIME, isActive INTEGER DEFAULT 1,
			photoDir TEXT, photos TEXT DEFAULT '[]', attributes TEXT DEFAULT '{}',
			createdAt DATETIME DEFAULT CURRENT_TIMESTAMP, autoFeed INTEGER DEFAULT 1,
			postMarketplace INTEGER DEFAULT 1, existingPostUrl TEXT, photoUsage TEXT DEFAULT '{}'
		);
		CREATE INDEX IF NOT EXISTS idx_listings_active ON listings(isActive);
		CREATE INDEX IF NOT EXISTS idx_accounts_linked ON accounts(linked);
		CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT);
		CREATE TABLE IF NOT EXISTS bot_logs (
			id INTEGER PRIMARY KEY AUTOINCREMENT, mode TEXT DEFAULT 'all', level TEXT DEFAULT 'info',
			context TEXT DEFAULT 'SYSTEM', message TEXT NOT NULL,
			timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE INDEX IF NOT EXISTS idx_bot_logs_timestamp ON bot_logs(timestamp);
		CREATE INDEX IF NOT EXISTS idx_bot_logs_mode ON bot_logs(mode);
		CREATE INDEX IF NOT EXISTS idx_bot_logs_level ON bot_logs(level);
		CREATE TABLE IF NOT EXISTS health_events (
			id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, type TEXT NOT NULL,
			message TEXT, severity TEXT DEFAULT 'info', timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE INDEX IF NOT EXISTS idx_health_timestamp ON health_events(timestamp);
		CREATE TABLE IF NOT EXISTS action_budget (
			account_id TEXT NOT NULL, action_type TEXT NOT NULL, date TEXT NOT NULL,
			count INTEGER DEFAULT 0, PRIMARY KEY (account_id, action_type, date)
		);
		CREATE TABLE IF NOT EXISTS agent_interactions (
			post_key TEXT PRIMARY KEY, author TEXT, post_text TEXT, should_like INTEGER,
			should_comment INTEGER, comment_text TEXT, reason TEXT,
			timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE TABLE IF NOT EXISTS agent_replies (
			reply_key TEXT PRIMARY KEY, post_key TEXT, comment_author TEXT, comment_text TEXT,
			should_reply INTEGER, reply_text TEXT, reason TEXT,
			timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE TABLE IF NOT EXISTS user_memories (
			username TEXT PRIMARY KEY, notes TEXT, interaction_count INTEGER DEFAULT 1,
			last_interaction DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE TABLE IF NOT EXISTS automation_schedules (
			id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, cron_expr TEXT NOT NULL,
			mode TEXT DEFAULT 'all', account_id TEXT, enabled INTEGER DEFAULT 1,
			last_run DATETIME, last_status TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE TABLE IF NOT EXISTS threads_schedules (
			id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL,
			listing_id INTEGER NOT NULL, topic TEXT NOT NULL DEFAULT '', expected_hash TEXT NOT NULL,
			scheduled_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'scheduled',
			attempt_id INTEGER, error TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
			updated_at TEXT DEFAULT CURRENT_TIMESTAMP
		);
		CREATE INDEX IF NOT EXISTS idx_threads_schedules_due ON threads_schedules(status, scheduled_at);
		CREATE TABLE IF NOT EXISTS app_groups (
			id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE TABLE IF NOT EXISTS app_group_accounts (
			group_id INTEGER NOT NULL, account_id TEXT NOT NULL,
			PRIMARY KEY (group_id, account_id),
			FOREIGN KEY (group_id) REFERENCES app_groups(id) ON DELETE CASCADE,
			FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
		);
		CREATE INDEX IF NOT EXISTS idx_group_acc_group ON app_group_accounts(group_id);
		CREATE INDEX IF NOT EXISTS idx_group_acc_acc ON app_group_accounts(account_id);
		CREATE TABLE IF NOT EXISTS app_group_listings (
			group_id INTEGER NOT NULL, listing_id INTEGER NOT NULL,
			PRIMARY KEY (group_id, listing_id),
			FOREIGN KEY (group_id) REFERENCES app_groups(id) ON DELETE CASCADE,
			FOREIGN KEY (listing_id) REFERENCES listings(id) ON DELETE CASCADE
		);
		CREATE INDEX IF NOT EXISTS idx_group_list_group ON app_group_listings(group_id);
		CREATE INDEX IF NOT EXISTS idx_group_list_list ON app_group_listings(listing_id);
		CREATE TABLE IF NOT EXISTS marketplace_renewals (
			account_id TEXT NOT NULL, listing_key TEXT NOT NULL, title TEXT NOT NULL,
			renewed_at DATETIME DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (account_id, listing_key)
		);
		CREATE INDEX IF NOT EXISTS idx_marketplace_renewals_time ON marketplace_renewals(account_id, renewed_at);
		CREATE TABLE IF NOT EXISTS viral_master_pending (
			listing_id INTEGER PRIMARY KEY, account_id TEXT NOT NULL,
			resolved_url TEXT, started_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE TABLE IF NOT EXISTS viral_share_attempts (
			account_id TEXT NOT NULL, post_key TEXT NOT NULL, group_id TEXT NOT NULL,
			group_name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'unverified',
			started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			PRIMARY KEY (account_id, post_key, group_id)
		);
		CREATE TABLE IF NOT EXISTS comment_attempts (
			target_key TEXT NOT NULL, listing_id INTEGER NOT NULL, account_id TEXT NOT NULL,
			status TEXT NOT NULL DEFAULT 'unverified', started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			PRIMARY KEY (target_key, listing_id)
		);
		CREATE TABLE IF NOT EXISTS marketplace_renewal_pending (
			account_id TEXT NOT NULL, listing_key TEXT NOT NULL, title TEXT NOT NULL,
			price_text TEXT NOT NULL, started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			PRIMARY KEY (account_id, listing_key)
		);
		CREATE TABLE IF NOT EXISTS notifications (
			id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, title TEXT NOT NULL,
			message TEXT, read INTEGER DEFAULT 0, data TEXT DEFAULT '{}',
			timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE INDEX IF NOT EXISTS idx_notifications_read ON notifications(read);
		CREATE TABLE IF NOT EXISTS daily_reports (
			id INTEGER PRIMARY KEY AUTOINCREMENT, report_date TEXT NOT NULL UNIQUE,
			posts_created INTEGER DEFAULT 0, shares_made INTEGER DEFAULT 0,
			comments_made INTEGER DEFAULT 0, likes_given INTEGER DEFAULT 0,
			chats_replied INTEGER DEFAULT 0, errors_count INTEGER DEFAULT 0,
			summary TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE TABLE IF NOT EXISTS deleted_listings (
			trash_id INTEGER PRIMARY KEY AUTOINCREMENT, original_id INTEGER,
			data TEXT NOT NULL, deleted_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE INDEX IF NOT EXISTS idx_deleted_at ON deleted_listings(deleted_at);
		CREATE TABLE IF NOT EXISTS automation_events (
			id INTEGER PRIMARY KEY AUTOINCREMENT, action_type TEXT NOT NULL,
			run_id TEXT, mode TEXT NOT NULL DEFAULT 'all', account_id TEXT, listing_id INTEGER,
			result TEXT NOT NULL CHECK (result IN ('success', 'failed', 'submitted', 'unverified')),
			message TEXT, metadata TEXT NOT NULL DEFAULT '{}',
			occurred_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
		);
		CREATE INDEX IF NOT EXISTS idx_automation_events_time ON automation_events(occurred_at);
		CREATE INDEX IF NOT EXISTS idx_automation_events_action_time ON automation_events(action_type, occurred_at);
		CREATE INDEX IF NOT EXISTS idx_automation_events_account_time ON automation_events(account_id, occurred_at);
		CREATE TABLE IF NOT EXISTS chat_reply_attempts (
			account_id TEXT NOT NULL, thread_url TEXT NOT NULL, incoming_hash TEXT NOT NULL,
			status TEXT NOT NULL DEFAULT 'unverified', started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			PRIMARY KEY (account_id, thread_url, incoming_hash)
		);
		CREATE TABLE IF NOT EXISTS chat_threads (
			key TEXT PRIMARY KEY, account_id TEXT NOT NULL, buyer TEXT NOT NULL,
			topic TEXT DEFAULT '', href TEXT DEFAULT '', last_message TEXT DEFAULT '',
			unread INTEGER DEFAULT 0, status TEXT DEFAULT 'open',
			updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE INDEX IF NOT EXISTS idx_chat_threads_account ON chat_threads(account_id, updated_at);
		CREATE TABLE IF NOT EXISTS chat_messages (
			id INTEGER PRIMARY KEY AUTOINCREMENT, thread_key TEXT NOT NULL,
			sender TEXT NOT NULL, text TEXT NOT NULL, sent_at TEXT,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE INDEX IF NOT EXISTS idx_chat_messages_thread ON chat_messages(thread_key, id);
		CREATE TABLE IF NOT EXISTS chat_drafts (
			id INTEGER PRIMARY KEY AUTOINCREMENT, thread_key TEXT NOT NULL,
			draft TEXT NOT NULL, status TEXT DEFAULT 'pending',
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE INDEX IF NOT EXISTS idx_chat_drafts_thread ON chat_drafts(thread_key, status);
		CREATE TABLE IF NOT EXISTS threads_accounts (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			profile TEXT NOT NULL,
			username TEXT,
			avatar_url TEXT,
			linked INTEGER DEFAULT 0,
			is_active INTEGER DEFAULT 1,
			last_login_at DATETIME,
			last_error TEXT,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE TABLE IF NOT EXISTS threads_posts (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			account_id TEXT NOT NULL,
			listing_id INTEGER,
			text TEXT NOT NULL,
			image_path TEXT,
			status TEXT NOT NULL DEFAULT 'posting',
			post_url TEXT,
			error TEXT,
			attempted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			posted_at DATETIME
		);
		CREATE INDEX IF NOT EXISTS idx_threads_posts_account ON threads_posts(account_id, attempted_at);
		CREATE INDEX IF NOT EXISTS idx_threads_posts_listing ON threads_posts(account_id, listing_id, status);
		CREATE TABLE IF NOT EXISTS threads_replies (
			id INTEGER PRIMARY KEY AUTOINCREMENT, post_id INTEGER NOT NULL,
			reply_url TEXT NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL,
			published_at TEXT, handled INTEGER NOT NULL DEFAULT 0,
			first_seen TEXT DEFAULT CURRENT_TIMESTAMP, last_seen TEXT DEFAULT CURRENT_TIMESTAMP,
			UNIQUE(post_id, reply_url), FOREIGN KEY(post_id) REFERENCES threads_posts(id)
		);
		CREATE INDEX IF NOT EXISTS idx_threads_replies_post ON threads_replies(post_id, handled);
		CREATE TABLE IF NOT EXISTS threads_searches (
			id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL, query TEXT NOT NULL,
			source TEXT NOT NULL DEFAULT 'search', target_type TEXT NOT NULL DEFAULT 'home', target TEXT NOT NULL DEFAULT '', stop_requested INTEGER NOT NULL DEFAULT 0, engine TEXT NOT NULL DEFAULT 'api',
			status TEXT NOT NULL DEFAULT 'queued', error TEXT, message TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
			finished_at TEXT
		);
		CREATE TABLE IF NOT EXISTS threads_search_results (
			id INTEGER PRIMARY KEY AUTOINCREMENT, search_id INTEGER NOT NULL, post_url TEXT NOT NULL,
			author TEXT NOT NULL, body TEXT NOT NULL, published_at TEXT NOT NULL,
			ocr_status TEXT, ocr_text TEXT, kind TEXT, branch_key TEXT, origin_url TEXT, source_step INTEGER, has_image INTEGER,
			UNIQUE(search_id, post_url), FOREIGN KEY(search_id) REFERENCES threads_searches(id)
		);
		CREATE INDEX IF NOT EXISTS idx_threads_search_results_search ON threads_search_results(search_id);
		CREATE TABLE IF NOT EXISTS threads_interactions (
			id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL, post_url TEXT NOT NULL,
			action TEXT NOT NULL CHECK(action IN ('like','comment','repost')), comment_text TEXT NOT NULL DEFAULT '',
			status TEXT NOT NULL CHECK(status IN ('queued','running','unverified','verified','failed')),
			error TEXT, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, finished_at DATETIME
		);
		CREATE UNIQUE INDEX IF NOT EXISTS idx_threads_interactions_pending ON threads_interactions(account_id,post_url,action)
			WHERE status IN ('queued','running','unverified');
		CREATE TABLE IF NOT EXISTS threads_agent_steps (
			id INTEGER PRIMARY KEY AUTOINCREMENT, search_id INTEGER NOT NULL, step_no INTEGER NOT NULL,
			action TEXT NOT NULL, target TEXT NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL,
			message TEXT, count INTEGER, UNIQUE(search_id, step_no),
			FOREIGN KEY(search_id) REFERENCES threads_searches(id)
		);
		CREATE TABLE IF NOT EXISTS threads_agent_findings (
			id INTEGER PRIMARY KEY AUTOINCREMENT, search_id INTEGER NOT NULL, post_url TEXT NOT NULL,
			reason TEXT NOT NULL, UNIQUE(search_id, post_url),
			FOREIGN KEY(search_id) REFERENCES threads_searches(id)
		);
		CREATE TABLE IF NOT EXISTS threads_reply_scans (
			post_id INTEGER PRIMARY KEY, checked_at TEXT DEFAULT CURRENT_TIMESTAMP,
			status TEXT NOT NULL, message TEXT,
			FOREIGN KEY(post_id) REFERENCES threads_posts(id)
		);
		CREATE TABLE IF NOT EXISTS threads_dm_attempts (
			account_id TEXT NOT NULL, thread_url TEXT NOT NULL, incoming_hash TEXT NOT NULL,
			status TEXT NOT NULL DEFAULT 'unverified', started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			PRIMARY KEY (account_id, thread_url, incoming_hash)
		);
		CREATE TABLE IF NOT EXISTS threads_dm_threads (
			key TEXT PRIMARY KEY, account_id TEXT NOT NULL, username TEXT NOT NULL,
			href TEXT NOT NULL, last_message TEXT DEFAULT '',
			last_direction TEXT DEFAULT '', last_verified INTEGER DEFAULT 0,
			followup_count INTEGER DEFAULT 0, followup_at DATETIME,
			followup_skip_at DATETIME,
			last_activity_at DATETIME,
			status TEXT DEFAULT 'open',
			source TEXT NOT NULL DEFAULT 'inbox',
			updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE INDEX IF NOT EXISTS idx_threads_dm_threads_account ON threads_dm_threads(account_id, updated_at);
		CREATE TABLE IF NOT EXISTS threads_dm_messages (
			id INTEGER PRIMARY KEY AUTOINCREMENT, thread_key TEXT NOT NULL,
			sender TEXT NOT NULL, text TEXT NOT NULL, message_id TEXT,
			direction_verified INTEGER DEFAULT 0, sent_at TEXT,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE INDEX IF NOT EXISTS idx_threads_dm_messages_thread ON threads_dm_messages(thread_key, id);
		CREATE TABLE IF NOT EXISTS instagram_accounts (
			id TEXT PRIMARY KEY, name TEXT NOT NULL, profile TEXT NOT NULL,
			account_type TEXT NOT NULL DEFAULT 'personal' CHECK (account_type IN ('personal','business')),
			username TEXT, avatar_url TEXT, linked INTEGER DEFAULT 0, is_active INTEGER DEFAULT 1,
			last_login_at DATETIME, last_error TEXT,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE TABLE IF NOT EXISTS instagram_posts (
			id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL,
			listing_id INTEGER, caption TEXT NOT NULL, image_path TEXT,
			status TEXT NOT NULL DEFAULT 'posting', post_url TEXT, error TEXT,
			attempted_at DATETIME DEFAULT CURRENT_TIMESTAMP, posted_at DATETIME
		);
		CREATE INDEX IF NOT EXISTS idx_instagram_posts_account ON instagram_posts(account_id, attempted_at);
		CREATE INDEX IF NOT EXISTS idx_instagram_posts_listing ON instagram_posts(account_id, listing_id, status);
		CREATE TABLE IF NOT EXISTS instagram_schedules (
			id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL,
			listing_id INTEGER NOT NULL, caption TEXT NOT NULL, expected_hash TEXT NOT NULL,
			scheduled_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'scheduled',
			post_id INTEGER, error TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
			updated_at TEXT DEFAULT CURRENT_TIMESTAMP
		);
		CREATE INDEX IF NOT EXISTS idx_instagram_schedules_due ON instagram_schedules(status, scheduled_at);
		CREATE TABLE IF NOT EXISTS instagram_dm_attempts (
			account_id TEXT NOT NULL, thread_url TEXT NOT NULL, incoming_hash TEXT NOT NULL,
			status TEXT NOT NULL DEFAULT 'unverified', started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			PRIMARY KEY (account_id, thread_url, incoming_hash)
		);
		CREATE TABLE IF NOT EXISTS instagram_threads (
			key TEXT PRIMARY KEY, account_id TEXT NOT NULL, buyer TEXT NOT NULL,
			topic TEXT DEFAULT '', href TEXT DEFAULT '', last_message TEXT DEFAULT '',
			followup_count INTEGER DEFAULT 0, followup_at DATETIME,
			unread INTEGER DEFAULT 0, status TEXT DEFAULT 'open',
			updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE INDEX IF NOT EXISTS idx_instagram_threads_account ON instagram_threads(account_id, updated_at);
		CREATE TABLE IF NOT EXISTS instagram_messages (
			id INTEGER PRIMARY KEY AUTOINCREMENT, thread_key TEXT NOT NULL,
			sender TEXT NOT NULL, text TEXT NOT NULL, message_id TEXT,
			direction_verified INTEGER DEFAULT 0, sent_at TEXT,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE INDEX IF NOT EXISTS idx_instagram_messages_thread ON instagram_messages(thread_key, id);
		CREATE TABLE IF NOT EXISTS instagram_metrics (
			id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL,
			post_id INTEGER, likes INTEGER DEFAULT 0, comments INTEGER DEFAULT 0,
			captured_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE INDEX IF NOT EXISTS idx_instagram_metrics_account ON instagram_metrics(account_id, captured_at);
		CREATE TABLE IF NOT EXISTS x_accounts (
			id TEXT PRIMARY KEY, name TEXT NOT NULL, profile TEXT NOT NULL,
			username TEXT, avatar_url TEXT, linked INTEGER DEFAULT 0, is_active INTEGER DEFAULT 1,
			last_login_at DATETIME, last_error TEXT,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE TABLE IF NOT EXISTS x_posts (
			id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL,
			listing_id INTEGER, text TEXT NOT NULL, image_path TEXT,
			status TEXT NOT NULL DEFAULT 'posting', post_url TEXT, error TEXT,
			attempted_at DATETIME DEFAULT CURRENT_TIMESTAMP, posted_at DATETIME
		);
		CREATE INDEX IF NOT EXISTS idx_x_posts_account ON x_posts(account_id, attempted_at);
		CREATE INDEX IF NOT EXISTS idx_x_posts_listing ON x_posts(account_id, listing_id, status);
		CREATE TABLE IF NOT EXISTS x_schedules (
			id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL,
			listing_id INTEGER NOT NULL, text TEXT NOT NULL, expected_hash TEXT NOT NULL,
			scheduled_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'scheduled',
			post_id INTEGER, error TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
			updated_at TEXT DEFAULT CURRENT_TIMESTAMP
		);
		CREATE INDEX IF NOT EXISTS idx_x_schedules_due ON x_schedules(status, scheduled_at);
		CREATE TABLE IF NOT EXISTS x_searches (
			id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL,
			query TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'running',
			result_count INTEGER DEFAULT 0, error TEXT,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP, finished_at DATETIME
		);
		CREATE INDEX IF NOT EXISTS idx_x_searches_account ON x_searches(account_id, id);
		CREATE TABLE IF NOT EXISTS x_search_results (
			id INTEGER PRIMARY KEY AUTOINCREMENT, search_id INTEGER NOT NULL,
			post_url TEXT NOT NULL, author TEXT NOT NULL, text TEXT NOT NULL,
			matched_keywords TEXT DEFAULT '', buyer_score INTEGER DEFAULT 0,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			UNIQUE(search_id, post_url), FOREIGN KEY(search_id) REFERENCES x_searches(id)
		);
		CREATE INDEX IF NOT EXISTS idx_x_search_results_search ON x_search_results(search_id, buyer_score DESC);
		CREATE TABLE IF NOT EXISTS x_reply_attempts (
			account_id TEXT NOT NULL, post_url TEXT NOT NULL, reply_hash TEXT NOT NULL,
			reply_text TEXT NOT NULL, reply_url TEXT, status TEXT NOT NULL DEFAULT 'unverified',
			error TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			PRIMARY KEY (account_id, post_url, reply_hash)
		);
		CREATE INDEX IF NOT EXISTS idx_x_reply_attempts_post ON x_reply_attempts(account_id, post_url, status);
		CREATE TABLE IF NOT EXISTS x_dm_attempts (
			account_id TEXT NOT NULL, thread_url TEXT NOT NULL, incoming_hash TEXT NOT NULL,
			status TEXT NOT NULL DEFAULT 'unverified', started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			PRIMARY KEY (account_id, thread_url, incoming_hash)
		);
		CREATE TABLE IF NOT EXISTS x_dm_threads (
			key TEXT PRIMARY KEY, account_id TEXT NOT NULL, username TEXT NOT NULL,
			href TEXT NOT NULL, last_message TEXT DEFAULT '',
			last_direction TEXT DEFAULT '', last_verified INTEGER DEFAULT 0,
			followup_count INTEGER DEFAULT 0, followup_at DATETIME,
			followup_skip_at DATETIME, last_activity_at DATETIME,
			status TEXT DEFAULT 'open', source TEXT NOT NULL DEFAULT 'inbox',
			updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE INDEX IF NOT EXISTS idx_x_dm_threads_account ON x_dm_threads(account_id, updated_at);
		CREATE TABLE IF NOT EXISTS x_dm_messages (
			id INTEGER PRIMARY KEY AUTOINCREMENT, thread_key TEXT NOT NULL,
			sender TEXT NOT NULL, text TEXT NOT NULL, message_id TEXT,
			direction_verified INTEGER DEFAULT 0, sent_at TEXT,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE INDEX IF NOT EXISTS idx_x_dm_messages_thread ON x_dm_messages(thread_key, id);
		CREATE TABLE IF NOT EXISTS automation_runs (
			run_id TEXT PRIMARY KEY,
			mode TEXT NOT NULL,
			status TEXT NOT NULL DEFAULT 'running',
			started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
			ended_at DATETIME,
			duration_ms INTEGER,
			accounts_count INTEGER NOT NULL DEFAULT 0,
			listings_count INTEGER NOT NULL DEFAULT 0,
			error_message TEXT
		);
		CREATE INDEX IF NOT EXISTS idx_automation_runs_started ON automation_runs(started_at);
		CREATE TABLE IF NOT EXISTS account_presets (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			targets_json TEXT NOT NULL DEFAULT '[]',
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE TABLE IF NOT EXISTS affiliate_items (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			url TEXT NOT NULL,
			program TEXT NOT NULL DEFAULT 'shopee',
			commission TEXT DEFAULT '',
			keywords TEXT DEFAULT '',
			talking_points TEXT DEFAULT '',
			disclosure TEXT DEFAULT '#ad',
			image_path TEXT,
			score INTEGER DEFAULT 0,
			status TEXT NOT NULL DEFAULT 'active',
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE TABLE IF NOT EXISTS content_bank_items (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			space TEXT NOT NULL DEFAULT 'growth' CHECK (space IN ('growth','affiliate')),
			title TEXT NOT NULL DEFAULT '',
			text TEXT NOT NULL,
			image_path TEXT,
			video_path TEXT,
			youtube_meta_json TEXT,
			affiliate_item_id INTEGER,
			pillar TEXT DEFAULT '',
			status TEXT NOT NULL DEFAULT 'draft',
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE TABLE IF NOT EXISTS content_bank_targets (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			item_id INTEGER NOT NULL,
			channel TEXT NOT NULL CHECK (channel IN ('threads','x','instagram','facebook','youtube')),
			account_id TEXT NOT NULL,
			scheduled_at TEXT,
			status TEXT NOT NULL DEFAULT 'draft',
			post_url TEXT,
			error TEXT,
			expected_hash TEXT NOT NULL,
			attempted_at DATETIME,
			posted_at DATETIME,
			updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			FOREIGN KEY(item_id) REFERENCES content_bank_items(id) ON DELETE CASCADE
		);
		CREATE TABLE IF NOT EXISTS youtube_accounts (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			channel_id TEXT,
			channel_title TEXT,
			handle TEXT,
			avatar_url TEXT,
			refresh_token TEXT,
			access_token TEXT,
			token_expires_at INTEGER,
			linked INTEGER DEFAULT 0,
			is_active INTEGER DEFAULT 1,
			last_login_at DATETIME,
			last_error TEXT,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE TABLE IF NOT EXISTS youtube_uploads (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			account_id TEXT NOT NULL,
			content_item_id INTEGER,
			video_id TEXT,
			video_url TEXT,
			title TEXT NOT NULL,
			description TEXT DEFAULT '',
			format TEXT NOT NULL DEFAULT 'video',
			privacy_status TEXT NOT NULL DEFAULT 'private',
			publish_at TEXT,
			video_path TEXT,
			thumbnail_path TEXT,
			status TEXT NOT NULL DEFAULT 'uploading',
			error TEXT,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			posted_at DATETIME
		);
		CREATE INDEX IF NOT EXISTS idx_youtube_uploads_account ON youtube_uploads(account_id, id DESC);
		CREATE INDEX IF NOT EXISTS idx_content_bank_items_space ON content_bank_items(space, updated_at);
		CREATE INDEX IF NOT EXISTS idx_content_bank_targets_item ON content_bank_targets(item_id);
		CREATE INDEX IF NOT EXISTS idx_content_bank_targets_due ON content_bank_targets(status, scheduled_at);
	`);
  const interactionColumns = db
    .prepare("PRAGMA table_info(threads_interactions)")
    .all()
    .map((column) => column.name);
  if (!interactionColumns.includes("reply_url"))
    db.exec("ALTER TABLE threads_interactions ADD COLUMN reply_url TEXT");
  if (!interactionColumns.includes("submitted_at"))
    db.exec("ALTER TABLE threads_interactions ADD COLUMN submitted_at TEXT");
  if (!interactionColumns.includes("account_username"))
    db.exec("ALTER TABLE threads_interactions ADD COLUMN account_username TEXT");
  if (!interactionColumns.includes("reply_baseline"))
    db.exec("ALTER TABLE threads_interactions ADD COLUMN reply_baseline TEXT");
  if (!interactionColumns.includes("check_status"))
    db.exec("ALTER TABLE threads_interactions ADD COLUMN check_status TEXT");
  if (!interactionColumns.includes("check_attempt"))
    db.exec("ALTER TABLE threads_interactions ADD COLUMN check_attempt INTEGER NOT NULL DEFAULT 0");
  if (!interactionColumns.includes("check_message"))
    db.exec("ALTER TABLE threads_interactions ADD COLUMN check_message TEXT");
  if (!interactionColumns.includes("checked_at"))
    db.exec("ALTER TABLE threads_interactions ADD COLUMN checked_at TEXT");
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_threads_interactions_history ON threads_interactions(account_id,id)",
  );
  const stepColumns = db
    .prepare("PRAGMA table_info(threads_agent_steps)")
    .all()
    .map((column) => column.name);
  if (!stepColumns.includes("interaction_id"))
    db.exec(
      "ALTER TABLE threads_agent_steps ADD COLUMN interaction_id INTEGER REFERENCES threads_interactions(id)",
    );
  const searchColumns = db
    .prepare("PRAGMA table_info(threads_searches)")
    .all()
    .map((column) => column.name);
  if (!searchColumns.includes("source"))
    db.exec("ALTER TABLE threads_searches ADD COLUMN source TEXT NOT NULL DEFAULT 'search'");
  if (!searchColumns.includes("target_type"))
    db.exec("ALTER TABLE threads_searches ADD COLUMN target_type TEXT NOT NULL DEFAULT 'home'");
  if (!searchColumns.includes("target"))
    db.exec("ALTER TABLE threads_searches ADD COLUMN target TEXT NOT NULL DEFAULT ''");
  if (!searchColumns.includes("stop_requested"))
    db.exec("ALTER TABLE threads_searches ADD COLUMN stop_requested INTEGER NOT NULL DEFAULT 0");
  if (!searchColumns.includes("engine"))
    db.exec("ALTER TABLE threads_searches ADD COLUMN engine TEXT NOT NULL DEFAULT 'api'");
  if (!searchColumns.includes("allow_interactions"))
    db.exec(
      "ALTER TABLE threads_searches ADD COLUMN allow_interactions INTEGER NOT NULL DEFAULT 0",
    );
  if (!searchColumns.includes("account_username"))
    db.exec("ALTER TABLE threads_searches ADD COLUMN account_username TEXT");
  const resultColumns = db
    .prepare("PRAGMA table_info(threads_search_results)")
    .all()
    .map((column) => column.name);
  if (!resultColumns.includes("ocr_status"))
    db.exec("ALTER TABLE threads_search_results ADD COLUMN ocr_status TEXT");
  if (!resultColumns.includes("ocr_text"))
    db.exec("ALTER TABLE threads_search_results ADD COLUMN ocr_text TEXT");
  if (!resultColumns.includes("kind"))
    db.exec("ALTER TABLE threads_search_results ADD COLUMN kind TEXT");
  if (!resultColumns.includes("branch_key"))
    db.exec("ALTER TABLE threads_search_results ADD COLUMN branch_key TEXT");
  if (!resultColumns.includes("origin_url"))
    db.exec("ALTER TABLE threads_search_results ADD COLUMN origin_url TEXT");
  if (!resultColumns.includes("source_step"))
    db.exec("ALTER TABLE threads_search_results ADD COLUMN source_step INTEGER");
  if (!resultColumns.includes("has_image"))
    db.exec("ALTER TABLE threads_search_results ADD COLUMN has_image INTEGER");
  const masterColumns = db
    .prepare("PRAGMA table_info(viral_master_pending)")
    .all()
    .map((column) => column.name);
  if (!masterColumns.includes("resolved_url"))
    db.exec("ALTER TABLE viral_master_pending ADD COLUMN resolved_url TEXT");
  try {
    const cols = db
      .prepare("PRAGMA table_info(chat_messages)")
      .all()
      .map((c) => c.name);
    if (!cols.includes("sent_at")) db.exec("ALTER TABLE chat_messages ADD COLUMN sent_at TEXT");
    const tcols = db
      .prepare("PRAGMA table_info(chat_threads)")
      .all()
      .map((c) => c.name);
    if (!tcols.includes("followup_count"))
      db.exec("ALTER TABLE chat_threads ADD COLUMN followup_count INTEGER DEFAULT 0");
    if (!tcols.includes("followup_at"))
      db.exec("ALTER TABLE chat_threads ADD COLUMN followup_at TEXT");
  } catch (_e) {}
  try {
    const dmThreadCols = db
      .prepare("PRAGMA table_info(threads_dm_threads)")
      .all()
      .map((c) => c.name);
    if (!dmThreadCols.includes("last_activity_at"))
      db.exec("ALTER TABLE threads_dm_threads ADD COLUMN last_activity_at DATETIME");
    if (!dmThreadCols.includes("source"))
      db.exec("ALTER TABLE threads_dm_threads ADD COLUMN source TEXT NOT NULL DEFAULT 'inbox'");
    if (!dmThreadCols.includes("followup_skip_at"))
      db.exec("ALTER TABLE threads_dm_threads ADD COLUMN followup_skip_at DATETIME");
    db.exec("UPDATE threads_dm_threads SET last_direction = 'out' WHERE last_direction = 'bot'");
    db.exec("UPDATE threads_dm_threads SET last_direction = 'in' WHERE last_direction = 'human'");
  } catch (_e) {}

  try {
    const cbItemCols = db
      .prepare("PRAGMA table_info(content_bank_items)")
      .all()
      .map((c) => c.name);
    if (!cbItemCols.includes("video_path")) {
      db.exec("ALTER TABLE content_bank_items ADD COLUMN video_path TEXT");
    }
    if (!cbItemCols.includes("youtube_meta_json")) {
      db.exec("ALTER TABLE content_bank_items ADD COLUMN youtube_meta_json TEXT");
    }

    const targetsSchema = db
      .prepare(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'content_bank_targets'",
      )
      .get();
    if (targetsSchema?.sql && !String(targetsSchema.sql).includes("'youtube'")) {
      db.pragma("foreign_keys = OFF");
      try {
        db.exec(`
          BEGIN IMMEDIATE;
          CREATE TABLE content_bank_targets_v2 (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            item_id INTEGER NOT NULL,
            channel TEXT NOT NULL CHECK (channel IN ('threads','x','instagram','facebook','youtube')),
            account_id TEXT NOT NULL,
            scheduled_at TEXT,
            status TEXT NOT NULL DEFAULT 'draft',
            post_url TEXT,
            error TEXT,
            expected_hash TEXT NOT NULL,
            attempted_at DATETIME,
            posted_at DATETIME,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(item_id) REFERENCES content_bank_items(id) ON DELETE CASCADE
          );
          INSERT INTO content_bank_targets_v2
            (id, item_id, channel, account_id, scheduled_at, status, post_url, error, expected_hash, attempted_at, posted_at, updated_at)
          SELECT id, item_id, channel, account_id, scheduled_at, status, post_url, error, expected_hash, attempted_at, posted_at, updated_at
          FROM content_bank_targets;
          DROP TABLE content_bank_targets;
          ALTER TABLE content_bank_targets_v2 RENAME TO content_bank_targets;
          CREATE INDEX IF NOT EXISTS idx_content_bank_targets_item ON content_bank_targets(item_id);
          CREATE INDEX IF NOT EXISTS idx_content_bank_targets_due ON content_bank_targets(status, scheduled_at);
          COMMIT;
        `);
      } catch (migErr) {
        try {
          db.exec("ROLLBACK;");
        } catch (_r) {}
        throw migErr;
      } finally {
        db.pragma("foreign_keys = ON");
      }
    }
  } catch (_e) {}
}

module.exports = { ensureSchema };
