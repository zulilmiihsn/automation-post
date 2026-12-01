const { cleanFacebookPostUrl, isFacebookPostUrl } = require("../src/utils/facebookPostUrl");
const { normalizeForMatch } = require("../src/services/postUrlResolver");

describe("facebookPostUrl", () => {
  test("membersihkan tracking params pada link post", () => {
    const input =
      "https://www.facebook.com/budi/posts/123456789?__cft__[0]=abc&__tn__=%2CO&mibextid=xyz";
    expect(cleanFacebookPostUrl(input)).toBe("https://www.facebook.com/budi/posts/123456789");
  });

  test("mempertahankan story_fbid dan id pada permalink.php", () => {
    const input = "https://www.facebook.com/permalink.php?story_fbid=987&id=123&__cft__[0]=abc";
    expect(cleanFacebookPostUrl(input)).toBe(
      "https://www.facebook.com/permalink.php?story_fbid=987&id=123",
    );
  });

  test("mempertahankan fbid pada link foto", () => {
    const input = "https://www.facebook.com/photo/?fbid=555&set=a.1&__cft__[0]=abc";
    expect(cleanFacebookPostUrl(input)).toBe("https://www.facebook.com/photo/?fbid=555&set=a.1");
  });

  test("menolak URL non-Facebook", () => {
    expect(cleanFacebookPostUrl("https://evil.example/posts/1")).toBeNull();
    expect(cleanFacebookPostUrl("javascript:alert(1)")).toBeNull();
  });

  test("membedakan link postingan dari link grup", () => {
    expect(isFacebookPostUrl("https://www.facebook.com/groups/jualbeli/posts/123")).toBe(false);
    expect(isFacebookPostUrl("https://www.facebook.com/budi/posts/123")).toBe(true);
    expect(isFacebookPostUrl("https://www.facebook.com/share/p/AbCdEf/")).toBe(true);
    expect(isFacebookPostUrl("https://www.facebook.com/photo/?fbid=123")).toBe(true);
  });
});

describe("post fingerprint", () => {
  test("normalisasi membuang emoji dan tanda baca", () => {
    expect(normalizeForMatch("🔥 Sepeda Lipat — Mulus!!\nSiap pakai")).toBe(
      "sepeda lipat mulus siap pakai",
    );
  });
});
