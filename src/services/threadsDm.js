const crypto = require("node:crypto");
const { isThreadsLoginUrl } = require("./threadsBrowser");

const MAX_MESSAGE_CHARS = 1000;
const THREADS_DM_BASE_URL = "https://www.threads.com/messages";
const THREADS_DM_NEW_URL = `${THREADS_DM_BASE_URL}/new`;

// Inbox rows are anchors to /messages/t/<id>; first line is the counterpart
// name, second line the latest preview. The nav "Messages" anchor points to
// the open thread too, so navigation elements are excluded. Each tab exposes
// its own empty placeholder so one tab's marker never resolves the other tab.
const THREADS_DM_INBOX_JS = `
(() => {
  /*THREADS_DM_INBOX*/
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const byHref = new Map();
  for (const anchor of document.querySelectorAll('a[href*="/messages/t/"]')) {
    if (!visible(anchor) || anchor.closest('nav')) continue;
    const href = anchor.getAttribute('href') || '';
    const lines = (anchor.innerText || '').split('\\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2 || lines[0] === 'Messages') continue;
    if (!byHref.has(href)) byHref.set(href, { href, username: lines[0], preview: lines[1] || '' });
  }
  const bodyText = document.body.innerText || '';
  return {
    rows: [...byHref.values()],
    emptyInbox: bodyText.includes('No messages yet'),
    emptyRequests: bodyText.includes('No message requests yet'),
  };
})()
`;

// Shared browser helper for locating the active right-pane conversation grid.
// Never selects hidden grids, nav/aside/dialog grids, or the left inbox list
// grid. When a visible composer exists, prefers the visible grid with the
// largest horizontal overlap with the composer rect (failing closed if none
// overlaps). Without a composer (e.g. pending message request), uses the single
// eligible grid or the rightmost grid in split-pane layouts.
const THREADS_DM_ACTIVE_GRID_JS = `
  const hasVisibleBox = (el) => {
    if (!el || typeof el.getBoundingClientRect !== 'function') return false;
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return false;
    if (typeof getComputedStyle === 'function') {
      const style = getComputedStyle(el);
      if (
        style &&
        (style.display === 'none' ||
          style.visibility === 'hidden' ||
          Number(style.opacity) === 0)
      ) {
        return false;
      }
    }
    return true;
  };
  const isGridEligible = (el) => {
    if (!hasVisibleBox(el)) return false;
    if (
      typeof el.closest === 'function' &&
      (el.closest('nav') ||
        el.closest('aside') ||
        el.closest('[role="dialog"]') ||
        el.closest('[role="alertdialog"]') ||
        el.closest('[aria-modal="true"]'))
    ) {
      return false;
    }
    const r = el.getBoundingClientRect();
    if (r.right <= 0 || r.bottom <= 0) return false;
    if (typeof window !== 'undefined') {
      if (window.innerWidth > 0 && r.left >= window.innerWidth) return false;
      if (window.innerHeight > 0 && r.top >= window.innerHeight) return false;
    }
    return true;
  };
  const isInboxListGrid = (candidate) => {
    if (!candidate || typeof candidate.querySelectorAll !== 'function') return false;
    for (const anchor of candidate.querySelectorAll('a[href*="/messages/t/"]')) {
      if (!hasVisibleBox(anchor)) continue;
      if (typeof anchor.closest === 'function' && anchor.closest('nav')) continue;
      const lines = (anchor.innerText || '')
        .split('\\n')
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length >= 2 && lines[0] !== 'Messages') return true;
    }
    return false;
  };
  const selectActiveGrid = () => {
    const composers = [
      ...document.querySelectorAll('div[contenteditable="true"][role="textbox"]'),
    ].filter(isGridEligible);
    const composer = composers[0] || null;
    const composerRect = composer ? composer.getBoundingClientRect() : null;
    const grids = [...document.querySelectorAll('[role="grid"]')].filter(
      (g) => isGridEligible(g) && !isInboxListGrid(g),
    );
    if (!grids.length) return { grid: null, composerRect };
    if (composerRect) {
      let bestGrid = null;
      let bestOverlap = 0;
      for (const candidate of grids) {
        const r = candidate.getBoundingClientRect();
        const overlap =
          Math.min(r.right, composerRect.right) - Math.max(r.left, composerRect.left);
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          bestGrid = candidate;
        }
      }
      return { grid: bestGrid, composerRect };
    }
    if (grids.length === 1) return { grid: grids[0], composerRect: null };
    const rightmost = grids.reduce((best, candidate) =>
      candidate.getBoundingClientRect().left > best.getBoundingClientRect().left
        ? candidate
        : best,
    );
    return { grid: rightmost, composerRect: null };
  };
`;

// Direction comes strictly from horizontal flex carriers (display flex or
// inline-flex with flexDirection row or row-reverse). Column-direction flex
// containers never create or override direction evidence. Any disagreement
// between a bubble's deepest carrier and an ancestor horizontal carrier inside
// the grid fails closed as 'unknown'. Non-profile <a> links inside message
// bubbles (URL-only messages and shared post cards) count as message text, and
// containers with direct text alongside a nested horizontal-flex child keep
// their direct text as its own row. Text blocks outside carriers and media-only
// bubbles (including clickable <div role="button"> or non-profile <a> media
// wrappers, excluding profile-header avatars) are retained as 'unknown' so
// callers never silently drop the newest message. Only confirmed chrome
// (profile header links/avatars, top-band View profile or standalone @handle,
// timestamps, and button/[role=button] text controls) is excluded.
const THREADS_DM_MESSAGES_JS = `
(() => {
  /*THREADS_DM_MESSAGES*/
  ${THREADS_DM_ACTIVE_GRID_JS}
  const { grid } = selectActiveGrid();
  if (!grid) return [];
  const gridRect = grid.getBoundingClientRect();
  const visible = hasVisibleBox;
  const isProfileHref = (href) => {
    const raw = String(href || '').trim();
    if (!raw) return false;
    if (/^\\/@[a-z0-9._]{1,30}\\/?(?:[?#].*)?$/i.test(raw)) return true;
    try {
      const parsed = new URL(raw, 'https://www.threads.com');
      if (!/(^|\\.)threads\\.(com|net)$/i.test(parsed.hostname)) return false;
      return /^\\/@[a-z0-9._]{1,30}\\/?$/i.test(parsed.pathname);
    } catch (_e) {
      return false;
    }
  };
  const isUiChromeControl = (el) => {
    if (!el || typeof el.closest !== 'function') return false;
    if (el.closest('button, [role="button"]')) return true;
    const anchor = el.closest('a[href]');
    if (anchor && isProfileHref(anchor.getAttribute('href'))) return true;
    return false;
  };
  const isInTopBand = (el) => el.getBoundingClientRect().top - gridRect.top < 140;
  const isHeaderChrome = (el, text) => {
    const link = typeof el.closest === 'function' ? el.closest('a[href]') : null;
    if (link && isProfileHref(link.getAttribute('href'))) return true;
    if (!isInTopBand(el)) return false;
    const normalized = String(text || '').replace(/\\s+/g, ' ').trim();
    if (/^view\\s+profile$/i.test(normalized)) return true;
    if (/^@[a-z0-9._]{1,30}$/i.test(normalized)) return true;
    return false;
  };
  const isTimestampOnly = (text) => {
    const normalized = String(text || '')
      .replace(/\\s+/g, ' ')
      .trim()
      .replace(/^(?:at|on|pada)\\s+/i, '');
    if (!normalized || normalized.length > 56) return false;
    const patterns = [
      /^\\d{1,2}:\\d{2}(?:\\s*[ap]m)?$/i,
      /^(?:today|yesterday|hari ini|kemarin|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|sen(?:in)?|sel(?:asa)?|rab(?:u)?|kam(?:is)?|jum(?:at)?|sab(?:tu)?|min(?:ggu)?)(?:(?:[,\\s·•-]+|\\s+(?:at|pada)\\s+)\\d{1,2}:\\d{2}(?:\\s*[ap]m)?)?$/i,
      /^\\d{1,4}[/-]\\d{1,2}[/-]\\d{1,4}(?:(?:[,\\s·•-]+|\\s+(?:at|pada)\\s+)\\d{1,2}:\\d{2}(?:\\s*[ap]m)?)?$/i,
      /^(?:just now|baru saja|\\d+\\s*(?:s|sec|secs|second|seconds|detik|m|min|mins|minute|minutes|menit|h|hr|hrs|hour|hours|jam|d|day|days|hari|w|wk|wks|week|weeks|minggu|mo|mos|month|months|bulan|y|yr|yrs|year|years|tahun)(?:\\s+(?:ago|lalu))?)$/i,
      /^(?:jan(?:uary|uari)?|feb(?:ruary|ruari)?|mar(?:ch|et)?|apr(?:il)?|may|mei|jun(?:e|i)?|jul(?:y|i)?|aug(?:ust)?|agu(?:stus)?|sep(?:t(?:ember)?)?|oct(?:ober)?|okt(?:ober)?|nov(?:ember)?|dec(?:ember)?|des(?:ember)?)\\s+\\d{1,2}(?:,\\s*\\d{4})?(?:(?:[,\\s·•-]+|\\s+(?:at|pada)\\s+)\\d{1,2}:\\d{2}(?:\\s*[ap]m)?)?$/i,
      /^\\d{1,2}\\s+(?:jan(?:uary|uari)?|feb(?:ruary|ruari)?|mar(?:ch|et)?|apr(?:il)?|may|mei|jun(?:e|i)?|jul(?:y|i)?|aug(?:ust)?|agu(?:stus)?|sep(?:t(?:ember)?)?|oct(?:ober)?|okt(?:ober)?|nov(?:ember)?|dec(?:ember)?|des(?:ember)?)(?:\\s+\\d{4})?(?:(?:[,\\s·•-]+|\\s+(?:at|pada)\\s+)\\d{1,2}:\\d{2}(?:\\s*[ap]m)?)?$/i,
    ];
    return patterns.some((re) => re.test(normalized));
  };
  // Read receipts render as standalone status text ("Seen", "Seen 2d ago",
  // "Seen at 10:30 AM", "Delivered") on the outgoing/right side of the active
  // grid and are stripped only when trailing immediately after an outgoing
  // (flex-end) message. Incoming bubbles, left-aligned unknown rows, mid-thread
  // outgoing replies, and multi-line messages remain intact.
  const STATUS_RECEIPT_RE =
    /^(?:seen|delivered|read|dilihat|terkirim|dibaca)(?:\\s+(.+))?$/i;
  const isReadReceiptText = (text) => {
    const normalized = String(text || '').replace(/\\s+/g, ' ').trim();
    if (!normalized || normalized.length > 64) return false;
    const match = normalized.match(STATUS_RECEIPT_RE);
    if (!match) return false;
    const tail = (match[1] || '').trim();
    if (!tail) return true;
    return isTimestampOnly(tail);
  };
  const hasDirectMeaningfulText = (node) =>
    Boolean(
      node &&
        [...(node.childNodes || [])].some((child) => {
          if (!child || child.nodeType !== 3) return false;
          const txt = String(child.textContent || '').trim();
          return Boolean(txt && !isTimestampOnly(txt) && !isHeaderChrome(node, txt));
        }),
    );
  const isStandaloneReadReceipt = (
    el,
    text,
    justify,
    { directTextOnly = false, excludedEls = null } = {},
  ) => {
    if (justify === 'flex-start') return false;
    if (!isReadReceiptText(text)) return false;
    const gridMidX = gridRect.left + gridRect.width / 2;
    const rightReachMinX = gridRect.left + gridRect.width * 0.65;
    const leftBandLimitX = gridMidX - gridRect.width * 0.15;
    const isMeaningfulChild = (child) => {
      if (!visible(child) || isUiChromeControl(child)) return false;
      if (excludedEls && excludedEls.includes(child)) return false;
      const cTxt = cleanText(child, excludedEls);
      return Boolean(cTxt && !isTimestampOnly(cTxt) && !isHeaderChrome(child, cTxt));
    };
    const isNodeAlignedRight = (
      node,
      { inheritedRightAlign = false, inspectChildren = true } = {},
    ) => {
      const r = node.getBoundingClientRect();
      if (r.right <= gridMidX) return false;
      const style = typeof getComputedStyle === 'function' ? getComputedStyle(node) : null;
      const align = String(style?.textAlign || '').toLowerCase();
      const ownRightAlign = align === 'right' || align === 'end';
      const overridesRightAlign =
        align === 'left' || align === 'start' || align === 'center' || align === 'justify';
      const effectiveRightAlign = ownRightAlign || (inheritedRightAlign && !overridesRightAlign);
      const display = String(style?.display || '').toLowerCase();
      const isFlex = display === 'flex' || display === 'inline-flex';
      const flexDir = String(style?.flexDirection || '').toLowerCase();
      const alignItems = String(style?.alignItems || '').toLowerCase();
      const alignSelf = String(style?.alignSelf || '').toLowerCase();
      if (
        (alignSelf === 'flex-start' || alignSelf === 'start' || alignSelf === 'center') &&
        r.left + r.width / 2 <= gridMidX
      ) {
        return false;
      }
      const isRowFlexEnd =
        (node === el && justify === 'flex-end') || resolveCarrierJustify(node) === 'flex-end';
      const isColumnFlexEnd =
        isFlex &&
        (flexDir === 'column' || flexDir === 'column-reverse') &&
        (alignItems === 'flex-end' || alignItems === 'end');
      const childList = inspectChildren ? [...(node.children || [])].filter(isMeaningfulChild) : [];
      const selfBoxRight = () => {
        // Direct text / leaf width >= 50% of grid relies on explicit right alignment
        // rather than row center, since Windows scrollbars pull 743px rows slightly left.
        const hasSelfRightCss =
          effectiveRightAlign || isRowFlexEnd || (childList.length === 0 && isColumnFlexEnd);
        if (hasSelfRightCss) {
          return r.width < gridRect.width * 0.5
            ? r.left + r.width / 2 > gridMidX
            : r.right >= rightReachMinX;
        }
        if (r.width >= gridRect.width * 0.5) return false;
        return r.left + r.width / 2 > gridMidX && r.left >= leftBandLimitX;
      };
      if (!inspectChildren || childList.length === 0) {
        return selfBoxRight();
      }
      if (hasDirectMeaningfulText(node) && !selfBoxRight()) {
        return false;
      }
      return childList.every((child) =>
        isNodeAlignedRight(child, {
          inheritedRightAlign: effectiveRightAlign,
          inspectChildren: true,
        }),
      );
    };
    return isNodeAlignedRight(el, { inspectChildren: !directTextOnly });
  };
  const carrierDirection = (el) => {
    if (!el || typeof getComputedStyle !== 'function') return null;
    const style = getComputedStyle(el);
    if (!style) return null;
    if (style.display !== 'flex' && style.display !== 'inline-flex') return null;
    const dir = style.flexDirection;
    if (dir !== 'row' && dir !== 'row-reverse') return null;
    const justify = style.justifyContent;
    if (justify !== 'flex-end' && justify !== 'flex-start') return null;
    // row-reverse flips main-start/main-end in LTR, so invert to visual left/right alignment.
    if (dir === 'row-reverse') {
      return justify === 'flex-end' ? 'flex-start' : 'flex-end';
    }
    return justify;
  };
  const hasNonChromeText = (rootEl) => {
    const check = (el) => {
      if (!visible(el) || isUiChromeControl(el)) return false;
      const nodes = el.childNodes && el.childNodes.length ? [...el.childNodes] : [];
      if (!nodes.length && !el.children.length) {
        const txt = (el.innerText || '').trim();
        return Boolean(txt && !isTimestampOnly(txt) && !isHeaderChrome(el, txt));
      }
      for (const child of nodes) {
        if (child && child.nodeType === 3) {
          const txt = String(child.textContent || '').trim();
          if (txt && !isTimestampOnly(txt) && !isHeaderChrome(el, txt)) return true;
        } else if (child && typeof child === 'object' && child.tagName) {
          if (check(child)) return true;
        }
      }
      return false;
    };
    return check(rootEl);
  };
  const hasMeaningfulDirectText = (el) =>
    [...(el.childNodes || [])].some((n) => {
      if (!n || n.nodeType !== 3) return false;
      const txt = String(n.textContent || '').trim();
      return Boolean(txt && !isTimestampOnly(txt) && !isHeaderChrome(el, txt));
    });
  const directTextOf = (el) => {
    const segments = [];
    let current = '';
    for (const node of el.childNodes || []) {
      if (node && node.nodeType === 3) {
        current += String(node.textContent || '');
      } else if (current) {
        segments.push(current);
        current = '';
      }
    }
    if (current) segments.push(current);
    return segments
      .join('\\n')
      .split('\\n')
      .map((line) => line.trim())
      .filter((line) => line && !isTimestampOnly(line) && !isHeaderChrome(el, line))
      .join('\\n')
      .slice(0, 2000);
  };
  const INLINE_TAGS = new Set([
    'A',
    'ABBR',
    'B',
    'BDI',
    'BDO',
    'BR',
    'CITE',
    'CODE',
    'DATA',
    'DFN',
    'EM',
    'I',
    'KBD',
    'MARK',
    'Q',
    'S',
    'SAMP',
    'SMALL',
    'SPAN',
    'STRONG',
    'SUB',
    'SUP',
    'TIME',
    'U',
    'VAR',
    'WBR',
  ]);
  const MEDIA_TAGS = new Set(['IMG', 'VIDEO', 'AUDIO']);
  const PROFILE_AVATAR_RE = /\\b(?:profile\\s+(?:picture|photo|image)|avatar|foto\\s+profil)\\b/i;
  const isExcludedMedia = (el) => {
    if (!el || typeof el.closest !== 'function') return true;
    if (el.closest('button')) return true;
    const link = el.closest('a[href]');
    if (link && isProfileHref(link.getAttribute('href'))) return true;
    const ownMeta = [
      el.getAttribute('aria-label'),
      el.getAttribute('alt'),
      el.getAttribute('title'),
    ]
      .filter(Boolean)
      .join(' ');
    if (PROFILE_AVATAR_RE.test(ownMeta)) return true;
    const roleBtn = el.closest('[role="button"]');
    if (roleBtn) {
      const btnMeta = [roleBtn.getAttribute('aria-label'), roleBtn.getAttribute('title')]
        .filter(Boolean)
        .join(' ');
      if (PROFILE_AVATAR_RE.test(btnMeta)) return true;
    }
    if (el.tagName === 'IMG' && isInTopBand(el)) {
      const r = el.getBoundingClientRect();
      if (r.width <= 96 && r.height <= 96 && Math.abs(r.width - r.height) <= 8) return true;
      let cur = el.parentElement;
      while (cur && cur !== grid) {
        const cr = cur.getBoundingClientRect();
        if (cr.bottom - gridRect.top > 220) break;
        const hasHeaderLink = [...cur.querySelectorAll('a[href]')].some((a) =>
          isProfileHref(a.getAttribute('href')),
        );
        if (hasHeaderLink) return true;
        cur = cur.parentElement;
      }
    }
    return false;
  };
  const all = [...grid.querySelectorAll('*')];
  const order = new Map(all.map((el, i) => [el, i]));
  const flexEls = all.filter((el) => {
    if (!visible(el) || isUiChromeControl(el)) return false;
    if (!carrierDirection(el)) return false;
    const text = (el.innerText || '').trim();
    if (!text || isTimestampOnly(text) || isHeaderChrome(el, text)) return false;
    return hasNonChromeText(el);
  });
  const resolveCarrierJustify = (el) => {
    const ownDir = carrierDirection(el);
    if (!ownDir) return 'unknown';
    let cur = el.parentElement;
    while (cur && cur !== grid) {
      const ancDir = carrierDirection(cur);
      if (ancDir && ancDir !== ownDir) return 'unknown';
      cur = cur.parentElement;
    }
    return ownDir;
  };
  const stripEdgeTimestamps = (text, el) => {
    const hasTimestampChild = [...el.querySelectorAll('*')].some((child) =>
      isTimestampOnly((child.innerText || '').trim()),
    );
    if (!hasTimestampChild) return text;
    let out = text;
    const lead = out.match(/^\\d{1,2}:\\d{2}(?:\\s*[ap]m)?\\s+/i);
    if (lead && out.slice(lead[0].length).trim()) out = out.slice(lead[0].length).trim();
    const trail = out.match(/\\s*\\d{1,2}:\\d{2}(?:\\s*[ap]m)?\\s*$/i);
    if (trail && out.slice(0, out.length - trail[0].length).trim()) {
      out = out.slice(0, out.length - trail[0].length).trim();
    }
    return out;
  };
  const cleanText = (el, excludedEls = null) => {
    const readText = (node) => {
      if (!node) return '';
      if (excludedEls && excludedEls.includes(node)) return '';
      if (node.nodeType === 3) return String(node.textContent || '');
      if (node.tagName === 'BR') return '\\n';
      if (excludedEls && excludedEls.some((ex) => node.contains(ex))) {
        const parts = [];
        for (const child of node.childNodes || []) {
          const chunk = readText(child);
          if (chunk) parts.push(chunk);
        }
        return parts.join('\\n');
      }
      return String(node.innerText || '');
    };
    return stripEdgeTimestamps(
      readText(el)
        .split('\\n')
        .map((line) => line.trim())
        .filter((line) => line && !isTimestampOnly(line))
        .join('\\n'),
      el,
    ).slice(0, 2000);
  };
  // Identify standalone flex-end read-receipt nodes BEFORE computing carriers
  // so a nested receipt inside an outgoing wrapper never steals carrier status
  // and demotes the real message bubble to 'unknown'.
  const receiptFlexEls = flexEls.filter((el) => {
    const txt = cleanText(el);
    return Boolean(txt && isStandaloneReadReceipt(el, txt, resolveCarrierJustify(el)));
  });
  const messageFlexEls = flexEls.filter((el) => !receiptFlexEls.includes(el));
  const carriers = messageFlexEls.filter(
    (el) => !messageFlexEls.some((o) => o !== el && el.contains(o)),
  );
  const rows = [];
  for (const el of carriers) {
    const text = cleanText(el, receiptFlexEls);
    if (!text) continue;
    const justify = resolveCarrierJustify(el);
    rows.push({
      text,
      justify,
      _receipt: isStandaloneReadReceipt(el, text, justify, { excludedEls: receiptFlexEls }),
      _o: order.get(el),
    });
  }
  const leafReceiptFlexEls = receiptFlexEls.filter(
    (el) => !receiptFlexEls.some((o) => o !== el && el.contains(o)),
  );
  for (const el of leafReceiptFlexEls) {
    const text = cleanText(el);
    if (!text) continue;
    const justify = resolveCarrierJustify(el);
    rows.push({
      text,
      justify,
      _receipt: true,
      _o: order.get(el),
    });
  }
  const unknownTextEls = [];
  for (const el of all) {
    if (!visible(el) || isUiChromeControl(el)) continue;
    if (carriers.some((c) => c.contains(el) || el.contains(c))) continue;
    if (receiptFlexEls.some((r) => r.contains(el) || el.contains(r))) continue;
    if (unknownTextEls.some((u) => u.contains(el))) continue;
    if (el.children.length === 0) {
      const text = (el.innerText || '').trim();
      if (!text || isTimestampOnly(text) || isHeaderChrome(el, text)) continue;
      unknownTextEls.push(el);
      rows.push({
        text: text.slice(0, 2000),
        justify: 'unknown',
        _receipt: isStandaloneReadReceipt(el, text, 'unknown'),
        _o: order.get(el),
      });
      continue;
    }
    const onlyInlineDescendants = [...el.querySelectorAll('*')].every((d) =>
      INLINE_TAGS.has(d.tagName),
    );
    if (!hasMeaningfulDirectText(el) && !onlyInlineDescendants) continue;
    if (!hasNonChromeText(el)) continue;
    const text = cleanText(el, receiptFlexEls);
    if (!text || isTimestampOnly(text) || isHeaderChrome(el, text)) continue;
    unknownTextEls.push(el);
    rows.push({
      text,
      justify: 'unknown',
      _receipt: isStandaloneReadReceipt(el, text, 'unknown', { excludedEls: receiptFlexEls }),
      _o: order.get(el),
    });
  }
  // Retain direct text on containers that also wrap a nested horizontal-flex
  // carrier (which otherwise skips the container above).
  for (const el of all) {
    if (!visible(el) || isUiChromeControl(el)) continue;
    if (carriers.some((c) => c.contains(el))) continue;
    if (receiptFlexEls.some((r) => r.contains(el))) continue;
    if (!carriers.some((c) => el.contains(c)) && !receiptFlexEls.some((r) => el.contains(r))) {
      continue;
    }
    if (unknownTextEls.some((u) => u.contains(el))) continue;
    const text = directTextOf(el);
    if (!text) continue;
    const justify = resolveCarrierJustify(el);
    let orderIdx = order.get(el);
    let seenMeaningfulBeforeCarrier = false;
    let lastPrecedingCarrierMaxOrder = -1;
    for (const node of el.childNodes || []) {
      if (node && node.nodeType === 3) {
        const txt = String(node.textContent || '').trim();
        if (txt && !isTimestampOnly(txt) && !isHeaderChrome(el, txt)) {
          if (lastPrecedingCarrierMaxOrder < 0) seenMeaningfulBeforeCarrier = true;
        }
      } else if (node && typeof node === 'object' && node.tagName) {
        if (
          carriers.some((c) => node === c || node.contains(c)) ||
          receiptFlexEls.some((r) => node === r || node.contains(r))
        ) {
          const descendants = [node, ...node.querySelectorAll('*')];
          for (const d of descendants) {
            const idx = order.get(d);
            if (typeof idx === 'number' && idx > lastPrecedingCarrierMaxOrder) {
              lastPrecedingCarrierMaxOrder = idx;
            }
          }
        }
      }
    }
    if (!seenMeaningfulBeforeCarrier && lastPrecedingCarrierMaxOrder >= 0) {
      orderIdx = lastPrecedingCarrierMaxOrder + 0.5;
    }
    rows.push({
      text,
      justify,
      _receipt: isStandaloneReadReceipt(el, text, justify, { directTextOnly: true }),
      _o: orderIdx,
    });
  }
  const mediaEls = all.filter((el) => {
    if (!MEDIA_TAGS.has(el.tagName) || !visible(el) || isExcludedMedia(el)) return false;
    if (carriers.some((c) => c.contains(el))) return false;
    if (receiptFlexEls.some((r) => r.contains(el))) return false;
    if (unknownTextEls.some((u) => u.contains(el))) return false;
    return true;
  });
  const topMedia = mediaEls.filter((el) => !mediaEls.some((o) => o !== el && o.contains(el)));
  const readMediaText = (node) => {
    const aria = String(node.getAttribute('aria-label') || '').trim();
    if (aria) return aria;
    const title = String(node.getAttribute('title') || '').trim();
    if (title) return title;
    return '';
  };
  const resolveMediaLabel = (mediaEl) => {
    const own = readMediaText(mediaEl);
    if (own) return own.slice(0, 2000);
    let cur = mediaEl.parentElement;
    while (cur && cur !== grid) {
      if (carriers.some((c) => cur.contains(c))) break;
      if (unknownTextEls.some((u) => cur.contains(u))) break;
      if (topMedia.some((m) => m !== mediaEl && cur.contains(m))) break;
      if (hasNonChromeText(cur)) break;
      const label = readMediaText(cur);
      if (label) return label.slice(0, 2000);
      cur = cur.parentElement;
    }
    return '[media]';
  };
  for (const mediaEl of topMedia) {
    rows.push({
      text: resolveMediaLabel(mediaEl),
      justify: 'unknown',
      _receipt: false,
      _o: order.get(mediaEl),
    });
  }
  rows.sort((a, b) => a._o - b._o);
  // Strip standalone read-receipt rows ONLY from the trailing end of the
  // conversation and ONLY when preceded by an outgoing (flex-end) message,
  // so real mid-thread replies or outgoing replies to a buyer ("Terkirim")
  // are never dropped.
  let end = rows.length;
  while (end > 0 && rows[end - 1]._receipt) {
    end -= 1;
  }
  const hasTrailingReceipts = end < rows.length;
  const precededByOutgoing = end > 0 && rows[end - 1].justify === 'flex-end';
  const finalRows = hasTrailingReceipts && precededByOutgoing ? rows.slice(0, end) : rows;
  return finalRows.map(({ text, justify }) => ({ text, justify }));
})()
`;

// Long threads virtualize: newest bubbles render only near the bottom, so
// reads locate the real scrollable container (descendant of active grid, or
// grid/ancestors with overflow-y auto|scroll|overlay and real scroll range,
// never overflow:hidden/visible), scroll to bottom respecting column-reverse,
// and report whether the pane is actually at bottom.
const THREADS_DM_SCROLL_BOTTOM_JS = `
(() => {
  /*THREADS_DM_SCROLL_BOTTOM*/
  ${THREADS_DM_ACTIVE_GRID_JS}
  const { grid } = selectActiveGrid();
  if (!grid) {
    return {
      foundGrid: false,
      scrollable: false,
      atBottom: false,
      wasAtBottom: false,
      moved: false,
      scrollRange: 0,
    };
  }
  const isScrollableY = (el) => {
    if (!hasVisibleBox(el)) return false;
    const sh = Number(el.scrollHeight) || 0;
    const ch = Number(el.clientHeight) || 0;
    if (sh <= ch + 4) return false;
    if (typeof getComputedStyle !== 'function') return false;
    const style = getComputedStyle(el);
    if (!style) return false;
    const oy = String(style.overflowY || style.overflow || '').toLowerCase();
    return oy === 'auto' || oy === 'scroll' || oy === 'overlay';
  };
  const gridRect = grid.getBoundingClientRect();
  const minHeight = Math.min(200, (gridRect.height || 0) * 0.4);
  const inGrid = [grid, ...grid.querySelectorAll('*')].filter(
    (el) => isScrollableY(el) && (Number(el.clientHeight) || 0) >= minHeight,
  );
  let target = null;
  if (inGrid.length > 0) {
    target = inGrid.reduce((best, candidate) => {
      const bestRange = (Number(best.scrollHeight) || 0) - (Number(best.clientHeight) || 0);
      const candRange = (Number(candidate.scrollHeight) || 0) - (Number(candidate.clientHeight) || 0);
      if (candRange !== bestRange) return candRange > bestRange ? candidate : best;
      return (Number(candidate.clientHeight) || 0) > (Number(best.clientHeight) || 0)
        ? candidate
        : best;
    });
  } else {
    let cur = grid.parentElement;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      if (isScrollableY(cur)) {
        target = cur;
        break;
      }
      cur = cur.parentElement;
    }
  }
  if (!target) {
    return {
      foundGrid: true,
      scrollable: false,
      atBottom: true,
      wasAtBottom: true,
      moved: false,
      scrollRange: 0,
    };
  }
  const style = typeof getComputedStyle === 'function' ? getComputedStyle(target) : null;
  const display = style ? String(style.display || '').toLowerCase() : '';
  const isFlex = display === 'flex' || display === 'inline-flex';
  const isReverse = Boolean(
    isFlex && style && String(style.flexDirection || '').toLowerCase() === 'column-reverse',
  );
  const sh = Number(target.scrollHeight) || 0;
  const ch = Number(target.clientHeight) || 0;
  const scrollRange = Math.max(0, sh - ch);
  const prevTop = Number(target.scrollTop) || 0;
  if (isReverse) {
    const wasAtBottom = Math.abs(prevTop) <= 2;
    target.scrollTop = 0;
    const newTop = Number(target.scrollTop) || 0;
    const atBottom = Math.abs(newTop) <= 2;
    return {
      foundGrid: true,
      scrollable: true,
      atBottom,
      wasAtBottom,
      moved: Math.abs(newTop - prevTop) > 2,
      scrollRange,
    };
  }
  const wasAtBottom = sh - prevTop - ch <= 2;
  target.scrollTop = sh;
  const newTop = Number(target.scrollTop) || 0;
  const atBottom = sh - newTop - ch <= 2;
  return {
    foundGrid: true,
    scrollable: true,
    atBottom,
    wasAtBottom,
    moved: Math.abs(newTop - prevTop) > 2,
    scrollRange,
  };
})()
`;

// Shared browser helpers for conversation top-header identity discovery.
// On real Threads web (live-probed), the conversation header lives inside the
// active right-pane [role="grid"] top band. Discovery scopes by grid-relative
// top-band bounds within the active pane while structurally excluding nav,
// aside, and inbox /messages/t/ anchors, requiring all matching /@username
// profile links to agree on a single username.
const THREADS_DM_HEADER_FINDER_JS = `
  ${THREADS_DM_ACTIVE_GRID_JS}
  const isVisible = (el) => {
    if (!hasVisibleBox(el)) return false;
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom <= 0 || r.left < 0 || r.right <= 0) return false;
    if (typeof window !== 'undefined') {
      if (window.innerWidth > 0 && r.left >= window.innerWidth) return false;
      if (window.innerHeight > 0 && r.top >= window.innerHeight) return false;
    }
    return true;
  };
  const extractProfileUsername = (href) => {
    const raw = String(href || '').trim();
    if (!raw) return null;
    const rel = raw.match(/^\\/@([a-z0-9._]{1,30})\\/?(?:[?#].*)?$/i);
    if (rel) return rel[1].toLowerCase();
    try {
      const parsed = new URL(raw, 'https://www.threads.com');
      if (!/(^|\\.)threads\\.(com|net)$/i.test(parsed.hostname)) return null;
      const abs = parsed.pathname.match(/^\\/@([a-z0-9._]{1,30})\\/?$/i);
      return abs ? abs[1].toLowerCase() : null;
    } catch (_e) {
      return null;
    }
  };
  const findConversationPane = () => {
    const { grid, composerRect } = selectActiveGrid();
    const gridRect = grid ? grid.getBoundingClientRect() : null;
    if (!gridRect && !composerRect) return null;
    let paneLeft = gridRect ? gridRect.left - 24 : Math.max(0, composerRect.left - 80);
    let paneRight = gridRect ? gridRect.right + 24 : composerRect.right + 80;
    if (!gridRect && composerRect) {
      for (const anchor of document.querySelectorAll('a[href*="/messages/t/"]')) {
        if (!isVisible(anchor) || (typeof anchor.closest === 'function' && anchor.closest('nav'))) {
          continue;
        }
        const r = anchor.getBoundingClientRect();
        if (r.right <= composerRect.left + 8 && r.right - 4 > paneLeft) {
          paneLeft = r.right - 4;
        }
      }
    }
    const headerMaxTop = gridRect ? gridRect.top + 140 : 140;
    const headerMaxBottom = gridRect ? gridRect.top + 180 : 180;
    return { grid, gridRect, composerRect, paneLeft, paneRight, headerMaxTop, headerMaxBottom };
  };
  const readHeaderUsername = (pane) => {
    if (!pane) return null;
    const found = new Set();
    for (const link of document.querySelectorAll('a[href]')) {
      if (!isVisible(link)) continue;
      // The conversation header lives inside the active right-pane grid on
      // real Threads web (live-probed), so grid-relative pane bounds below
      // scope the search while nav/aside/inbox anchors are excluded structurally.
      if (
        typeof link.closest === 'function' &&
        (link.closest('nav') ||
          link.closest('aside') ||
          link.closest('a[href*="/messages/t/"]'))
      ) {
        continue;
      }
      const user = extractProfileUsername(link.getAttribute('href'));
      if (!user) continue;
      const r = link.getBoundingClientRect();
      if (r.top < 0 || r.top >= pane.headerMaxTop || r.bottom > pane.headerMaxBottom) continue;
      if (r.left < pane.paneLeft || r.right > pane.paneRight) continue;
      found.add(user);
    }
    return found.size === 1 ? [...found][0] : null;
  };
`;

const THREADS_DM_HEADER_JS = `
(() => {
  /*THREADS_DM_HEADER*/
  ${THREADS_DM_HEADER_FINDER_JS}
  return readHeaderUsername(findConversationPane());
})()
`;

// Scoped message-request Accept finder: matches only visible buttons named
// "Accept" that are DOM descendants of the active conversation [role="grid"]
// element OR share a pane-scoped ancestor container (depth < 12) with visible
// Block/Delete buttons in that pane. Coordinate overlap alone is insufficient;
// overlays, modals, dialogs, navigation, sidebars, and cookie banners are ignored.
const THREADS_DM_SCOPED_ACCEPT_FINDER_JS = `
  const buttonLabel = (el) => {
    const text = String(el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
    if (text) return text;
    return String(el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim();
  };
  const isExcludedAcceptContainer = (el) =>
    Boolean(
      typeof el.closest === 'function' &&
        (el.closest('nav') ||
          el.closest('aside') ||
          el.closest('[role="dialog"]') ||
          el.closest('[role="alertdialog"]') ||
          el.closest('[aria-modal="true"]') ||
          el.closest('a[href*="/messages/t/"]')),
    );
  const findScopedAcceptButtons = () => {
    const pane = findConversationPane();
    if (!pane || !pane.grid || !pane.gridRect) return [];
    const inPaneX = (r) => r.left >= pane.paneLeft && r.right <= pane.paneRight;
    const isInActiveGrid = (el) =>
      Boolean(typeof pane.grid.contains === 'function' && pane.grid.contains(el));
    const isPeerActionButton = (btn) => {
      if (!isVisible(btn) || isExcludedAcceptContainer(btn)) return false;
      if (!/^(?:block|delete)$/i.test(buttonLabel(btn))) return false;
      const r = btn.getBoundingClientRect();
      return inPaneX(r) && r.top >= pane.gridRect.top;
    };
    const sharesPaneActionContainer = (el) => {
      const r = el.getBoundingClientRect();
      if (!inPaneX(r) || r.top < pane.gridRect.top) return false;
      let cur = el.parentElement;
      let depth = 0;
      while (cur && cur !== document.body && cur !== document.documentElement && depth < 12) {
        if (isExcludedAcceptContainer(cur)) return false;
        if (cur === pane.grid || (typeof cur.contains === 'function' && cur.contains(pane.grid))) {
          break;
        }
        const cr = cur.getBoundingClientRect();
        if (cr.width > 0 && cr.height > 0 && !inPaneX(cr)) break;
        const hasPeer = [...cur.querySelectorAll('button, [role="button"]')].some(
          (btn) => btn !== el && isPeerActionButton(btn),
        );
        if (hasPeer) return true;
        cur = cur.parentElement;
        depth += 1;
      }
      return false;
    };
    const raw = [...document.querySelectorAll('button, [role="button"]')].filter((el) => {
      if (!isVisible(el) || isExcludedAcceptContainer(el)) return false;
      if (!/^accept$/i.test(buttonLabel(el))) return false;
      return isInActiveGrid(el) || sharesPaneActionContainer(el);
    });
    return raw.filter((el) => !raw.some((other) => other !== el && el.contains(other)));
  };
`;

const THREADS_DM_FIND_ACCEPT_JS = `
(() => {
  /*THREADS_DM_ACCEPT_COUNT*/
  ${THREADS_DM_HEADER_FINDER_JS}
  ${THREADS_DM_SCOPED_ACCEPT_FINDER_JS}
  return findScopedAcceptButtons().length;
})()
`;

const THREADS_DM_CLICK_ACCEPT_JS = `
(() => {
  /*THREADS_DM_ACCEPT_CLICK*/
  ${THREADS_DM_HEADER_FINDER_JS}
  ${THREADS_DM_SCOPED_ACCEPT_FINDER_JS}
  const matches = findScopedAcceptButtons();
  if (matches.length !== 1) return false;
  matches[0].click();
  return true;
})()
`;

function buildThreadsDmRecipientJs(expected) {
  return `
(() => {
  /*THREADS_DM_RECIPIENT*/
  const wanted = ${JSON.stringify(expected)};
  ${THREADS_DM_HEADER_FINDER_JS}
  const pane = findConversationPane();
  const chips = [];
  for (const el of document.querySelectorAll('[aria-label]')) {
    if (!isVisible(el)) continue;
    if (
      typeof el.closest === 'function' &&
      (el.closest('nav') || el.closest('aside') || el.closest('[role="grid"]'))
    ) {
      continue;
    }
    const label = (el.getAttribute('aria-label') || '').trim();
    const match = label.match(/^remove\\s+@?(.+)$/i);
    if (!match) continue;
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.top >= 200) continue;
    if (pane) {
      if (r.left < pane.paneLeft || r.right > pane.paneRight) continue;
      if (pane.composerRect && pane.composerRect.top > 200 && r.bottom > pane.composerRect.top) {
        continue;
      }
    }
    chips.push(match[1].trim().toLowerCase());
  }
  if (chips.length > 0) {
    if (chips.length !== 1 || chips[0] !== wanted) return false;
    const headerUser = readHeaderUsername(pane);
    if (headerUser && headerUser !== wanted) return false;
    return true;
  }
  return readHeaderUsername(pane) === wanted;
})()
`;
}

function logInfo(log, message) {
  if (log && typeof log.info === "function") log.info(message);
}

function normalizeThreadsUsername(value) {
  return String(value || "")
    .trim()
    .replace(/^@/, "")
    .trim()
    .toLowerCase();
}

function isValidThreadsDmUsername(value) {
  return /^[a-z0-9._]{1,30}$/.test(normalizeThreadsUsername(value));
}

function normalizeThreadsDmThreadUrl(value) {
  try {
    const url = new URL(String(value || ""), "https://www.threads.com");
    if (!/(^|\.)threads\.(com|net)$/i.test(url.hostname)) return null;
    const match = url.pathname.match(/^\/messages\/t\/([A-Za-z0-9_-]+)\/?$/);
    if (!match) return null;
    return `https://www.threads.com/messages/t/${match[1]}`;
  } catch (_error) {
    return null;
  }
}

function requireFunctions(beforeSubmit, onSubmitted) {
  if (typeof beforeSubmit !== "function" || typeof onSubmitted !== "function")
    throw new Error("THREADS_DM_CALLBACK_INVALID");
}

/**
 * @param {{justify?: string}} row
 */
function classifyThreadsDmMessage(row) {
  if (row?.justify === "flex-end") return { isOutgoing: true, directionVerified: true };
  if (row?.justify === "flex-start") return { isOutgoing: false, directionVerified: true };
  return { isOutgoing: false, directionVerified: false };
}

function buildMessageId(threadUrl, row, occurrence, direction) {
  return crypto
    .createHash("sha1")
    .update(`${threadUrl}\0${direction}\0${row.text}\0${occurrence}`, "utf8")
    .digest("hex")
    .slice(0, 32);
}

function assertDmPageReady(page) {
  if (isThreadsLoginUrl(page.url())) throw new Error("THREADS_ACCOUNT_BLOCKED");
}

async function dismissOnboarding(page) {
  const button = page.getByRole("button", { name: /^Continue$/i });
  if ((await button.count()) > 0) {
    await button
      .first()
      .click()
      .catch(() => {});
    await page.waitForTimeout(800);
  }
}

async function assertThreadsDmRecipient(page, username) {
  const expected = normalizeThreadsUsername(username);
  if (!isValidThreadsDmUsername(expected)) return false;
  return Boolean(await page.evaluate(buildThreadsDmRecipientJs(expected)));
}

async function readThreadsDmHeaderUsername(page) {
  const raw = await page.evaluate(THREADS_DM_HEADER_JS);
  const normalized = normalizeThreadsUsername(raw);
  return isValidThreadsDmUsername(normalized) ? normalized : null;
}

/** @param {any} page @param {{threadUrl?: string}} [options] */
async function openThreadsDmThread(page, { threadUrl } = {}) {
  const normalized = normalizeThreadsDmThreadUrl(threadUrl);
  if (!normalized) throw new Error("THREADS_DM_THREAD_URL_INVALID");
  await page.goto(normalized, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);
  await dismissOnboarding(page);
  assertDmPageReady(page);
  if (normalizeThreadsDmThreadUrl(page.url()) !== normalized)
    throw new Error("THREADS_DM_THREAD_MISMATCH");
  await page
    .locator('[role="grid"]')
    .first()
    .waitFor({ state: "attached", timeout: 10000 })
    .catch(() => {});
  return normalized;
}

async function searchInputOnNewMessage(page) {
  const inputs = page.locator('input[placeholder="Search"]');
  const count = await inputs.count();
  for (let index = 0; index < count; index += 1) {
    const candidate = inputs.nth(index);
    const box = await candidate.boundingBox().catch(() => null);
    // The "To:" field sits at the top of the right pane; the inbox search
    // field in the left pane is lower on this layout.
    if (box && box.y < 140 && box.width > 80) return candidate;
  }
  throw new Error("THREADS_DM_SEARCH_NOT_FOUND");
}

async function openThreadsDmByUsername(page, username, { log = null } = {}) {
  const expected = normalizeThreadsUsername(username);
  if (!isValidThreadsDmUsername(expected)) throw new Error("THREADS_DM_USERNAME_INVALID");
  await page.goto(THREADS_DM_NEW_URL, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);
  await dismissOnboarding(page);
  assertDmPageReady(page);
  const search = await searchInputOnNewMessage(page);
  await search.click();
  await search.fill(expected);
  await page.waitForFunction(
    (value) => {
      const wanted = String(value || "").toLowerCase();
      const buttons = /** @type {any[]} */ ([
        ...document.querySelectorAll('button, div[role="button"]'),
      ]);
      return buttons.some((el) => {
        const firstLine = (el.innerText || "").trim().split("\n")[0].trim().toLowerCase();
        return firstLine === wanted;
      });
    },
    expected,
    { timeout: 10000 },
  );
  const clicked = await page.evaluate((value) => {
    const wanted = String(value || "").toLowerCase();
    const buttons = /** @type {any[]} */ ([
      ...document.querySelectorAll('button, div[role="button"]'),
    ]);
    const target = buttons.find((el) => {
      const firstLine = (el.innerText || "").trim().split("\n")[0].trim().toLowerCase();
      return firstLine === wanted;
    });
    if (!target) return false;
    target.click();
    return true;
  }, expected);
  if (!clicked) throw new Error("THREADS_DM_RECIPIENT_NOT_FOUND");
  await page
    .locator('div[contenteditable="true"][role="textbox"]')
    .first()
    .waitFor({ state: "attached", timeout: 10000 });
  if (!(await assertThreadsDmRecipient(page, expected)))
    throw new Error("THREADS_DM_RECIPIENT_MISMATCH");
  logInfo(log, `[FLOW] DM Threads: percakapan @${expected} dibuka`);
  return expected;
}

async function readInboxTab(page, tabUrl, { source, emptyKey }) {
  await page.goto(tabUrl, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);
  await dismissOnboarding(page);
  assertDmPageReady(page);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const result = (await page.evaluate(THREADS_DM_INBOX_JS)) || {};
    const rows = Array.isArray(result.rows) ? result.rows : [];
    const empty = Boolean(result[emptyKey]);
    const resolved = [];
    for (const row of rows) {
      const href = normalizeThreadsDmThreadUrl(row.href);
      if (href && row.username) {
        resolved.push({
          href,
          username: row.username,
          preview: row.preview || "",
          source,
        });
      }
    }
    if (resolved.length || empty) return { rows: resolved, empty, resolved: true };
    await page.waitForTimeout(2000);
  }
  return { rows: [], empty: false, resolved: false };
}

async function readThreadsDmInbox(page, { log = null } = {}) {
  // Non-follower messages land in Requests, not Inbox (live-probed), so
  // sync reads both tabs and merges by canonical thread URL. Both tabs must
  // resolve (rows or their own tab-specific empty state) before returning.
  const inbox = await readInboxTab(page, THREADS_DM_BASE_URL, {
    source: "inbox",
    emptyKey: "emptyInbox",
  });
  if (!inbox.resolved) throw new Error("THREADS_DM_INBOX_UNRESOLVED");
  const requests = await readInboxTab(page, `${THREADS_DM_BASE_URL}/requests`, {
    source: "requests",
    emptyKey: "emptyRequests",
  });
  if (!requests.resolved) throw new Error("THREADS_DM_INBOX_UNRESOLVED");
  const byHref = new Map();
  for (const row of [...inbox.rows, ...requests.rows]) {
    if (!byHref.has(row.href)) byHref.set(row.href, row);
  }
  const resolved = [...byHref.values()];
  logInfo(log, `[FLOW] DM Threads inbox: ${resolved.length} thread`);
  return resolved;
}

function mapMessageRows(rows, effectiveUrl) {
  const occurrences = new Map();
  let verified = 0;
  const messages = (rows || []).map((row) => {
    const { isOutgoing, directionVerified } = classifyThreadsDmMessage(row);
    if (directionVerified) verified += 1;
    const direction = directionVerified ? (isOutgoing ? "out" : "in") : "unknown";
    const base = `${direction}\0${row.text}`;
    const occurrence = occurrences.get(base) || 0;
    occurrences.set(base, occurrence + 1);
    return {
      messageId: buildMessageId(effectiveUrl, row, occurrence, direction),
      text: row.text,
      isOutgoing,
      directionVerified,
    };
  });
  return { messages, verified };
}

async function scrollDmToBottom(page) {
  try {
    const res = await page.evaluate(THREADS_DM_SCROLL_BOTTOM_JS);
    if (res && typeof res === "object" && typeof res.scrollable === "boolean") {
      if (res.foundGrid === false) {
        return {
          ok: false,
          scrollable: false,
          atBottom: false,
          wasAtBottom: false,
          moved: false,
          scrollRange: 0,
        };
      }
      const atBottom = Boolean(res.atBottom);
      return {
        ok: true,
        scrollable: res.scrollable,
        atBottom,
        wasAtBottom: typeof res.wasAtBottom === "boolean" ? res.wasAtBottom : atBottom,
        moved: Boolean(res.moved),
        scrollRange: Number.isFinite(res.scrollRange) ? res.scrollRange : 0,
      };
    }
    return {
      ok: false,
      scrollable: true,
      atBottom: false,
      wasAtBottom: false,
      moved: false,
      scrollRange: 0,
    };
  } catch (_error) {
    // Fail closed so requireBottom: true never treats an evaluation error as
    // a confirmed bottom scroll.
    return {
      ok: false,
      scrollable: true,
      atBottom: false,
      wasAtBottom: false,
      moved: false,
      scrollRange: 0,
    };
  }
}

function sameMessageTail(first, second) {
  if (!Array.isArray(first) || !Array.isArray(second) || first.length !== second.length) {
    return false;
  }
  if (first.length === 0) return true;
  const lastA = first[first.length - 1];
  const lastB = second[second.length - 1];
  return lastA?.text === lastB?.text && lastA?.justify === lastB?.justify;
}

/**
 * Reads the thread already positioned in the page, or opens it by URL first
 * when threadUrl is given and not already active.
 * @param {any} page
 * @param {{threadUrl?: string | null, username?: string, log?: any, requireBottom?: boolean}} options
 */
async function readThreadsDmMessages(
  page,
  { threadUrl = null, username = "", log = null, requireBottom = false } = {},
) {
  let effectiveUrl = normalizeThreadsDmThreadUrl(threadUrl || page.url());
  if (threadUrl) {
    const normalized = normalizeThreadsDmThreadUrl(threadUrl);
    if (!normalized) throw new Error("THREADS_DM_THREAD_URL_INVALID");
    effectiveUrl =
      normalizeThreadsDmThreadUrl(page.url()) === normalized
        ? normalized
        : await openThreadsDmThread(page, { threadUrl: normalized });
  }
  if (!effectiveUrl) {
    const expected = normalizeThreadsUsername(username);
    effectiveUrl = expected
      ? `${THREADS_DM_BASE_URL}/new/@${expected}`
      : `${THREADS_DM_BASE_URL}/new`;
  }
  // Bubbles paint after the grid frame and long threads virtualize; always
  // re-check scroll state AFTER rows mount and require two matching bottom
  // reads before treating a scrollable thread as settled.
  let scrollState = {
    ok: false,
    scrollable: false,
    atBottom: false,
    wasAtBottom: false,
    moved: false,
    scrollRange: 0,
  };
  let rows = [];
  let settled = false;
  for (let round = 0; round < 7; round += 1) {
    scrollState = await scrollDmToBottom(page);
    await page.waitForTimeout(round < 4 ? 400 : 1000);
    rows = (await page.evaluate(THREADS_DM_MESSAGES_JS)) || [];
    if (!rows.length) continue;
    const postMountScroll = await scrollDmToBottom(page);
    scrollState = postMountScroll;
    if (!postMountScroll.ok) continue;
    if (!postMountScroll.scrollable && !requireBottom) {
      settled = true;
      break;
    }
    // If rows were read before the pane reached bottom (late mount or lazy
    // scrollHeight growth), loop so the next round reads freshly at bottom.
    if (!postMountScroll.atBottom || !postMountScroll.wasAtBottom || postMountScroll.moved) {
      continue;
    }
    await page.waitForTimeout(250);
    const confirmedRows = (await page.evaluate(THREADS_DM_MESSAGES_JS)) || [];
    const confirmScroll = await scrollDmToBottom(page);
    scrollState = confirmScroll;
    if (
      confirmScroll.ok &&
      confirmScroll.atBottom &&
      confirmScroll.wasAtBottom &&
      !confirmScroll.moved &&
      confirmScroll.scrollable === postMountScroll.scrollable &&
      confirmScroll.scrollRange === postMountScroll.scrollRange &&
      sameMessageTail(rows, confirmedRows)
    ) {
      rows = confirmedRows;
      settled = true;
      break;
    }
    rows = confirmedRows;
  }
  if (requireBottom && (!scrollState.ok || !scrollState.atBottom || !settled)) {
    throw createCodedError("THREADS_DM_SCROLL_NOT_BOTTOM");
  }
  const { messages, verified } = mapMessageRows(rows, effectiveUrl);
  logInfo(
    log,
    `[FLOW] DM Threads ${effectiveUrl}: ${rows.length} pesan, arah terverifikasi=${verified}`,
  );
  return messages;
}

async function composerState(page) {
  const composer = page.locator('div[contenteditable="true"][role="textbox"]');
  const count = await composer.count();
  if (count !== 1) throw new Error("THREADS_DM_COMPOSER_AMBIGUOUS");
  return composer.first();
}

async function countScopedAcceptButtons(page) {
  const count = await page.evaluate(THREADS_DM_FIND_ACCEPT_JS);
  return Number.isInteger(count) ? count : 0;
}

async function clickScopedAcceptButton(page) {
  return Boolean(await page.evaluate(THREADS_DM_CLICK_ACCEPT_JS));
}

async function preflightComposerState(page, { allowAccept = true } = {}) {
  const composer = page.locator('div[contenteditable="true"][role="textbox"]');
  const count = await composer.count();
  if (count === 1) {
    const box = composer.first();
    if ((await composerText(box)).trim()) throw new Error("THREADS_DM_COMPOSER_NOT_EMPTY");
    return { acceptPending: false };
  }
  if (count === 0 && allowAccept) {
    const acceptCount = await countScopedAcceptButtons(page);
    if (acceptCount === 1) return { acceptPending: true };
  }
  throw new Error("THREADS_DM_COMPOSER_AMBIGUOUS");
}

function createCodedError(code, message = code) {
  const error = /** @type {Error & {code?: string}} */ (new Error(message));
  error.code = code;
  return error;
}

// A conversation still sitting in Requests has no composer until its
// request is accepted (live-probed: only Block/Delete/Accept). Accepting
// uses a strictly pane-scoped button and is only allowed when allowAccept
// is true; anything else stays ambiguous. If Accept is attempted/clicked
// but the composer still does not appear, throw THREADS_DM_ACCEPT_FAILED
// (nothing was typed) so the caller can release the reservation.
async function ensureComposerState(page, { allowAccept = true, log = null } = {}) {
  const composer = page.locator('div[contenteditable="true"][role="textbox"]');
  let count = await composer.count();
  if (count === 0 && allowAccept) {
    const acceptCount = await countScopedAcceptButtons(page);
    if (acceptCount === 1) {
      logInfo(log, "[FLOW] DM Threads: terima message request sebelum membalas");
      const clicked = await clickScopedAcceptButton(page);
      if (!clicked) throw createCodedError("THREADS_DM_ACCEPT_FAILED");
      for (let attempt = 0; attempt < 10; attempt += 1) {
        await page.waitForTimeout(500);
        count = await composer.count();
        if (count === 1) break;
        if (count > 1) throw createCodedError("THREADS_DM_ACCEPT_FAILED");
      }
      if (count !== 1) throw createCodedError("THREADS_DM_ACCEPT_FAILED");
    }
  }
  if (count !== 1) throw new Error("THREADS_DM_COMPOSER_AMBIGUOUS");
  return composer.first();
}

async function composerText(composer) {
  return String(
    await composer.evaluate((node) => {
      const box = /** @type {any} */ (node);
      return box.value || box.innerText || "";
    }),
  );
}

/**
 * Sends text in the conversation already open on the page. Callers position
 * the page first (openThreadsDmThread or openThreadsDmByUsername) and pass
 * the expected username (required) and optionally threadUrl for URL binding.
 * @param {any} page
 * @param {string} text
 * @param {{threadUrl?: string | null, username?: string, beforeSubmit?: any, onSubmitted?: any, allowAccept?: boolean, log?: any}} options
 */
async function sendThreadsDmText(
  page,
  text,
  {
    threadUrl = null,
    username = "",
    beforeSubmit,
    onSubmitted,
    allowAccept = true,
    log = null,
  } = {},
) {
  requireFunctions(beforeSubmit, onSubmitted);
  const message = String(text || "").trim();
  if (!message || message.length > MAX_MESSAGE_CHARS) throw new Error("THREADS_DM_MESSAGE_INVALID");
  const expected = normalizeThreadsUsername(username);
  if (!isValidThreadsDmUsername(expected)) throw new Error("THREADS_DM_USERNAME_INVALID");
  const normalizedThread = threadUrl ? normalizeThreadsDmThreadUrl(threadUrl) : null;
  if (threadUrl && !normalizedThread) throw new Error("THREADS_DM_THREAD_URL_INVALID");

  // Preflight without mutation: never click Accept before beforeSubmit() succeeds.
  assertDmPageReady(page);
  if (normalizedThread && normalizeThreadsDmThreadUrl(page.url()) !== normalizedThread)
    throw new Error("THREADS_DM_THREAD_MISMATCH");
  if (!(await assertThreadsDmRecipient(page, expected)))
    throw new Error("THREADS_DM_RECIPIENT_MISMATCH");
  const { acceptPending } = await preflightComposerState(page, { allowAccept });

  const reserved = await beforeSubmit();
  if (!reserved) throw new Error("THREADS_DM_ATTEMPT_BLOCKED");
  logInfo(log, "[FLOW] DM Threads: reservasi attempt diterima");

  try {
    assertDmPageReady(page);
    if (normalizedThread && normalizeThreadsDmThreadUrl(page.url()) !== normalizedThread)
      throw new Error("THREADS_DM_THREAD_MISMATCH");
    if (!(await assertThreadsDmRecipient(page, expected)))
      throw new Error("THREADS_DM_RECIPIENT_MISMATCH");

    let composer;
    if (acceptPending) {
      composer = await ensureComposerState(page, { allowAccept, log });
      assertDmPageReady(page);
      if (normalizedThread && normalizeThreadsDmThreadUrl(page.url()) !== normalizedThread)
        throw new Error("THREADS_DM_THREAD_MISMATCH");
      if (!(await assertThreadsDmRecipient(page, expected)))
        throw new Error("THREADS_DM_RECIPIENT_MISMATCH");
      composer = await composerState(page);
    } else {
      composer = await composerState(page);
    }
    if ((await composerText(composer)).trim()) throw new Error("THREADS_DM_COMPOSER_NOT_EMPTY");

    // Snapshot messages after any Accept and before typing so post-send
    // verification proves a NEW outgoing bubble appeared rather than matching
    // an older identical bubble.
    await scrollDmToBottom(page);
    await page.waitForTimeout(500);
    const rawBefore = await page.evaluate(THREADS_DM_MESSAGES_JS);
    const beforeRows = Array.isArray(rawBefore) ? rawBefore.map((row) => ({ ...row })) : [];

    await composer.click();
    await page.keyboard.insertText(message);
    const typed = await composerText(composer);
    if (typed.trim() !== message) throw new Error("THREADS_DM_COMPOSER_TEXT_MISMATCH");
    logInfo(log, `[FLOW] DM Threads: ${message.length} char terverifikasi di composer`);
    await page.keyboard.press("Enter");
    logInfo(log, "[FLOW] DM Threads: Enter dikirim, menunggu composer kosong");
    await page.waitForFunction(() => {
      const node = document.querySelector('div[contenteditable="true"][role="textbox"]');
      return Boolean(node && !String(node.textContent || "").trim());
    });
    // A fresh conversation resolves to /messages/t/<id> after the first send.
    for (
      let attempt = 0;
      attempt < 10 && !normalizedThread && !normalizeThreadsDmThreadUrl(page.url());
      attempt += 1
    ) {
      await page.waitForTimeout(500);
    }

    const observedUrl = normalizeThreadsDmThreadUrl(page.url());
    const finalUrl = observedUrl || normalizedThread || `${THREADS_DM_BASE_URL}/new/@${expected}`;
    const urlMatches = Boolean(
      !isThreadsLoginUrl(page.url()) &&
      (normalizedThread ? observedUrl === normalizedThread : Boolean(observedUrl)),
    );
    const recipientMatches = urlMatches && (await assertThreadsDmRecipient(page, expected));

    let verifiedMessageId = null;
    if (urlMatches && recipientMatches) {
      const { messages: beforeMessages } = mapMessageRows(beforeRows, observedUrl);
      const beforeIds = new Set(beforeMessages.map((item) => item.messageId));
      const beforeOutgoingCount = beforeMessages.filter(
        (item) => item.text === message && item.isOutgoing && item.directionVerified,
      ).length;

      for (let attempt = 0; attempt < 6; attempt += 1) {
        if (normalizeThreadsDmThreadUrl(page.url()) !== observedUrl) {
          verifiedMessageId = null;
          break;
        }
        await scrollDmToBottom(page);
        await page.waitForTimeout(150);
        const rawAfter = await page.evaluate(THREADS_DM_MESSAGES_JS);
        const afterRows = Array.isArray(rawAfter) ? rawAfter : [];
        const { messages: afterMessages } = mapMessageRows(afterRows, observedUrl);
        const afterOutgoing = afterMessages.filter(
          (item) => item.text === message && item.isOutgoing && item.directionVerified,
        );
        const newBubbles = afterOutgoing.filter((item) => !beforeIds.has(item.messageId));
        if (afterOutgoing.length > beforeOutgoingCount && newBubbles.length > 0) {
          if (
            normalizeThreadsDmThreadUrl(page.url()) === observedUrl &&
            (await assertThreadsDmRecipient(page, expected))
          ) {
            verifiedMessageId = newBubbles[newBubbles.length - 1].messageId;
          }
          break;
        }
        if (attempt < 5) await page.waitForTimeout(500);
      }
    }

    const deliveryVerified = Boolean(verifiedMessageId);
    const messageId = deliveryVerified ? verifiedMessageId : null;
    const saved = await onSubmitted(deliveryVerified);
    if (!saved) {
      const error = /** @type {Error & {code?: string}} */ (
        new Error("Pencatatan status submit tidak berhasil; reservasi harus diperiksa")
      );
      error.code = "THREADS_DM_SUBMIT_UNCERTAIN";
      throw error;
    }
    logInfo(log, `[FLOW] DM Threads: submit dicatat, terverifikasi=${deliveryVerified}`);
    return {
      status: deliveryVerified ? "submitted" : "unverified",
      threadUrl: finalUrl,
      deliveryVerified,
      messageId,
    };
  } catch (error) {
    const code = error && /** @type {Error & {code?: string}} */ (error).code;
    if (code === "THREADS_DM_SUBMIT_UNCERTAIN" || code === "THREADS_DM_ACCEPT_FAILED") {
      throw error;
    }
    const wrapped = /** @type {Error & {code?: string, cause?: unknown}} */ (
      new Error("THREADS_DM_SUBMIT_UNCERTAIN")
    );
    wrapped.code = "THREADS_DM_SUBMIT_UNCERTAIN";
    wrapped.cause = error;
    throw wrapped;
  }
}

module.exports = {
  MAX_MESSAGE_CHARS,
  THREADS_DM_BASE_URL,
  THREADS_DM_NEW_URL,
  THREADS_DM_HEADER_JS,
  THREADS_DM_INBOX_JS,
  THREADS_DM_MESSAGES_JS,
  THREADS_DM_SCROLL_BOTTOM_JS,
  THREADS_DM_FIND_ACCEPT_JS,
  THREADS_DM_CLICK_ACCEPT_JS,
  assertThreadsDmRecipient,
  classifyThreadsDmMessage,
  composerState,
  ensureComposerState,
  isValidThreadsDmUsername,
  normalizeThreadsDmThreadUrl,
  normalizeThreadsUsername,
  openThreadsDmByUsername,
  openThreadsDmThread,
  readThreadsDmHeaderUsername,
  readThreadsDmInbox,
  readThreadsDmMessages,
  sendThreadsDmText,
};
