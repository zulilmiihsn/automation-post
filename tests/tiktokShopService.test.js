const crypto = require("node:crypto");
const tiktokShopService = require("../src/services/tiktokShopService");

describe("tiktokShopService", () => {
  test("getStatus reports missing env vars cleanly without leaking secrets", () => {
    const status = tiktokShopService.getStatus({});
    expect(status.configured).toBe(false);
    expect(status.missingEnv).toEqual([
      "TIKTOK_SHOP_APP_KEY",
      "TIKTOK_SHOP_APP_SECRET",
      "TIKTOK_SHOP_ACCESS_TOKEN",
      "TIKTOK_SHOP_CIPHER",
    ]);

    const okStatus = tiktokShopService.getStatus({
      TIKTOK_SHOP_APP_KEY: "tt_key_9988",
      TIKTOK_SHOP_APP_SECRET: "tt_secret_hidden",
      TIKTOK_SHOP_ACCESS_TOKEN: "tt_token_hidden",
      TIKTOK_SHOP_CIPHER: "ROW_CIPHER_1",
    });
    expect(okStatus.configured).toBe(true);
    expect(JSON.stringify(okStatus)).not.toContain("tt_secret_hidden");
    expect(JSON.stringify(okStatus)).not.toContain("tt_token_hidden");
  });

  test("buildSignature follows TikTok Shop Open API v2 HMAC-SHA256 spec", () => {
    const appSecret = "my_app_secret";
    const path = "/product/202309/products/search";
    const bodyString = '{"status":"ACTIVATE","title_keyword":"helm"}';
    const queryParams = {
      timestamp: 1730000000,
      app_key: "app_123",
      shop_cipher: "cipher_xyz",
      page_size: 12,
      sign: "ignored",
      access_token: "ignored",
    };

    const expectedBase = `${appSecret}${path}app_keyapp_123page_size12shop_ciphercipher_xyztimestamp1730000000${bodyString}${appSecret}`;
    const expected = crypto
      .createHmac("sha256", appSecret)
      .update(expectedBase, "utf8")
      .digest("hex");

    expect(tiktokShopService.buildSignature({ appSecret, path, queryParams, bodyString })).toBe(
      expected,
    );
  });

  test("searchProducts fails closed with 503 when credentials are absent", async () => {
    await expect(
      tiktokShopService.searchProducts({ keyword: "jaket" }, { env: {} }),
    ).rejects.toMatchObject({
      code: "TIKTOK_SHOP_NOT_CONFIGURED",
      statusCode: 503,
    });
  });

  test("searchProducts signs request, passes x-tts-access-token, and normalizes products", async () => {
    let calledUrl = "";
    let calledHeaders = null;
    const fakeFetch = async (url, init) => {
      calledUrl = url;
      calledHeaders = init.headers;
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            code: 0,
            message: "Success",
            data: {
              total_count: 1,
              next_page_token: "tok_2",
              products: [
                {
                  id: "1729384756",
                  title: "Jaket Riding Waterproof Touring",
                  status: "ACTIVATE",
                  skus: [
                    { price: { sale_price: "249000", currency: "IDR" } },
                    { price: { sale_price: "269000", currency: "IDR" } },
                  ],
                  main_images: [{ urls: ["https://p16-oec-va.ibyteimg.com/sample.jpg"] }],
                },
              ],
            },
          }),
      };
    };

    const result = await tiktokShopService.searchProducts(
      { keyword: "jaket", pageSize: 10 },
      {
        env: {
          TIKTOK_SHOP_APP_KEY: "app_123",
          TIKTOK_SHOP_APP_SECRET: "sec_456",
          TIKTOK_SHOP_ACCESS_TOKEN: "tok_789",
          TIKTOK_SHOP_CIPHER: "cipher_id",
        },
        fetchImpl: fakeFetch,
        nowMs: () => 1730000000000,
      },
    );

    const parsedUrl = new URL(calledUrl);
    expect(parsedUrl.origin).toBe("https://open-api.tiktokglobalshop.com");
    expect(parsedUrl.pathname).toBe("/product/202309/products/search");
    expect(parsedUrl.searchParams.get("sign")).toMatch(/^[a-f0-9]{64}$/);
    expect(calledHeaders["x-tts-access-token"]).toBe("tok_789");

    expect(result.nextPageToken).toBe("tok_2");
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      provider: "tiktok",
      itemId: "1729384756",
      name: "Jaket Riding Waterproof Touring",
      priceMin: 249000,
      priceMax: 269000,
      offerUrl: "https://shop.tiktok.com/view/product/1729384756",
    });
  });

  test("searchProducts fails closed when TikTok returns non-zero code", async () => {
    const fakeFetch = async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ code: 105002, message: "Invalid access token" }),
    });

    await expect(
      tiktokShopService.searchProducts(
        { keyword: "jaket" },
        {
          env: {
            TIKTOK_SHOP_APP_KEY: "app_123",
            TIKTOK_SHOP_APP_SECRET: "sec_456",
            TIKTOK_SHOP_ACCESS_TOKEN: "bad_tok",
            TIKTOK_SHOP_CIPHER: "cipher_id",
          },
          fetchImpl: fakeFetch,
        },
      ),
    ).rejects.toMatchObject({
      code: "TIKTOK_SHOP_API_ERROR",
      statusCode: 502,
    });
  });
});
