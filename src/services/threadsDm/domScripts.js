const { THREADS_DM_ACTIVE_GRID_JS } = require("./scripts/activeGrid");
const { THREADS_DM_INBOX_JS } = require("./scripts/inbox");
const { THREADS_DM_MESSAGES_JS } = require("./scripts/messages");
const { THREADS_DM_SCROLL_BOTTOM_JS } = require("./scripts/scroll");
const {
  THREADS_DM_CLICK_ACCEPT_JS,
  THREADS_DM_FIND_ACCEPT_JS,
  THREADS_DM_FIND_TO_SEARCH_INPUT_JS,
  THREADS_DM_HEADER_JS,
  buildRecipientVerifierScript,
} = require("./scripts/header");

module.exports = {
  THREADS_DM_ACTIVE_GRID_JS,
  THREADS_DM_CLICK_ACCEPT_JS,
  THREADS_DM_FIND_ACCEPT_JS,
  THREADS_DM_FIND_TO_SEARCH_INPUT_JS,
  THREADS_DM_HEADER_JS,
  THREADS_DM_INBOX_JS,
  THREADS_DM_MESSAGES_JS,
  THREADS_DM_SCROLL_BOTTOM_JS,
  buildRecipientVerifierScript,
};
