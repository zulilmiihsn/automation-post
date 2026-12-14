const { serializeBrowserScript } = require("../../utils/browserScript");

const SELECTORS = {
  profileLink: '[data-testid="AppTabBar_Profile_Link"]',
  composer: '[data-testid="tweetTextarea_0"]',
  fileInput: 'input[data-testid="fileInput"]',
  tweetButton: '[data-testid="tweetButton"]',
  tweetButtonInline: '[data-testid="tweetButtonInline"]',
  tweetArticle: 'article[data-testid="tweet"]',
  toast: '[data-testid="toast"]',
};

// Browser DOM scripts serialized via serializeBrowserScript (ESLint-checked).
function detectXPageStateDom() {
  const bodyText = String(document.body?.innerText || "");
  const hasChallengeIframe = Boolean(
    document.querySelector(
      'iframe[src*="arkose"], iframe[src*="funcaptcha"], iframe[src*="turnstile"], iframe[src*="captcha"], #arkose',
    ),
  );
  const hasChallengeText =
    /verify\s+your\s+identity|your\s+account\s+has\s+been\s+locked|authenticate\s+your\s+account|are\s+you\s+a\s+robot|unusual\s+login\s+activity|konfirmasi\s+identitas|akun\s+anda\s+telah\s+dikunci/i.test(
      bodyText,
    );
  const hasLoginForm = Boolean(
    document.querySelector(
      'input[autocomplete="username"], input[name="text"][autocomplete="username"]',
    ),
  );
  return {
    challengeRequired: hasChallengeIframe || hasChallengeText,
    loginRequired:
      hasLoginForm && !document.querySelector('[data-testid="AppTabBar_Profile_Link"]'),
  };
}

function extractToastPostUrlDom() {
  const toast = document.querySelector('[data-testid="toast"]');
  if (!toast) return { hasToast: false, href: null, text: "" };
  const link = toast.querySelector('a[href*="/status/"]');
  return {
    hasToast: true,
    href: link ? link.getAttribute("href") : null,
    text: String(toast.textContent || "").trim(),
  };
}

function extractSearchTweetsDom() {
  const articles = /** @type {any[]} */ ([
    ...document.querySelectorAll('article[data-testid="tweet"]'),
  ]);
  const results = [];
  for (const article of articles) {
    const links = /** @type {any[]} */ ([...article.querySelectorAll('a[href*="/status/"]')]);
    let statusHref = "";
    for (const link of links) {
      const href = String(link.getAttribute("href") || "").trim();
      if (!/^\/[A-Za-z0-9_]{1,15}\/status\/\d+\/?$/.test(href)) continue;
      if (link.querySelector("time")) {
        statusHref = href;
        break;
      }
      if (!statusHref) statusHref = href;
    }
    if (!statusHref) continue;
    const textNode = article.querySelector('[data-testid="tweetText"]');
    const text = String(textNode ? textNode.innerText || textNode.textContent : "").trim();
    if (!text) continue;
    const match = statusHref.match(/^\/([A-Za-z0-9_]{1,15})\/status\/\d+\/?$/);
    const author = match ? match[1] : "";
    results.push({ href: statusHref, author, text: text.slice(0, 2000) });
  }
  return results;
}

const X_PAGE_STATE_JS = serializeBrowserScript("X_PAGE_STATE", detectXPageStateDom);
const X_EXTRACT_TOAST_POST_URL_JS = serializeBrowserScript(
  "X_EXTRACT_TOAST_POST_URL",
  extractToastPostUrlDom,
);
const X_SEARCH_TWEETS_JS = serializeBrowserScript("X_SEARCH_TWEETS", extractSearchTweetsDom);

module.exports = {
  SELECTORS,
  X_EXTRACT_TOAST_POST_URL_JS,
  X_PAGE_STATE_JS,
  X_SEARCH_TWEETS_JS,
};
