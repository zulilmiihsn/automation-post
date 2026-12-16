const crypto = require("node:crypto");
const shopeeAffiliateService = require("../src/services/shopeeAffiliateService");

describe("shopeeAffiliateService", () => {
  test("getStatus returns fail-closed unconfigured metadata without leaking secret", () => {
    const status = shopeeAffiliateService.getStatus({});
    expect(status.configured).toBe(false);
    expect(status.freeTier).toBe(true);
    expect(status.missingEnv).toEqual(["SHOPEE_AFFILIATE_APP_ID", "SHOPEE_AFFILIATE_SECRET"]);
    expect(status.appIdMasked).toBe("");

    const configuredStatus = shopeeAffiliateService.getStatus({
      SHOPEE_AFFILIATE_APP_ID: "1234567890",
      SHOPEE_AFFILIATE_SECRET: "super-secret-value",
    });
    expect(configuredStatus.configured).toBe(true);
    expect(configuredStatus.appIdMasked).toBe("12******90");
    expect(JSON.stringify(configuredStatus)).not.toContain("super-secret-value");
  });

  test("buildAuthHeader matches official Shopee SHA256 signing formula", () => {
    const payload = '{"query":"{ productOfferV2 { nodes { itemId } } }"}';
    const timestamp = 1730000000;
    const expectedSig = crypto
      .createHash("sha256")
      .update(`10001${timestamp}${payload}sec_key`, "utf8")
      .digest("hex");

    const header = shopeeAffiliateService.buildAuthHeader({
      appId: "10001",
      secret: "sec_key",
      payload,
      timestamp,
    });
    expect(header).toBe(`SHA256 Credential=10001,Timestamp=${timestamp},Signature=${expectedSig}`);
  });

  test("searchProductOffers fails closed with 503 when credentials are missing", async () => {
    await expect(
      shopeeAffiliateService.searchProductOffers({ keyword: "helm bogo" }, { env: {} }),
    ).rejects.toMatchObject({
      code: "SHOPEE_AFFILIATE_NOT_CONFIGURED",
      statusCode: 503,
    });
  });

  test("searchProductOffers sends signed GraphQL request and normalizes items", async () => {
    const captured = [];
    const fakeFetch = async (url, init) => {
      captured.push({ url, init });
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: {
              productOfferV2: {
                nodes: [
                  {
                    itemId: 998877,
                    productName: "Helm Bogo Retro SNI Kaca Datar",
                    commissionRate: 0.085,
                    priceMin: 125000,
                    priceMax: 155000,
                    sales: 2400,
                    ratingStar: 4.9,
                    shopName: "Helm Nusantara",
                    imageUrl: "https://down-id.img.susercontent.com/file/sample.jpg",
                    productLink: "https://shopee.co.id/product/1/998877",
                    offerLink: "https://s.shopee.co.id/abc123",
                  },
                ],
                pageInfo: { page: 1, limit: 10, hasNextPage: true },
              },
            },
          }),
      };
    };

    const result = await shopeeAffiliateService.searchProductOffers(
      { keyword: "helm bogo", sortType: "commission", limit: 10, page: 1 },
      {
        env: {
          SHOPEE_AFFILIATE_APP_ID: "123456",
          SHOPEE_AFFILIATE_SECRET: "secret-abc",
        },
        fetchImpl: fakeFetch,
        nowMs: () => 1730000000000,
      },
    );

    expect(captured).toHaveLength(1);
    expect(captured[0].url).toBe("https://open-api.affiliate.shopee.co.id/graphql");
    expect(captured[0].init.headers.Authorization).toContain(
      "SHA256 Credential=123456,Timestamp=1730000000,Signature=",
    );

    expect(result.hasNextPage).toBe(true);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      provider: "shopee",
      itemId: "998877",
      commissionPercent: 8.5,
      commissionText: "8.5%",
      offerUrl: "https://s.shopee.co.id/abc123",
    });
    expect(result.items[0].suggestedScore).toBeGreaterThanOrEqual(70);
  });

  test("searchProductOffers rejects GraphQL errors explicitly (fail-closed)", async () => {
    const fakeFetch = async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          errors: [{ message: "Invalid signature", extensions: { code: 10020 } }],
        }),
    });

    await expect(
      shopeeAffiliateService.searchProductOffers(
        { keyword: "helm" },
        {
          env: {
            SHOPEE_AFFILIATE_APP_ID: "123456",
            SHOPEE_AFFILIATE_SECRET: "wrong",
          },
          fetchImpl: fakeFetch,
        },
      ),
    ).rejects.toMatchObject({
      code: "SHOPEE_AFFILIATE_GRAPHQL_ERROR",
      statusCode: 502,
    });
  });

  test("generateShortLink rejects non-Shopee or non-HTTPS URLs (SSRF guard)", async () => {
    await expect(
      shopeeAffiliateService.generateShortLink(
        { originUrl: "http://127.0.0.1:3000/admin" },
        {
          env: {
            SHOPEE_AFFILIATE_APP_ID: "123456",
            SHOPEE_AFFILIATE_SECRET: "secret",
          },
        },
      ),
    ).rejects.toMatchObject({
      code: "INVALID_SHOPEE_URL",
      statusCode: 400,
    });

    await expect(
      shopeeAffiliateService.generateShortLink(
        { originUrl: "https://evil-shopee.example.com/item/1" },
        {
          env: {
            SHOPEE_AFFILIATE_APP_ID: "123456",
            SHOPEE_AFFILIATE_SECRET: "secret",
          },
        },
      ),
    ).rejects.toMatchObject({
      code: "INVALID_SHOPEE_URL",
      statusCode: 400,
    });
  });

  test("generateShortLink sanitizes subIds and returns shortLink", async () => {
    let sentBody = null;
    const fakeFetch = async (_url, init) => {
      sentBody = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: { generateShortLink: { shortLink: "https://s.shopee.co.id/short99" } },
          }),
      };
    };

    const res = await shopeeAffiliateService.generateShortLink(
      {
        originUrl: "https://shopee.co.id/product/123/456",
        subIds: ["threads", "promo malam!", "id3", "id4", "id5", "id6"],
      },
      {
        env: {
          SHOPEE_AFFILIATE_APP_ID: "123456",
          SHOPEE_AFFILIATE_SECRET: "secret",
        },
        fetchImpl: fakeFetch,
      },
    );

    expect(res.shortLink).toBe("https://s.shopee.co.id/short99");
    expect(res.subIds).toEqual(["threads", "promomalam", "id3", "id4", "id5"]);
    expect(sentBody.variables.input.subIds).toHaveLength(5);
  });
});
