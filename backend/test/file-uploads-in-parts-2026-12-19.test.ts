import { describe, expect, it } from "vitest";
import app from "../src/index";
import { MAX_FILE_BYTES } from "../src/files";
import { MIN_PART_BYTES, partsProblem } from "../src/file-access";
import { SPACE, addUser, invite, k, makeEnv, makeSpace, openAsGuest, patternBytes, postJson, readFile, guestStore } from "./helpers/media-guests-world";

// Uploads with no size cap (founder, 2026-12-19: "video with no size cap"; docs/briefs/staging-round-2026-12-19.md
// section 3 "Shared files", media-guests (b)). One request still carries at most 20 MB; a larger file
// goes up in parts through /files/uploads (the phone) or /_midas/files/uploads (a web guest), because
// a Worker refuses request bodies over 100 MB. The R2 stand-in enforces R2's own multipart rules
// (every part but the last at least 5 MiB and the same size), and the open upload is kept so the
// phone resumes after a lost connection by starting the same file id again.

const OWNER = "u-bhuvan";
const OTHER = "u-sam";
const VIDEO_ID = "video-0001-abcdef";
const PART = MIN_PART_BYTES;

type StartAnswer = { done: boolean; uploadId: string; fileId: string; partSize: number; parts: Array<{ partNumber: number; size: number }>; id?: string; size?: number };

async function start(env: ReturnType<typeof makeEnv>, token: string, body: Record<string, unknown>) {
  return postJson(env, "/files/uploads", token, body);
}

async function sendPart(env: ReturnType<typeof makeEnv>, token: string, uploadId: string, partNumber: number, bytes: Uint8Array) {
  return app.request(`/files/uploads/${uploadId}/parts/${partNumber}`, { method: "PUT", headers: { Authorization: `Bearer ${token}` }, body: bytes }, env);
}

async function complete(env: ReturnType<typeof makeEnv>, token: string, uploadId: string) {
  return postJson(env, `/files/uploads/${uploadId}/complete`, token, {});
}

describe("the order of parts", () => {
  it("needs parts 1..n with none missing, every part but the last exactly the part size", () => {
    expect(partsProblem([], 10)).toBe("no parts received");
    expect(partsProblem([{ part_number: 1, size: 10 }, { part_number: 2, size: 4 }], 10)).toBeNull();
    expect(partsProblem([{ part_number: 1, size: 10 }, { part_number: 3, size: 4 }], 10)).toBe("part 2 is missing");
    expect(partsProblem([{ part_number: 1, size: 9 }, { part_number: 2, size: 4 }], 10)).toBe("part 1 must be 10 bytes");
  });
});

describe("POST /files over one request's limit", () => {
  it("answers 413 with parts: true, so the phone sends it in parts", async () => {
    const env = makeEnv();
    const token = addUser(env, OWNER);
    const response = await app.request("/files", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "video/mp4", "Content-Length": String(MAX_FILE_BYTES + 1) }, body: new Uint8Array(16) }, env);
    expect(response.status).toBe(413);
    expect(((await response.json()) as { parts: boolean }).parts).toBe(true);
  });
});

describe("/files/uploads", () => {
  it("joins a video sent in three parts into one file, byte for byte, with its type", async () => {
    const env = makeEnv();
    const token = addUser(env, OWNER);
    const video = patternBytes(PART * 2 + 1234, 5);
    const started = await start(env, token, { fileId: VIDEO_ID, contentType: "video/mp4", partSize: PART });
    expect(started.status).toBe(201);
    const upload = (await started.json()) as StartAnswer;
    expect(upload).toMatchObject({ done: false, fileId: VIDEO_ID, partSize: PART, parts: [] });
    for (let partNumber = 1; partNumber <= 3; partNumber += 1) {
      const slice = video.slice((partNumber - 1) * PART, partNumber * PART);
      const sent = await sendPart(env, token, upload.uploadId, partNumber, slice);
      expect(sent.status).toBe(200);
    }
    const finished = await complete(env, token, upload.uploadId);
    expect(finished.status).toBe(201);
    expect(await finished.json()).toEqual({ id: VIDEO_ID, ref: `file:${VIDEO_ID}`, size: video.length, contentType: "video/mp4" });
    const read = await readFile(env, token, VIDEO_ID);
    expect(read.status).toBe(200);
    expect(read.headers.get("Content-Type")).toBe("video/mp4");
    expect(Buffer.from(await read.arrayBuffer()).equals(Buffer.from(video))).toBe(true);
    const again = await complete(env, token, upload.uploadId);
    expect(again.status).toBe(200);
  });

  it("resumes: starting the same file id again answers the open upload and the parts it already has", async () => {
    const env = makeEnv();
    const token = addUser(env, OWNER);
    const video = patternBytes(PART + 99, 9);
    const first = (await (await start(env, token, { fileId: VIDEO_ID, contentType: "video/mp4", partSize: PART })).json()) as StartAnswer;
    expect((await sendPart(env, token, first.uploadId, 1, video.slice(0, PART))).status).toBe(200);
    const resumed = await start(env, token, { fileId: VIDEO_ID, contentType: "video/mp4", partSize: PART });
    expect(resumed.status).toBe(200);
    const answer = (await resumed.json()) as StartAnswer;
    expect(answer.uploadId).toBe(first.uploadId);
    expect(answer.parts).toEqual([{ partNumber: 1, size: PART }]);
    const status = await app.request(`/files/uploads/${first.uploadId}`, { headers: { Authorization: `Bearer ${token}` } }, env);
    expect(((await status.json()) as StartAnswer).parts).toEqual([{ partNumber: 1, size: PART }]);
    expect((await sendPart(env, token, first.uploadId, 2, video.slice(PART))).status).toBe(200);
    expect((await complete(env, token, first.uploadId)).status).toBe(201);
    const afterwards = await start(env, token, { fileId: VIDEO_ID });
    expect(afterwards.status).toBe(200);
    expect(await afterwards.json()).toMatchObject({ done: true, id: VIDEO_ID, size: video.length });
  });

  it("refuses to finish with a part missing, a part over the part size, and a part size R2 would refuse", async () => {
    const env = makeEnv();
    const token = addUser(env, OWNER);
    const upload = (await (await start(env, token, { fileId: VIDEO_ID, partSize: PART })).json()) as StartAnswer;
    expect((await sendPart(env, token, upload.uploadId, 1, patternBytes(PART, 1))).status).toBe(200);
    expect((await sendPart(env, token, upload.uploadId, 3, patternBytes(10, 1))).status).toBe(200);
    const gap = await complete(env, token, upload.uploadId);
    expect(gap.status).toBe(400);
    expect(((await gap.json()) as { error: string }).error).toBe("part 2 is missing");
    const tooBig = await sendPart(env, token, upload.uploadId, 2, patternBytes(PART + 1, 1));
    expect(tooBig.status).toBe(413);
    const badNumber = await sendPart(env, token, upload.uploadId, 0, patternBytes(10, 1));
    expect(badNumber.status).toBe(400);
    const smallParts = await start(env, token, { fileId: "video-0002-abcdef", partSize: PART - 1 });
    expect(smallParts.status).toBe(400);
    const badId = await start(env, token, { fileId: "../x" });
    expect(badId.status).toBe(400);
  });

  it("an upload is its owner's only: another user's calls answer 404", async () => {
    const env = makeEnv();
    const token = addUser(env, OWNER);
    const otherToken = addUser(env, OTHER);
    const upload = (await (await start(env, token, { fileId: VIDEO_ID, partSize: PART })).json()) as StartAnswer;
    expect((await sendPart(env, otherToken, upload.uploadId, 1, patternBytes(10, 1))).status).toBe(404);
    expect((await complete(env, otherToken, upload.uploadId)).status).toBe(404);
    const status = await app.request(`/files/uploads/${upload.uploadId}`, { headers: { Authorization: `Bearer ${otherToken}` } }, env);
    expect(status.status).toBe(404);
    // The same file id for another user is their own upload, not this one
    const theirs = (await (await start(env, otherToken, { fileId: VIDEO_ID, partSize: PART })).json()) as StartAnswer;
    expect(theirs.uploadId).not.toBe(upload.uploadId);
  });
});

describe("/_midas/files/uploads for web guests", () => {
  it("a guest sends a large video in parts and the space owner reads it once posted", async () => {
    const env = makeEnv();
    const ownerToken = addUser(env, OWNER);
    await makeSpace(env, ownerToken, SPACE, "dev");
    const cookie = await openAsGuest(env, await invite(env, ownerToken, SPACE, "dev"));
    const video = patternBytes(PART + 500, 13);
    const started = await postJson(env, "/_midas/files/uploads", null, { fileId: VIDEO_ID, contentType: "video/quicktime", partSize: PART }, { Cookie: cookie });
    expect(started.status).toBe(201);
    const upload = (await started.json()) as StartAnswer & { ok: boolean };
    expect(upload.ok).toBe(true);
    for (let partNumber = 1; partNumber <= 2; partNumber += 1) {
      const slice = video.slice((partNumber - 1) * PART, partNumber * PART);
      const sent = await app.request(`/_midas/files/uploads/${upload.uploadId}/parts/${partNumber}`, { method: "PUT", headers: { Cookie: cookie }, body: slice }, env);
      expect(sent.status).toBe(200);
    }
    const finished = await postJson(env, `/_midas/files/uploads/${upload.uploadId}/complete`, null, {}, { Cookie: cookie });
    expect(finished.status).toBe(201);
    expect(await finished.json()).toMatchObject({ ok: true, ref: `file:${VIDEO_ID}`, size: video.length });
    expect(env.FILES.keys()).toContain(`spaces/${SPACE}/dev/${VIDEO_ID}`);
    const posted = await guestStore(env, cookie, { op: "set", key: k("post:v1"), value: { by: "dev", photos: [`file:${VIDEO_ID}`] } });
    expect(posted.ok).toBe(true);
    const read = await readFile(env, ownerToken, VIDEO_ID);
    expect(read.status).toBe(200);
    expect(Buffer.from(await read.arrayBuffer()).equals(Buffer.from(video))).toBe(true);
    const noCookie = await postJson(env, "/_midas/files/uploads", null, { fileId: "video-0003-abcdef" });
    expect(noCookie.status).toBe(401);
  });
});
