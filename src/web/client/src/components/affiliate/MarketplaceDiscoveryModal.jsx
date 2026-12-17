import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Link2,
  Loader2,
  Package,
  Plus,
  Search,
} from "lucide-react";
import Modal from "../ui/Modal";
import { useToast } from "../ToastContext";
import { contentBankApi, isSafeHttpUrl, normalizeUrlKey } from "../../services/api/contentBank";
import styles from "./MarketplaceDiscoveryModal.module.css";

const SHOPEE_SORT_OPTIONS = [
  { value: "commission", label: "Komisi tertinggi" },
  { value: "sales", label: "Terlaris" },
  { value: "relevant", label: "Paling relevan" },
];

export default function MarketplaceDiscoveryModal({
  open,
  onClose,
  onImported,
  existingUrls = [],
  onOpenApiSettings,
}) {
  const toast = useToast();
  const [provider, setProvider] = useState("shopee");
  const [shopeeMode, setShopeeMode] = useState("search");

  const [integrations, setIntegrations] = useState(null);
  const [statusError, setStatusError] = useState("");

  const [keyword, setKeyword] = useState("");
  const [sort, setSort] = useState("commission");
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [results, setResults] = useState([]);
  const [hasSearched, setHasSearched] = useState(false);

  const [originUrl, setOriginUrl] = useState("");
  const [subIdsInput, setSubIdsInput] = useState("");
  const [shortlinkBusy, setShortlinkBusy] = useState(false);
  const [shortlinkError, setShortlinkError] = useState("");
  const [shortlinkData, setShortlinkData] = useState(null);
  const [shortlinkName, setShortlinkName] = useState("");

  const [importingKey, setImportingKey] = useState("");
  const [importedKeys, setImportedKeys] = useState(() => new Set());

  const existingUrlSet = useMemo(
    () => new Set(existingUrls.map((url) => normalizeUrlKey(url))),
    [existingUrls],
  );

  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    contentBankApi
      .getAffiliateIntegrationsStatus()
      .then((data) => {
        if (!active) return;
        setIntegrations(data || null);
        setStatusError("");
      })
      .catch((err) => {
        if (!active) return;
        const msg = err?.message || "Gagal memuat status integrasi API";
        setStatusError(msg);
        toast?.error(msg);
      });
    return () => {
      active = false;
    };
  }, [open, toast]);

  const statusLoading = open && !integrations && !statusError;

  const activeStatus = provider === "shopee" ? integrations?.shopee : integrations?.tiktok;
  const isConfigured = Boolean(activeStatus?.configured);

  const handleSwitchProvider = (nextProvider) => {
    setProvider(nextProvider);
    setSearchError("");
    setResults([]);
    setHasSearched(false);
  };

  const handleSearch = async (event) => {
    event.preventDefault();
    const q = keyword.trim();
    if (!q) {
      setSearchError("Masukkan kata kunci produk terlebih dahulu.");
      return;
    }
    setSearching(true);
    setSearchError("");
    setHasSearched(true);
    try {
      const data =
        provider === "shopee"
          ? await contentBankApi.searchShopeeAffiliate({ q, sort, limit: 12, page: 1 })
          : await contentBankApi.searchTikTokShop({ q, limit: 12 });
      setResults(Array.isArray(data?.items) ? data.items : []);
    } catch (err) {
      setResults([]);
      setSearchError(err.message || "Gagal mencari produk marketplace.");
    } finally {
      setSearching(false);
    }
  };

  const handleGenerateShortlink = async (event) => {
    event.preventDefault();
    const cleanUrl = originUrl.trim();
    if (!cleanUrl) {
      setShortlinkError("Tempel URL produk Shopee terlebih dahulu.");
      return;
    }
    setShortlinkBusy(true);
    setShortlinkError("");
    setShortlinkData(null);
    try {
      const subIds = subIdsInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const data = await contentBankApi.createShopeeShortLink({ originUrl: cleanUrl, subIds });
      setShortlinkData(data);
    } catch (err) {
      setShortlinkError(err.message || "Gagal membuat shortlink Shopee.");
    } finally {
      setShortlinkBusy(false);
    }
  };

  const handleImportOffer = async (offer) => {
    const offerUrl = offer.offerUrl || offer.productUrl;
    const key = normalizeUrlKey(offerUrl);
    if (!offerUrl || importingKey) return;
    setImportingKey(key);
    try {
      const res = await contentBankApi.importMarketplaceItem({
        provider: offer.provider || provider,
        name: offer.name,
        url: offerUrl,
        commission: offer.commissionText || "",
        keywords: offer.suggestedKeywords || "",
        talkingPoints: offer.talkingPoints || "",
        score: offer.suggestedScore ?? 75,
        imageUrl: offer.imageUrl || "",
      });
      setImportedKeys((prev) => new Set(prev).add(key));
      toast?.success(
        res?.imageNotice
          ? `Disimpan ke Daftar Link (${res.imageNotice})`
          : "Disimpan ke Daftar Link",
      );
      await onImported?.();
    } catch (err) {
      toast?.error(err.message || "Gagal menyimpan produk");
    } finally {
      setImportingKey("");
    }
  };

  const handleImportShortlink = async () => {
    if (!shortlinkData?.shortLink) return;
    const finalName = shortlinkName.trim() || "Produk Shopee Affiliate";
    const key = normalizeUrlKey(shortlinkData.shortLink);
    setImportingKey(key);
    try {
      await contentBankApi.importMarketplaceItem({
        provider: "shopee",
        name: finalName,
        url: shortlinkData.shortLink,
        score: 75,
      });
      setImportedKeys((prev) => new Set(prev).add(key));
      toast?.success("Shortlink disimpan ke Daftar Link");
      await onImported?.();
    } catch (err) {
      toast?.error(err.message || "Gagal menyimpan shortlink");
    } finally {
      setImportingKey("");
    }
  };

  const handleCopyShortlink = async () => {
    if (!shortlinkData?.shortLink) return;
    try {
      await navigator.clipboard.writeText(shortlinkData.shortLink);
      toast?.success("Shortlink disalin");
    } catch {
      toast?.error("Gagal menyalin shortlink");
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Cari Produk" size="lg">
      <div className={styles.wrapper}>
        <div className={styles.topRow}>
          <div className={styles.tabs} role="tablist" aria-label="Pilih marketplace">
            <button
              type="button"
              role="tab"
              aria-selected={provider === "shopee"}
              className={`${styles.tabBtn} ${provider === "shopee" ? styles.tabBtnActive : ""}`}
              onClick={() => handleSwitchProvider("shopee")}
            >
              <span
                className={`${styles.statusDot} ${integrations?.shopee?.configured ? styles.statusDotReady : ""}`}
                aria-hidden="true"
              />
              <span>Shopee</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={provider === "tiktok"}
              className={`${styles.tabBtn} ${provider === "tiktok" ? styles.tabBtnActive : ""}`}
              onClick={() => handleSwitchProvider("tiktok")}
            >
              <span
                className={`${styles.statusDot} ${integrations?.tiktok?.configured ? styles.statusDotReady : ""}`}
                aria-hidden="true"
              />
              <span>TikTok Shop</span>
            </button>
          </div>

          <span className={`${styles.statusBadge} ${isConfigured ? styles.statusBadgeReady : ""}`}>
            {statusLoading ? (
              <>
                <Loader2 size={12} className={styles.spin} aria-hidden="true" />
                <span>Cek...</span>
              </>
            ) : isConfigured ? (
              <>
                <Check size={12} aria-hidden="true" />
                <span>Aktif</span>
              </>
            ) : (
              <>
                <KeyRound size={12} aria-hidden="true" />
                <span>Belum aktif</span>
              </>
            )}
          </span>
        </div>

        {!statusLoading && activeStatus && !isConfigured ? (
          <div className={styles.setupCenter}>
            <span className={styles.setupIcon} aria-hidden="true">
              <KeyRound size={20} />
            </span>
            <strong className={styles.setupCenterTitle}>{activeStatus.label} belum aktif</strong>
            <div className={styles.setupActions}>
              {onOpenApiSettings && (
                <button
                  type="button"
                  className={styles.primaryBtn}
                  onClick={() => {
                    onClose?.();
                    onOpenApiSettings(provider);
                  }}
                >
                  <KeyRound size={13} aria-hidden="true" />
                  <span>Atur API Key</span>
                </button>
              )}
              {isSafeHttpUrl(activeStatus.docsUrl) && (
                <a
                  href={activeStatus.docsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.secondaryBtn}
                >
                  <span>Portal</span>
                  <ExternalLink size={12} aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        ) : (
          <>
            {provider === "shopee" && (
              <div className={styles.subModeBar}>
                <button
                  type="button"
                  className={`${styles.subModeBtn} ${shopeeMode === "search" ? styles.subModeBtnActive : ""}`}
                  onClick={() => setShopeeMode("search")}
                >
                  <Search size={12} aria-hidden="true" />
                  <span>Cari Produk</span>
                </button>
                <button
                  type="button"
                  className={`${styles.subModeBtn} ${shopeeMode === "shortlink" ? styles.subModeBtnActive : ""}`}
                  onClick={() => setShopeeMode("shortlink")}
                >
                  <Link2 size={12} aria-hidden="true" />
                  <span>Shortlink</span>
                </button>
              </div>
            )}

            {(provider === "tiktok" || shopeeMode === "search") && (
              <>
                <form className={styles.searchForm} onSubmit={handleSearch}>
                  <input
                    type="text"
                    className={styles.input}
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    placeholder={
                      provider === "shopee"
                        ? "Cari produk Shopee (mis. helm bogo, jaket motor)..."
                        : "Cari produk katalog TikTok Shop..."
                    }
                    disabled={!isConfigured || searching}
                  />

                  {provider === "shopee" && (
                    <select
                      className={styles.select}
                      value={sort}
                      onChange={(e) => setSort(e.target.value)}
                      disabled={!isConfigured || searching}
                      aria-label="Urutkan hasil Shopee"
                    >
                      {SHOPEE_SORT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  )}

                  <button
                    type="submit"
                    className={styles.primaryBtn}
                    disabled={!isConfigured || searching}
                  >
                    {searching ? (
                      <Loader2 size={14} className={styles.spin} aria-hidden="true" />
                    ) : (
                      <Search size={14} aria-hidden="true" />
                    )}
                    <span>Cari</span>
                  </button>
                </form>

                {searchError && (
                  <div className={styles.errorBox} role="alert">
                    <AlertCircle size={15} aria-hidden="true" />
                    <span>{searchError}</span>
                  </div>
                )}

                {hasSearched && !searching && !searchError && results.length === 0 && (
                  <div className={styles.emptyState}>
                    Tidak ada produk ditemukan untuk kata kunci tersebut.
                  </div>
                )}

                {results.length > 0 && (
                  <div className={styles.resultGrid}>
                    {results.map((item) => {
                      const targetUrl = item.offerUrl || item.productUrl;
                      const key = normalizeUrlKey(targetUrl);
                      const alreadySaved = existingUrlSet.has(key) || importedKeys.has(key);
                      const isBusy = importingKey === key;

                      return (
                        <article key={item.itemId || key} className={styles.productCard}>
                          <div className={styles.productTop}>
                            {isSafeHttpUrl(item.imageUrl) ? (
                              <img
                                src={item.imageUrl}
                                alt={item.name}
                                className={styles.productThumb}
                                loading="lazy"
                              />
                            ) : (
                              <div className={styles.productThumbEmpty} aria-hidden="true">
                                <Package size={18} />
                              </div>
                            )}
                            <div className={styles.productMeta}>
                              <h4 className={styles.productTitle}>{item.name}</h4>
                              {item.priceText && (
                                <span className={styles.productPrice}>{item.priceText}</span>
                              )}
                              <div className={styles.badgeRow}>
                                {item.commissionText && (
                                  <span className={`${styles.pill} ${styles.pillCommission}`}>
                                    Komisi {item.commissionText}
                                  </span>
                                )}
                                {item.sales > 0 && (
                                  <span className={styles.pill}>
                                    Terjual {item.sales.toLocaleString("id-ID")}
                                  </span>
                                )}
                                {item.rating > 0 && (
                                  <span className={styles.pill}>
                                    Rating {item.rating.toFixed(1)}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className={styles.productFooter}>
                            {isSafeHttpUrl(targetUrl) ? (
                              <a
                                href={targetUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={styles.openLink}
                              >
                                <span>Lihat produk</span>
                                <ExternalLink size={11} aria-hidden="true" />
                              </a>
                            ) : (
                              <span />
                            )}

                            <button
                              type="button"
                              className={alreadySaved ? styles.secondaryBtn : styles.primaryBtn}
                              onClick={() => handleImportOffer(item)}
                              disabled={alreadySaved || Boolean(importingKey)}
                            >
                              {isBusy ? (
                                <Loader2 size={13} className={styles.spin} aria-hidden="true" />
                              ) : alreadySaved ? (
                                <Check size={13} aria-hidden="true" />
                              ) : (
                                <Plus size={13} aria-hidden="true" />
                              )}
                              <span>{alreadySaved ? "Tersimpan" : "Simpan"}</span>
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </>
            )}

            {provider === "shopee" && shopeeMode === "shortlink" && (
              <form className={styles.shortlinkForm} onSubmit={handleGenerateShortlink}>
                <div className={styles.field}>
                  <label htmlFor="shopee-origin-url" className={styles.label}>
                    URL Produk Shopee
                  </label>
                  <input
                    id="shopee-origin-url"
                    type="url"
                    className={styles.input}
                    value={originUrl}
                    onChange={(e) => setOriginUrl(e.target.value)}
                    placeholder="https://shopee.co.id/..."
                    disabled={!isConfigured || shortlinkBusy}
                  />
                </div>

                <div className={styles.field}>
                  <label htmlFor="shopee-subids" className={styles.label}>
                    Sub ID Pelacakan (opsional, pisah koma, maks 5)
                  </label>
                  <input
                    id="shopee-subids"
                    type="text"
                    className={styles.input}
                    value={subIdsInput}
                    onChange={(e) => setSubIdsInput(e.target.value)}
                    placeholder="threads, promo_malam"
                    disabled={!isConfigured || shortlinkBusy}
                  />
                </div>

                <div>
                  <button
                    type="submit"
                    className={styles.primaryBtn}
                    disabled={!isConfigured || shortlinkBusy}
                  >
                    {shortlinkBusy ? (
                      <Loader2 size={14} className={styles.spin} aria-hidden="true" />
                    ) : (
                      <Link2 size={14} aria-hidden="true" />
                    )}
                    <span>Buat Shortlink Resmi</span>
                  </button>
                </div>

                {shortlinkError && (
                  <div className={styles.errorBox} role="alert">
                    <AlertCircle size={15} aria-hidden="true" />
                    <span>{shortlinkError}</span>
                  </div>
                )}

                {shortlinkData?.shortLink && (
                  <div className={styles.shortlinkResult}>
                    <div className={styles.shortlinkUrlRow}>
                      <span className={styles.shortlinkUrl}>{shortlinkData.shortLink}</span>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        onClick={handleCopyShortlink}
                      >
                        <Copy size={13} aria-hidden="true" />
                        <span>Salin</span>
                      </button>
                    </div>

                    <div className={styles.shortlinkUrlRow}>
                      <input
                        type="text"
                        className={styles.input}
                        value={shortlinkName}
                        onChange={(e) => setShortlinkName(e.target.value)}
                        placeholder="Nama produk untuk disimpan ke Daftar Link..."
                      />
                      <button
                        type="button"
                        className={styles.primaryBtn}
                        onClick={handleImportShortlink}
                        disabled={Boolean(importingKey)}
                      >
                        <Plus size={13} aria-hidden="true" />
                        <span>Simpan</span>
                      </button>
                    </div>
                  </div>
                )}
              </form>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
