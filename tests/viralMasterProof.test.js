const {
  findProvenMaster,
  readFacebookMasterCandidates,
  readFacebookTimelineResponse,
} = require("../src/services/viralMasterProof");

const started = 1700000000123;
const opts = {
  actor: "Penjual Uji",
  text: "Motor uji\nHarga 10 juta",
  publishStartedAt: started,
  observedAt: started + 12000,
  beforePostIds: ["old-id"],
};
const post = {
  postId: "new-id",
  actor: opts.actor,
  text: opts.text,
  creationTime: 1700000002,
  permalink: "https://www.facebook.com/test/posts/123?tracking=example",
};

test("membaca fixture JSON feed dan menolak bentuk data yang berubah", () => {
  const node = {
    __typename: "Story",
    __isFeedUnit: "Story",
    post_id: post.postId,
    creation_time: post.creationTime,
    permalink_url: post.permalink,
    actors: [{ name: post.actor }],
    comet_sections: { content: { story: { message: { text: post.text } } } },
  };
  const json = {
    require: [{ result: { data: { user: { timeline_list_feed_units: { edges: [{ node }] } } } } }],
  };
  expect(findProvenMaster(readFacebookMasterCandidates(json), opts)).toEqual({
    postId: "new-id",
    postUrl: "https://www.facebook.com/test/posts/123",
    createdAt: 1700000002000,
  });
  node.comet_sections = {};
  expect(findProvenMaster(readFacebookMasterCandidates(json), opts)).toBeNull();
});

test("respons timeline dibaca tanpa menyimpulkan seluruh riwayat sudah lengkap", () => {
  const node = {
    __typename: "Story",
    __isFeedUnit: "Story",
    post_id: post.postId,
    creation_time: post.creationTime,
    permalink_url: post.permalink,
    actors: [{ name: post.actor }],
    comet_sections: { content: { story: { message: { text: post.text } } } },
  };
  const line = JSON.stringify({
    data: { user: { timeline_list_feed_units: { edges: [{ node }] } } },
  });
  const query = "ProfileCometTimelineFeedRefetchQuery";
  const parsed = readFacebookTimelineResponse(query, `for (;;);${line}\n`);
  expect(parsed).toEqual([post]);
  expect(findProvenMaster(parsed, opts)).not.toBeNull();
  expect(readFacebookTimelineResponse("AnotherQuery", line)).toBeNull();
  expect(readFacebookTimelineResponse(query, `${line}\n{truncated`)).toBeNull();
  expect(readFacebookTimelineResponse(query, "")).toBeNull();
  expect(readFacebookTimelineResponse(query, "{}")).toEqual([]);
});

test("menerima tepat satu post baru dengan penulis, teks lengkap, waktu dan permalink cocok", () => {
  expect(findProvenMaster([post], opts)).toEqual({
    postId: "new-id",
    postUrl: "https://www.facebook.com/test/posts/123",
    createdAt: 1700000002000,
  });
});

test("menolak post lama identik, detik yang sama dengan klik, dan waktu masa depan", () => {
  expect(findProvenMaster([{ ...post, postId: "old-id" }], opts)).toBeNull();
  expect(findProvenMaster([{ ...post, creationTime: 1700000000 }], opts)).toBeNull();
  expect(
    findProvenMaster([{ ...post, creationTime: 1700000001 }], {
      ...opts,
      publishStartedAt: 1700000001000,
    }),
  ).toBeNull();
  expect(findProvenMaster([{ ...post, creationTime: 1700001000 }], opts)).toBeNull();
});

test("menolak beberapa kandidat baru dan metadata kandidat yang tidak lengkap", () => {
  expect(findProvenMaster([post, { ...post, postId: "other-id" }], opts)).toBeNull();
  expect(findProvenMaster([post, { ...post, postId: null }], opts)).toBeNull();
  expect(findProvenMaster([post, { ...post, postId: "other", actor: null }], opts)).toBeNull();
  expect(findProvenMaster([{ ...post, creationTime: null }], opts)).toBeNull();
  expect(
    findProvenMaster([{ ...post, permalink: "https://evil.example/test/posts/123" }], opts),
  ).toBeNull();
  expect(
    findProvenMaster([{ ...post, permalink: "https://facebook.com/groups/123/posts/456" }], opts),
  ).toBeNull();
});

test("menolak penulis atau teks berbeda dan input tanpa batas waktu / snapshot", () => {
  expect(findProvenMaster([{ ...post, actor: "Akun Lain" }], opts)).toBeNull();
  expect(findProvenMaster([{ ...post, text: "Motor uji" }], opts)).toBeNull();
  expect(findProvenMaster([post], { ...opts, beforePostIds: null })).toBeNull();
  expect(findProvenMaster([post], { ...opts, publishStartedAt: NaN })).toBeNull();
  expect(findProvenMaster([post], { ...opts, observedAt: started - 1 })).toBeNull();
});
