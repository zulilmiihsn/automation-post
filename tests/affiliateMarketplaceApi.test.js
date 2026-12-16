const AffiliateMarketplaceController = require("../src/web/controllers/AffiliateMarketplaceController");
const DataService = require("../src/web/services/dataService");
const mcpServer = require("../scripts/mcp-server");

function createMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

describe("AffiliateMarketplaceController & Local MCP Server", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test("getIntegrationsStatus returns shopee and tiktok status objects", async () => {
    const res = createMockRes();
    await AffiliateMarketplaceController.getIntegrationsStatus({}, res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toHaveProperty("shopee.provider", "shopee");
    expect(res.body).toHaveProperty("tiktok.provider", "tiktok");
    expect(res.body.shopee.freeTier).toBe(true);
    expect(res.body.tiktok.freeTier).toBe(true);
  });

  test("importMarketplaceItem rejects duplicate URL with 409 unless force=true", async () => {
    jest.spyOn(DataService, "listAffiliateItems").mockResolvedValue([
      {
        id: 42,
        name: "Helm Existing",
        url: "https://s.shopee.co.id/existing1",
      },
    ]);
    const createSpy = jest.spyOn(DataService, "createAffiliateItem").mockResolvedValue({
      id: 43,
      name: "Helm New",
      url: "https://s.shopee.co.id/existing1",
      program: "shopee",
    });

    const dupRes = createMockRes();
    await AffiliateMarketplaceController.importMarketplaceItem(
      {
        body: {
          provider: "shopee",
          name: "Helm New",
          url: "https://s.shopee.co.id/existing1/",
          downloadImage: false,
        },
      },
      dupRes,
    );
    expect(dupRes.statusCode).toBe(409);
    expect(dupRes.body.code).toBe("AFFILIATE_DUPLICATE_URL");
    expect(createSpy).not.toHaveBeenCalled();

    const forceRes = createMockRes();
    await AffiliateMarketplaceController.importMarketplaceItem(
      {
        body: {
          provider: "shopee",
          name: "Helm New",
          url: "https://s.shopee.co.id/existing1",
          commission: "8.5%",
          downloadImage: false,
          force: true,
        },
      },
      forceRes,
    );
    expect(forceRes.statusCode).toBe(201);
    expect(forceRes.body.imported).toBe(true);
    expect(createSpy).toHaveBeenCalledTimes(1);
  });

  test("downloadVerifiedMarketplaceImage blocks non-CDN hosts (SSRF guard)", async () => {
    const result = await AffiliateMarketplaceController.downloadVerifiedMarketplaceImage(
      "https://127.0.0.1/secret.jpg",
    );
    expect(result.imagePath).toBeNull();
    expect(result.imageNotice).toContain("CDN resmi");
  });

  test("local MCP server handles initialize, tools/list, and tools/call cleanly", async () => {
    const initResp = await mcpServer.handleJsonRpcMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {},
    });
    expect(initResp.result.serverInfo.name).toBe("larisposting-affiliate-mcp");

    const listResp = await mcpServer.handleJsonRpcMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {},
    });
    const toolNames = listResp.result.tools.map((t) => t.name);
    expect(toolNames).toEqual(
      expect.arrayContaining([
        "affiliate_integrations_status",
        "shopee_search_offers",
        "shopee_generate_shortlink",
        "tiktok_search_products",
        "affiliate_vault_list",
        "affiliate_vault_import",
      ]),
    );

    const statusResp = await mcpServer.handleJsonRpcMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "affiliate_integrations_status", arguments: {} },
    });
    expect(statusResp.result.isError).toBe(false);
    const parsedStatus = JSON.parse(statusResp.result.content[0].text);
    expect(parsedStatus.shopee.provider).toBe("shopee");
    expect(parsedStatus.tiktok.provider).toBe("tiktok");

    const failClosedResp = await mcpServer.handleJsonRpcMessage(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "shopee_search_offers", arguments: { keyword: "helm" } },
      },
      {
        shopeeAffiliateService: {
          searchProductOffers: async () => {
            const err = new Error("Belum dikonfigurasi");
            err.code = "SHOPEE_AFFILIATE_NOT_CONFIGURED";
            throw err;
          },
        },
      },
    );
    expect(failClosedResp.result.isError).toBe(true);
    expect(JSON.parse(failClosedResp.result.content[0].text).code).toBe(
      "SHOPEE_AFFILIATE_NOT_CONFIGURED",
    );
  });
});
