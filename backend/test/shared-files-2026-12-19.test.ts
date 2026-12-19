import { describe, expect, it } from "vitest";
import app from "../src/index";
import { fileReferencesIn } from "../src/file-access";
import {
  SECOND_SPACE,
  SPACE,
  addUser,
  claim,
  guestRead,
  guestStore,
  invite,
  k,
  makeEnv,
  makeSpace,
  openAsGuest,
  patternBytes,
  push,
  readFile,
  uploadFile,
} from "./helpers/media-guests-world";

// Shared files (staging round, founder 2026-12-19; docs/briefs/staging-round-2026-12-19.md section
// 3 "Shared files", media-guests (a)): a file referenced by a record in a space is readable by every
// joined member and by that space's web guests, through GET /files/:id and the guest's
// /_midas/files/:id. Nobody else reads it, a member who left stops reading it, and a reference can
// only ever share the writer's own file. Photo Reel's design: one space per friendship, so the same
// file is referenced from many spaces. Plus Photo Reel's server rule (lead's request, 2026-12-19):
// posts and stories are written and deleted only by their author; a comment only by its author,
// and the post's author may delete comments on their post.

const OWNER = "u-bhuvan";
const FRIEND = "u-aman";
const SECOND_FRIEND = "u-priya";
const STRANGER = "u-sam";
const PHOTO_ID = "photo-0001-abcdef";
const photo = patternBytes(3000, 7);

async function ownerAndFriend() {
  const env = makeEnv();
  const ownerToken = addUser(env, OWNER);
  const friendToken = addUser(env, FRIEND);
  const strangerToken = addUser(env, STRANGER);
  await makeSpace(env, ownerToken, SPACE, "aman");
  await claim(env, friendToken, await invite(env, ownerToken, SPACE, "aman"));
  return { env, ownerToken, friendToken, strangerToken };
}

async function postPhoto(env: ReturnType<typeof makeEnv>, ownerToken: string, spaceId = SPACE, postId = "p1") {
  const reply = await push(env, ownerToken, [{ key: k(`post:${postId}`, spaceId), value: { $type: "reel.post", by: "me", photos: [`file:${PHOTO_ID}`], caption: "Tahoe" } }]);
  expect(reply.rejected).toEqual([]);
}

describe("file references in a record", () => {
  it("finds every file:<id> string, nested, once each, and nothing else", () => {
    const value = { photos: ["file:aaaaaaaa1", "file:bbbbbbbb2"], cover: "file:aaaaaaaa1", nested: { list: [{ f: "file:cccccccc3" }] }, text: "see file:dddddddd4 here", short: "file:abc" };
    expect(fileReferencesIn(value).sort()).toEqual(["aaaaaaaa1", "bbbbbbbb2", "cccccccc3"]);
  });
});

describe("GET /files/:id for space members", () => {
  it("a joined member reads the owner's photo once a post in the space references it", async () => {
    const { env, ownerToken, friendToken } = await ownerAndFriend();
    await uploadFile(env, ownerToken, photo, PHOTO_ID);
    const before = await readFile(env, friendToken, PHOTO_ID);
    expect(before.status).toBe(404);
    await postPhoto(env, ownerToken);
    const after = await readFile(env, friendToken, PHOTO_ID);
    expect(after.status).toBe(200);
    expect(after.headers.get("Content-Type")).toBe("image/jpeg");
    expect(new Uint8Array(await after.arrayBuffer())).toEqual(photo);
  });

  it("works when the post reaches the server before the file does", async () => {
    const { env, ownerToken, friendToken } = await ownerAndFriend();
    await postPhoto(env, ownerToken);
    expect((await readFile(env, friendToken, PHOTO_ID)).status).toBe(404);
    await uploadFile(env, ownerToken, photo, PHOTO_ID);
    expect((await readFile(env, friendToken, PHOTO_ID)).status).toBe(200);
  });

  it("refuses a signed-in user who is not in the space, and a member who left", async () => {
    const { env, ownerToken, friendToken, strangerToken } = await ownerAndFriend();
    await uploadFile(env, ownerToken, photo, PHOTO_ID);
    await postPhoto(env, ownerToken);
    expect((await readFile(env, strangerToken, PHOTO_ID)).status).toBe(404);
    const unsigned = await app.request(`/files/${PHOTO_ID}`, {}, env);
    expect(unsigned.status).toBe(401);
    const left = await app.request(`/spaces/${SPACE}/leave`, { method: "POST", headers: { Authorization: `Bearer ${friendToken}` } }, env);
    expect(left.status).toBe(200);
    expect((await readFile(env, friendToken, PHOTO_ID)).status).toBe(404);
  });

  it("one photo in two friendship spaces is readable by both friends, and only through a space they are in", async () => {
    const { env, ownerToken, friendToken } = await ownerAndFriend();
    const secondFriendToken = addUser(env, SECOND_FRIEND);
    await makeSpace(env, ownerToken, SECOND_SPACE, "priya");
    await claim(env, secondFriendToken, await invite(env, ownerToken, SECOND_SPACE, "priya"));
    await uploadFile(env, ownerToken, photo, PHOTO_ID);
    await postPhoto(env, ownerToken, SECOND_SPACE, "p2");
    expect((await readFile(env, secondFriendToken, PHOTO_ID)).status).toBe(200);
    // Not posted to Aman's space yet: Aman cannot read it through Priya's space
    expect((await readFile(env, friendToken, PHOTO_ID)).status).toBe(404);
    await postPhoto(env, ownerToken, SPACE, "p1");
    expect((await readFile(env, friendToken, PHOTO_ID)).status).toBe(200);
    expect((await readFile(env, secondFriendToken, PHOTO_ID)).status).toBe(200);
  });

  it("a member cannot share someone else's file by putting its id in a record", async () => {
    const { env, ownerToken, friendToken, strangerToken } = await ownerAndFriend();
    const strangerFileId = "private-0001-xyz";
    await uploadFile(env, strangerToken, patternBytes(500, 3), strangerFileId);
    const reply = await push(env, friendToken, [{ key: k("post:sneaky"), value: { $type: "reel.post", by: "aman", photos: [`file:${strangerFileId}`] } }]);
    expect(reply.rejected).toEqual([]);
    expect((await readFile(env, ownerToken, strangerFileId)).status).toBe(404);
    expect((await readFile(env, strangerToken, strangerFileId)).status).toBe(200);
  });
});

describe("web guests and files", () => {
  it("a guest reads the space's photos, uploads their own, and members read the guest's photo", async () => {
    const env = makeEnv();
    const ownerToken = addUser(env, OWNER);
    await makeSpace(env, ownerToken, SPACE, "dev");
    await uploadFile(env, ownerToken, photo, PHOTO_ID);
    await postPhoto(env, ownerToken);
    const cookie = await openAsGuest(env, await invite(env, ownerToken, SPACE, "dev"));

    const read = await guestRead(env, cookie, PHOTO_ID);
    expect(read.status).toBe(200);
    expect(new Uint8Array(await read.arrayBuffer())).toEqual(photo);

    const guestPhoto = patternBytes(2000, 11);
    const upload = await app.request("/_midas/files", { method: "POST", headers: { Cookie: cookie, "Content-Type": "image/jpeg" }, body: guestPhoto }, env);
    expect(upload.status).toBe(201);
    const answer = (await upload.json()) as { ok: boolean; ref: string; id: string };
    expect(answer.ok).toBe(true);
    expect(answer.ref).toBe(`file:${answer.id}`);
    expect(env.FILES.keys()).toContain(`spaces/${SPACE}/dev/${answer.id}`);

    // Not in a record yet: only the guest reads it
    expect((await readFile(env, ownerToken, answer.id)).status).toBe(404);
    expect((await guestRead(env, cookie, answer.id)).status).toBe(200);
    const stored = await guestStore(env, cookie, { op: "set", key: k("post:g1"), value: { by: "dev", photos: [answer.ref] } });
    expect(stored.ok).toBe(true);
    const ownerRead = await readFile(env, ownerToken, answer.id);
    expect(ownerRead.status).toBe(200);
    expect(new Uint8Array(await ownerRead.arrayBuffer())).toEqual(guestPhoto);
  });

  it("refuses a browser with no guest session, and a guest of another space", async () => {
    const env = makeEnv();
    const ownerToken = addUser(env, OWNER);
    await makeSpace(env, ownerToken, SPACE, "dev");
    await makeSpace(env, ownerToken, SECOND_SPACE, "zoe");
    await uploadFile(env, ownerToken, photo, PHOTO_ID);
    await postPhoto(env, ownerToken, SPACE);
    const otherCookie = await openAsGuest(env, await invite(env, ownerToken, SECOND_SPACE, "zoe"));
    expect((await app.request(`/_midas/files/${PHOTO_ID}`, {}, env)).status).toBe(401);
    expect((await guestRead(env, otherCookie, PHOTO_ID)).status).toBe(404);
    const noSession = await app.request("/_midas/files", { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: photo }, env);
    expect(noSession.status).toBe(401);
  });
});

describe("Photo Reel rules (lead's request, 2026-12-19)", () => {
  it("a post or story is written only with its author's own by, and changed or deleted only by its author", async () => {
    const { env, ownerToken, friendToken } = await ownerAndFriend();
    await postPhoto(env, ownerToken);
    const noBy = await push(env, ownerToken, [{ key: k("story:s1"), value: { $type: "reel.story", photo: `file:${PHOTO_ID}` } }]);
    expect(noBy.rejected).toHaveLength(1);
    const overwrite = await push(env, friendToken, [{ key: k("post:p1"), value: { $type: "reel.post", by: "aman", caption: "mine now" } }]);
    expect(overwrite.rejected).toEqual([{ opId: expect.any(String), error: "only its author can change it" }]);
    const remove = await push(env, friendToken, [{ key: k("post:p1"), deleted: true }]);
    expect(remove.rejected).toEqual([{ opId: expect.any(String), error: "only its author can delete it" }]);
    const ownStory = await push(env, friendToken, [{ key: k("story:s2"), value: { $type: "reel.story", by: "aman" } }]);
    expect(ownStory.rejected).toEqual([]);
    const ownerRemovesFriendStory = await push(env, ownerToken, [{ key: k("story:s2"), deleted: true }]);
    expect(ownerRemovesFriendStory.rejected).toHaveLength(1);
    const ownerEdits = await push(env, ownerToken, [{ key: k("post:p1"), value: { $type: "reel.post", by: "me", caption: "Tahoe!" } }]);
    expect(ownerEdits.rejected).toEqual([]);
    const ownerDeletes = await push(env, ownerToken, [{ key: k("post:p1"), deleted: true }]);
    expect(ownerDeletes.rejected).toEqual([]);
  });

  it("a comment is its author's; the post's author may delete comments on their post, nobody else's", async () => {
    const { env, ownerToken, friendToken } = await ownerAndFriend();
    await postPhoto(env, ownerToken);
    const friendPost = await push(env, friendToken, [{ key: k("post:a1"), value: { $type: "reel.post", by: "aman" } }]);
    expect(friendPost.rejected).toEqual([]);

    const comment = await push(env, friendToken, [{ key: k("comment:p1:c1"), value: { $type: "reel.comment", by: "aman", post: "p1", text: "wow" } }]);
    expect(comment.rejected).toEqual([]);
    const ownerRewrites = await push(env, ownerToken, [{ key: k("comment:p1:c1"), value: { $type: "reel.comment", by: "me", post: "p1", text: "edited" } }]);
    expect(ownerRewrites.rejected).toEqual([{ opId: expect.any(String), error: "only its author can change it" }]);

    // The owner's comment on Aman's post: Aman (the post's author) may delete it
    const ownerComment = await push(env, ownerToken, [{ key: k("comment:a1:c2"), value: { $type: "reel.comment", by: "me", text: "nice" } }]);
    expect(ownerComment.rejected).toEqual([]);
    const friendDeletesOnOwnPost = await push(env, friendToken, [{ key: k("comment:a1:c2"), deleted: true }]);
    expect(friendDeletesOnOwnPost.rejected).toEqual([]);

    // The owner's comment on the owner's post: Aman may not delete it
    const ownerOnOwn = await push(env, ownerToken, [{ key: k("comment:p1:c3"), value: { $type: "reel.comment", by: "me", post: "p1", text: "thanks" } }]);
    expect(ownerOnOwn.rejected).toEqual([]);
    const friendDeletesOthers = await push(env, friendToken, [{ key: k("comment:p1:c3"), deleted: true }]);
    expect(friendDeletesOthers.rejected).toEqual([{ opId: expect.any(String), error: "only its author can delete it" }]);

    // The owner (author of p1) deletes Aman's comment on p1
    const ownerDeletesOnOwnPost = await push(env, ownerToken, [{ key: k("comment:p1:c1"), deleted: true }]);
    expect(ownerDeletesOnOwnPost.rejected).toEqual([]);
  });

  it("a web guest is held to the same rule", async () => {
    const env = makeEnv();
    const ownerToken = addUser(env, OWNER);
    await makeSpace(env, ownerToken, SPACE, "dev");
    await postPhoto(env, ownerToken);
    const cookie = await openAsGuest(env, await invite(env, ownerToken, SPACE, "dev"));
    const takeOver = await guestStore(env, cookie, { op: "set", key: k("post:p1"), value: { by: "dev", caption: "guest" } });
    expect(takeOver).toEqual({ ok: false, error: "only its author can change it" });
    const removal = await guestStore(env, cookie, { op: "delete", key: k("post:p1") });
    expect(removal).toEqual({ ok: false, error: "only its author can delete it" });
  });
});
