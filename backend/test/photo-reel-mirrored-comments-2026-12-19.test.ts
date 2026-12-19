import { describe, expect, it } from "vitest";
import { SECOND_SPACE, SPACE, addUser, claim, invite, k, makeEnv, makeSpace, push } from "./helpers/media-guests-world";

// Photo Reel mirrored comments (lead, 2026-12-19, staging round; photo-reel's design: one space per
// friendship). When Aman comments on my post, my page copies the comment into my other friendship
// spaces: the copy keeps Aman's `by` and carries copyOf {space, key}. Only the author of the post the
// copy is on may write, change or delete it; anyone else writing a comment under another person's
// `by` is refused, and without copyOf even the post's author may not.

const OWNER = "u-bhuvan";
const AMAN = "u-aman";
const PRIYA = "u-priya";

async function twoFriendships() {
  const env = makeEnv();
  const ownerToken = addUser(env, OWNER);
  const amanToken = addUser(env, AMAN);
  const priyaToken = addUser(env, PRIYA);
  await makeSpace(env, ownerToken, SPACE, "aman");
  await claim(env, amanToken, await invite(env, ownerToken, SPACE, "aman"));
  await makeSpace(env, ownerToken, SECOND_SPACE, "priya");
  await claim(env, priyaToken, await invite(env, ownerToken, SECOND_SPACE, "priya"));
  // The same post in both friendship spaces
  const posts = await push(env, ownerToken, [
    { key: k("post:p1", SPACE), value: { $type: "reel.post", by: "me", caption: "Tahoe" } },
    { key: k("post:p1", SECOND_SPACE), value: { $type: "reel.post", by: "me", caption: "Tahoe" } },
  ]);
  expect(posts.rejected).toEqual([]);
  const comment = await push(env, amanToken, [{ key: k("comment:p1:c1", SPACE), value: { $type: "reel.comment", by: "aman", post: "p1", text: "wow" } }]);
  expect(comment.rejected).toEqual([]);
  return { env, ownerToken, amanToken, priyaToken };
}

function mirror(text: string) {
  return { $type: "reel.comment", by: "aman", post: "p1", text, copyOf: { space: SPACE, key: "comment:p1:c1" } };
}

describe("Photo Reel mirrored comments", () => {
  it("the post's author writes, changes and deletes a copy of a friend's comment in another space", async () => {
    const { env, ownerToken } = await twoFriendships();
    const written = await push(env, ownerToken, [{ key: k("comment:p1:c1", SECOND_SPACE), value: mirror("wow") }]);
    expect(written.rejected).toEqual([]);
    const changed = await push(env, ownerToken, [{ key: k("comment:p1:c1", SECOND_SPACE), value: mirror("wow!") }]);
    expect(changed.rejected).toEqual([]);
    const deleted = await push(env, ownerToken, [{ key: k("comment:p1:c1", SECOND_SPACE), deleted: true }]);
    expect(deleted.rejected).toEqual([]);
  });

  it("a third person cannot write a copy, change the author's copy, or delete it", async () => {
    const { env, ownerToken, priyaToken } = await twoFriendships();
    const forged = await push(env, priyaToken, [{ key: k("comment:p1:c9", SECOND_SPACE), value: mirror("fake") }]);
    expect(forged.rejected).toEqual([{ opId: expect.any(String), error: "by must be the writer" }]);
    expect((await push(env, ownerToken, [{ key: k("comment:p1:c1", SECOND_SPACE), value: mirror("wow") }])).rejected).toEqual([]);
    const overwrite = await push(env, priyaToken, [{ key: k("comment:p1:c1", SECOND_SPACE), value: mirror("changed") }]);
    expect(overwrite.rejected).toHaveLength(1);
    const removal = await push(env, priyaToken, [{ key: k("comment:p1:c1", SECOND_SPACE), deleted: true }]);
    expect(removal.rejected).toEqual([{ opId: expect.any(String), error: "only its author can delete it" }]);
  });

  it("without copyOf, or on a post that is not theirs, the author may not write under a friend's by", async () => {
    const { env, ownerToken, priyaToken } = await twoFriendships();
    const plain = await push(env, ownerToken, [{ key: k("comment:p1:c2", SECOND_SPACE), value: { $type: "reel.comment", by: "aman", post: "p1", text: "no copy" } }]);
    expect(plain.rejected).toEqual([{ opId: expect.any(String), error: "by must be the writer" }]);
    const priyaPost = await push(env, priyaToken, [{ key: k("post:q1", SECOND_SPACE), value: { $type: "reel.post", by: "priya" } }]);
    expect(priyaPost.rejected).toEqual([]);
    const onTheirs = await push(env, ownerToken, [{ key: k("comment:q1:c3", SECOND_SPACE), value: { $type: "reel.comment", by: "aman", post: "q1", text: "x", copyOf: { space: SPACE, key: "comment:p1:c1" } } }]);
    expect(onTheirs.rejected).toEqual([{ opId: expect.any(String), error: "by must be the writer" }]);
    const badCopy = await push(env, ownerToken, [{ key: k("comment:p1:c4", SECOND_SPACE), value: { $type: "reel.comment", by: "aman", post: "p1", text: "x", copyOf: { space: "nope", key: "post:p1" } } }]);
    expect(badCopy.rejected).toEqual([{ opId: expect.any(String), error: "by must be the writer" }]);
  });
});
