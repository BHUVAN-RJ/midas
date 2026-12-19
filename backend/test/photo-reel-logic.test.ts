// Photo Reel's behaviour (founder, 2026-12-18/19; docs/primitives/photo-reel/). Runs the voice tools
// and the page's own SidekickLogic on the sample records: me (Bhuvan), Aman (a space I own) and
// Priya (her space; she invited me). My post p1 sits in both spaces.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadToolsScript } from "../scripts/bundle-tools.mjs";

const SIDEKICK_ID = "photo-reel";
const folder = new URL(`../../sidekicks/${SIDEKICK_ID}/`, import.meta.url);
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));
const loaded = loadToolsScript(readFileSync(new URL("tools.js", folder), "utf8"));
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;
const logic = tools.logic;
const NOW = logic.SAMPLES.now;
const AMAN = "sp_aaaaaaaaaaaa";
const PRIYA = "sp_pppppppppppp";

type Value = Record<string, any>;
type Op = { op: string; key: string; value?: Value };
type Answer = { ops?: Op[]; refused?: string; result: { text: string } };
type Record_ = { key: string; value: Value };

function samples(): Record_[] {
  return JSON.parse(JSON.stringify(logic.SAMPLES.records));
}

function withSetting(records: Record_[], key: string, value: string): Record_[] {
  const others = records.filter(function isNotSettings(record) {
    return record.key !== "settings:self";
  });
  return [...others, { key: "settings:self", value: { [key]: value } }];
}

function call(verb: string, input: Value, records: Record_[] = samples()): Answer {
  return tools.handlers[verb](input, records, NOW);
}

function setsWithPrefix(answer: Answer, inner: string): Op[] {
  const ops = answer.ops ?? [];
  return ops.filter(function isSharedSet(change) {
    return change.op === "set" && /^~sp_[A-Za-z0-9]+\//.test(change.key) && change.key.split("/")[1].startsWith(inner);
  });
}

function spaceOf(key: string): string {
  return key.slice(1, key.indexOf("/"));
}

describe("who sees whom: one space of two per friendship (founder 2026-12-19: sharing = mutual)", () => {
  it("a post goes into every friend space under one id, with my own person id in each", () => {
    const answer = call("post", { caption: "Sunset", media: [{ file: "file:n1", kind: "photo", thumb: null, w: null, h: null }] });
    const posts = setsWithPrefix(answer, "post:");
    expect(posts.map((change) => spaceOf(change.key)).sort()).toEqual([AMAN, PRIYA]);
    const ids = new Set(posts.map((change) => change.key.split("/")[1]));
    expect(ids.size).toBe(1);
    const byInSpace = Object.fromEntries(posts.map((change) => [spaceOf(change.key), change.value?.by]));
    expect(byInSpace).toEqual({ [AMAN]: "pme", [PRIYA]: "pbh" });
  });

  it("a comment on a friend's post is written only into our space, so their other friends never see it", () => {
    const answer = call("comment", { person: "Aman", text: "So good" });
    const comments = setsWithPrefix(answer, "comment:");
    expect(comments.map((change) => spaceOf(change.key))).toEqual([AMAN]);
    expect(comments[0].value?.post).toBe("a1");
    expect(comments[0].value?.notify).toContain("So good");
  });

  it("adding a friend makes a new space of exactly two people and waits to invite them", () => {
    const answer = call("add_friend", { name: "sam" });
    const people = setsWithPrefix(answer, "person:");
    expect(people.length).toBe(2);
    expect(new Set(people.map((change) => spaceOf(change.key))).size).toBe(1);
    const spaceId = spaceOf(people[0].key);
    expect([AMAN, PRIYA]).not.toContain(spaceId);
    expect(people.map((change) => change.value?.name).sort()).toEqual(["Bhuvan", "Sam"]);
    const pending = (answer.ops ?? []).filter((change) => change.key.startsWith("pending:"));
    expect(pending.length).toBe(1);
    expect(pending[0].value).toMatchObject({ kind: "invite", spaceId });
  });

  it("friends.seeOld: a new friend gets my earlier posts (all), without a push, or none (new)", () => {
    const all = setsWithPrefix(call("add_friend", { name: "Sam" }, withSetting(samples(), "friends.seeOld", "all")), "post:");
    expect(all.map((change) => change.key.split("/")[1])).toEqual(["post:p1"]);
    expect(all[0].value?.notify).toBeUndefined();
    const none = setsWithPrefix(call("add_friend", { name: "Sam" }, withSetting(samples(), "friends.seeOld", "new")), "post:");
    expect(none).toEqual([]);
  });

  it("removing: the owner removes the friend; in the friend's space I leave", () => {
    const aman = call("remove_friend", { name: "Aman" });
    expect(aman.ops?.[0].value).toMatchObject({ kind: "remove", spaceId: AMAN, personId: "pam" });
    const priya = call("remove_friend", { name: "Priya" });
    expect(priya.ops?.[0].value).toMatchObject({ kind: "leave", spaceId: PRIYA });
  });

  it("a guest on the web cannot add friends", () => {
    const records = samples().map(function asGuest(record) {
      return record.key === `space:${PRIYA}` ? { key: record.key, value: { ...record.value, guest: true } } : record;
    });
    expect(call("add_friend", { name: "Sam" }, records).refused).toBe("guest");
  });
});

describe("comments are seen by everyone who sees the post (founder, 2026-12-18)", () => {
  it("my page copies a friend's comment on my post into my other friend spaces, naming the original", () => {
    const ops = logic.commentCopyOps(samples());
    const copyOfC1 = ops.find((change: Op) => change.key === `~${PRIYA}/comment:c1`);
    expect(copyOfC1?.value).toMatchObject({ by: "pbh", post: "p1", text: "Unreal", copyOf: { space: AMAN, key: "comment:c1" } });
    const keys = ops.map((change: Op) => change.key).sort();
    expect(keys).toEqual([`~${AMAN}/comment:c2`, `~${AMAN}/comment:c3`, `~${PRIYA}/comment:c1`]);
  });

  it("copies are not counted twice, and a copy leaves when its original is deleted", () => {
    const withCopies = logic.recordsAfter(samples(), logic.commentCopyOps(samples()));
    const p1 = logic.view(withCopies, NOW).posts.find((post: Value) => post.id === "p1");
    expect(p1.commentCount).toBe(3);
    expect(logic.commentCopyOps(withCopies)).toEqual([]);
    const originalGone = withCopies.filter((record: Record_) => record.key !== `~${AMAN}/comment:c1`);
    expect(logic.commentCopyOps(originalGone)).toEqual([{ op: "delete", key: `~${PRIYA}/comment:c1` }]);
  });

  it("a reply on my post goes to every space with the post, and only the person replied to is pinged", () => {
    const answer = call("reply", { person: "Priya", text: "The rim trail" });
    const replies = setsWithPrefix(answer, "comment:");
    expect(replies.map((change) => spaceOf(change.key)).sort()).toEqual([AMAN, PRIYA]);
    for (const change of replies) {
      expect(change.value?.replyTo).toBe("c3");
      expect(Boolean(change.value?.notify)).toBe(spaceOf(change.key) === PRIYA);
    }
  });
});

describe("delete means hide; only the author deletes (founder, 2026-11-28; server rule 2026-12-19)", () => {
  it("deleting my post hides it first, removes it from every space, and Undo puts it back without a push", () => {
    const records = samples();
    const answer = call("delete_post", { person: null }, records);
    const ops = answer.ops ?? [];
    expect(ops[0].key).toBe("hidden:post-p1");
    const deletes = ops.filter((change) => change.op === "delete").map((change) => change.key).sort();
    expect(deletes).toEqual([`~${AMAN}/post:p1`, `~${PRIYA}/post:p1`]);
    const after = logic.recordsAfter(records, ops);
    expect(logic.view(after, NOW).posts.map((post: Value) => post.id)).not.toContain("p1");
    const undone = logic.recordsAfter(after, logic.undoOps(records, ops));
    expect(logic.view(undone, NOW).posts.map((post: Value) => post.id)).toContain("p1");
  });

  it("a friend's post cannot be deleted or edited by me", () => {
    const view = logic.view(samples(), NOW);
    const amans = view.posts.find((post: Value) => post.author === "Aman");
    expect(logic.PLANS.delete_post(samples(), { postId: amans.id }, NOW).refused).toBe("not-mine");
    expect(logic.PLANS.edit_caption(samples(), { postId: amans.id, caption: "x" }, NOW).refused).toBe("not-mine");
  });

  it("a comment on my post may be deleted by me; a friend's comment on a friend's post may not", () => {
    expect(call("delete_comment", { person: "Aman" }).ops?.[0].key).toBe("hidden:comment-c1");
    const records = [...samples(), { key: `~${AMAN}/comment:z9`, value: { $type: "photo-reel.comment", by: "pam", author: "Aman", post: "a1", text: "mine", createdAt: "2026-12-19T10:00:00.000Z" } }];
    expect(logic.PLANS.delete_comment(records, { commentId: "z9" }, NOW).refused).toBe("not-mine");
  });
});

describe("the feed", () => {
  it("shows my post once though it sits in two spaces, newest first", () => {
    const posts = logic.view(samples(), NOW).posts;
    expect(posts.map((post: Value) => post.id)).toEqual(["a1", "p1", "r1"]);
  });

  it("marks a friend's post New only after the last time the feed was seen", () => {
    const posts = logic.view(samples(), NOW).posts;
    const flags = Object.fromEntries(posts.map((post: Value) => [post.id, post.isNew]));
    expect(flags).toEqual({ a1: true, p1: false, r1: false });
    const seen = logic.recordsAfter(samples(), logic.seenFeedOps(samples(), NOW));
    expect(logic.view(seen, NOW).posts.some((post: Value) => post.isNew)).toBe(false);
  });

  it("a story shows for 24 hours, then not", () => {
    expect(logic.view(samples(), NOW).stories.map((group: Value) => group.name)).toEqual(["Aman"]);
    expect(logic.view(samples(), "2026-12-20T09:00:00.000Z").stories).toEqual([]);
  });

  it("comments.preview: 2 newest under a post, all, or none", () => {
    function shownUnderP1(value: string): number {
      const post = logic.view(withSetting(samples(), "comments.preview", value), NOW).posts.find((item: Value) => item.id === "p1");
      return post.comments.length;
    }
    expect(shownUnderP1("2")).toBe(2);
    expect(shownUnderP1("all")).toBe(3);
    expect(shownUnderP1("none")).toBe(0);
  });

  it("notify.friends off: posting pings nobody", () => {
    const media = [{ file: "file:n1", kind: "photo", thumb: null, w: null, h: null }];
    const on = setsWithPrefix(call("post", { caption: null, media }), "post:");
    const off = setsWithPrefix(call("post", { caption: null, media }, withSetting(samples(), "notify.friends", "off")), "post:");
    expect(on.every((change) => typeof change.value?.notify === "string")).toBe(true);
    expect(off.every((change) => change.value?.notify === undefined)).toBe(true);
  });

  it("the widget lists friends' posts only, with how many are new", () => {
    const glance = logic.glance(samples(), NOW);
    expect(glance.items.map((item: Value) => item.title)).toEqual(["Aman", "Priya"]);
    expect(glance.fresh).toBe(1);
  });
});

describe("asks before posting, and refuses what it cannot do", () => {
  it("asks for my name before the first post", () => {
    const nameless = samples().filter((record) => record.key !== "profile:self" && !record.key.includes("person:pme") && !record.key.includes("person:pbh"));
    const media = [{ file: "file:n1", kind: "photo", thumb: null, w: null, h: null }];
    expect(call("post", { caption: null, media }, nameless).refused).toBe("no-name");
  });

  it("by voice with no photos it says Pick Photos First", () => {
    const answer = call("post", { caption: "hi", media: [] });
    expect(answer.refused).toBe("no-media");
    expect(answer.result.text).toBe("Pick Photos First");
  });

  it("at most 20 photos or videos in a post", () => {
    const media = [];
    for (let index = 0; index < 25; index += 1) {
      media.push({ file: `file:m${index}`, kind: "photo", thumb: null, w: null, h: null });
    }
    const posts = setsWithPrefix(call("post", { caption: null, media }), "post:");
    expect(posts[0].value?.media.length).toBe(20);
  });
});

describe("founder's outs and platform pieces (2026-12-18/19)", () => {
  it("has no likes and no messages: no such tool and nothing in the feed", () => {
    const names = manifest.agent.tools.map((tool: Value) => tool.name);
    expect(names.some((name: string) => /like|message|dm/i.test(name))).toBe(false);
    const post = logic.view(samples(), NOW).posts[0];
    expect(Object.keys(post).some((field) => /like/i.test(field))).toBe(false);
  });

  it("no tool locks or unlocks; the lock is the shell's sidekick.lock from the ? menu", () => {
    const names = manifest.agent.tools.map((tool: Value) => tool.name);
    expect(names.some((name: string) => /lock/i.test(name))).toBe(false);
    expect(html).toContain("'sidekick.lock'");
  });

  it("light and dark are built in, follow the phone, and page.theme forces one", () => {
    expect(html).toContain(":root[data-theme=\"light\"]");
    expect(html).toContain(":root[data-theme=\"dark\"]");
    const theme = manifest.settings.entries.find((entry: Value) => entry.key === "page.theme");
    expect(theme.values).toEqual(["auto", "light", "dark"]);
    expect(theme.default).toBe("auto");
  });

  it("photos are shrunk to 2048 px JPEG off screen before upload", () => {
    expect(html).toContain("const PHOTO_EDGE = 2048;");
    expect(html).toContain("new OffscreenCanvas(width, height)");
    expect(html).toContain("type: 'image/jpeg'");
  });
});
