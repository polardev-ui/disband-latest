/**
 * cdn.disband.dev — image and attachment storage on Cloudflare R2.
 *
 * Deliberately API-compatible with the old api.wsgpolar.me service: uploads go
 * to POST /v1/images and come back as { url, key }, and objects are served
 * from GET /v1/images/<key>. Keeping the path identical means the only thing
 * that differs between an old URL and a new one is the hostname, so migrating
 * the database is a hostname swap and rolling back is the same swap reversed.
 */

/**
 * The largest body this Worker will accept.
 *
 * Cloudflare caps a Worker's request body by account plan — 100 MB on Free,
 * more above it — so this is a var rather than a constant: raising the plan
 * without being able to raise the limit would be pointless, and raising the
 * limit past what the plan allows would fail inside Cloudflare with an error
 * this code never sees.
 */
function maxUploadBytes(env) {
  const mb = Number(env.MAX_UPLOAD_MB);
  return (Number.isFinite(mb) && mb > 0 ? mb : 100) * 1024 * 1024;
}

const MB = 1024 * 1024;

/**
 * What each plan may upload, matching ENTITLEMENTS in src/lib/subscription.ts.
 * A file bigger than one request allows (`maxUploadBytes`) goes up in parts
 * through /v1/uploads, so Aero's 500 MB is real even though Cloudflare caps a
 * single request body at 100 MB.
 *
 * There is no cumulative per-user storage/object quota — uploads are limited by
 * per-plan upload size and upload rate.
 */
const PLAN_LIMITS = {
  free: { uploadBytes: 50 * MB },
  lite: { uploadBytes: 100 * MB },
  aero: { uploadBytes: 500 * MB },
};

// Every part but the last must be the same size (an R2 rule).
const PART_BYTES = 50 * MB;
const MAX_PARTS = Math.ceil(PLAN_LIMITS.aero.uploadBytes / PART_BYTES);

/** The caller's plan, asked of Supabase with their own token. Free on any doubt. */
async function planLimitsFor(env, token) {
  try {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/get_entitlement`, {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_ANON_KEY,
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: "{}",
    });
    if (!res.ok) return PLAN_LIMITS.free;
    const plan = (await res.json())?.plan;
    return PLAN_LIMITS[plan] ?? PLAN_LIMITS.free;
  } catch {
    return PLAN_LIMITS.free;
  }
}

function tooLarge(limits, env) {
  const mb = Math.round(limits.uploadBytes / MB);
  const upsell = limits === PLAN_LIMITS.aero ? "" : " Aero raises it to 500 MB.";
  return json({ error: `That file is too large. The maximum is ${mb} MB.${upsell}` }, 413, env);
}



/**
 * Types a browser may be handed back as-is.
 *
 * Anything on this list is stored with its own content type, so images and
 * video render inline in a message. Everything else is still accepted — it is
 * just stored as a generic download instead (see `storageTypeFor`), because
 * this used to be an allowlist that *rejected* anything unlisted, and the
 * unlisted set included iPhone photos (image/heic), zips, and every file a
 * browser reports as application/octet-stream. A member on the plan that
 * advertises 500 MB uploads could not send a screenshot from their phone.
 */
const INLINE_TYPES = new Set([
  "image/png", "image/jpeg", "image/gif", "image/webp", "image/avif",
  "image/bmp", "image/tiff", "image/x-icon", "image/heic", "image/heif",
  "video/mp4", "video/webm", "video/quicktime", "video/x-matroska",
  "audio/mpeg", "audio/ogg", "audio/wav", "audio/flac", "audio/mp4", "audio/aac",
  "application/pdf",
  "text/plain",
]);

/**
 * SVG is deliberately not inline-renderable.
 *
 * It can carry script, and while the sandbox CSP on every served object stops
 * it executing, storing it as a download rather than an image removes the
 * question entirely — and nobody sends an SVG as a chat photo.
 */
const NEVER_INLINE = new Set(["image/svg+xml", "text/html", "application/xhtml+xml"]);

const EXT = {
  "image/png": "png", "image/jpeg": "jpeg", "image/gif": "gif", "image/webp": "webp",
  "image/avif": "avif", "image/bmp": "bmp", "image/tiff": "tiff",
  "image/x-icon": "ico", "image/heic": "heic", "image/heif": "heif",
  "image/svg+xml": "svg",
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
  "video/x-matroska": "mkv",
  "audio/mpeg": "mp3", "audio/ogg": "ogg", "audio/wav": "wav", "audio/flac": "flac",
  "audio/mp4": "m4a", "audio/aac": "aac",
  "application/pdf": "pdf", "text/plain": "txt",
};

/** The filename's own extension, when the type is one we do not know. */
function extensionOf(name, type) {
  if (EXT[type]) return EXT[type];
  const match = /\.([a-z0-9]{1,8})$/i.exec(name ?? "");
  return match ? match[1].toLowerCase() : "bin";
}

/**
 * How an object is stored: its real type if it is safe to render, otherwise a
 * generic download. Never rejected for being an unfamiliar kind of file.
 */
function storageTypeFor(type) {
  if (NEVER_INLINE.has(type)) return "application/octet-stream";
  return INLINE_TYPES.has(type) ? type : "application/octet-stream";
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === "OPTIONS") return preflight(env);

    if (request.method === "POST" && pathname === "/v1/images") {
      return upload(request, env);
    }

    // Import by URL: fetch a remote image (a catbox.moe link, a direct PNG
    // off someone's site) straight into R2 so the app stores its own copy
    // instead of hotlinking a host it doesn't control. Same auth, rate
    // limit, hash-ban, and asset-registration contract as `upload`.
    // Uploads bigger than one request allows: start, send parts, finish.
    if (request.method === "POST" && pathname === "/v1/uploads") return createMultipart(request, env);
    if (request.method === "PUT" && pathname === "/v1/uploads/part") return uploadPart(request, env, url);
    if (request.method === "POST" && pathname === "/v1/uploads/complete") return completeMultipart(request, env);
    if (request.method === "POST" && pathname === "/v1/uploads/abort") return abortMultipart(request, env);

    if (request.method === "POST" && pathname === "/v1/images/import") {
      return importFromUrl(request, env);
    }

    if ((request.method === "GET" || request.method === "HEAD")
        && pathname.startsWith("/v1/images/")) {
      let key;
      try {
        key = decodeURIComponent(pathname.slice("/v1/images/".length));
      } catch {
        return json({ error: "Bad key" }, 400, env);
      }
      return serve(request, env, key, ctx);
    }

    // Migration endpoint: pulls an object from the old host straight into R2
    // so the images never have to travel via a laptop. Guarded by a secret
    // that only the migration script knows.
    if (request.method === "POST" && pathname === "/v1/admin/ingest") {
      return ingest(request, env);
    }

    if (request.method === "POST" && pathname === "/v1/admin/delete") {
      return adminDelete(request, env);
    }

    if (request.method === "POST" && pathname === "/v1/admin/quarantine") {
      return quarantine(request, env);
    }

    // Link previews and GIF search moved here from the old media host, so the
    // app talks to one origin it controls instead of two. Both are reads with
    // no side effects, which is why they are GET and cacheable.
    if ((request.method === "GET" || request.method === "HEAD")
        && pathname === "/v1/link/preview") {
      return linkPreview(request, env, url.searchParams.get("url"));
    }

    if ((request.method === "GET" || request.method === "HEAD")
        && pathname === "/v1/giphy/search") {
      return gifSearch(request, env, url.searchParams);
    }

    // A small animated copy of a GIF for the picker's grid (favourites are
    // saved as the full-size original, which can be several MB).
    if (request.method === "GET" && pathname === "/v1/gif/thumb") {
      return gifThumb(request, env, url.searchParams, ctx);
    }

    if (pathname === "/health") return json({ ok: true }, 200, env);

    return json({ error: "Not found" }, 404, env);
  },
};

export class MediaQuota {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request) {
    const body = await request.json().catch(() => null);
    const bytes = Number(body?.bytes);
    if (!Number.isSafeInteger(bytes) || bytes < 0) {
      return Response.json({ error: "Invalid quota reservation." }, { status: 400 });
    }

    if (new URL(request.url).pathname === "/rollback") {
      await this.ctx.storage.transaction(async (txn) => {
        const usage = (await txn.get("usage")) ?? { bytes: 0, objects: 0 };
        await txn.put("usage", {
          bytes: Math.max(0, usage.bytes - bytes),
          objects: Math.max(0, usage.objects - 1),
        });
      });
      return Response.json({ ok: true });
    }

    // The caller passes the uploader's plan caps; the env values are the
    // fallback for callers that don't (imports, older code paths).
    const maxBytes = Number.isSafeInteger(body?.maxBytes) && body.maxBytes > 0
      ? body.maxBytes
      : Math.max(1, Number(this.env.MAX_USER_STORAGE_MB ?? 1024)) * 1024 * 1024;
    const maxObjects = Number.isSafeInteger(body?.maxObjects) && body.maxObjects > 0
      ? body.maxObjects
      : Math.max(1, Number(this.env.MAX_USER_OBJECTS ?? 500));
    let allowed = false;
    await this.ctx.storage.transaction(async (txn) => {
      const usage = (await txn.get("usage")) ?? { bytes: 0, objects: 0 };
      if (usage.bytes + bytes <= maxBytes && usage.objects + 1 <= maxObjects) {
        await txn.put("usage", { bytes: usage.bytes + bytes, objects: usage.objects + 1 });
        allowed = true;
      }
    });
    return Response.json({ allowed }, { status: allowed ? 200 : 429 });
  }
}

/* ------------------------------------------------------------------ upload */

async function upload(request, env) {
  const auth = await requireUser(request, env);
  if (auth.error) return json({ error: auth.error }, auth.status, env);

  const uploadLimit = await env.UPLOAD_RATE_LIMITER.limit({ key: auth.userId });
  if (!uploadLimit.success) return json({ error: "Too many uploads. Try again shortly." }, 429, env);

  const limits = await planLimitsFor(env, auth.token);
  // One request can't carry more than the platform body cap; bigger files on
  // a bigger plan come through /v1/uploads in parts.
  const limit = Math.min(limits.uploadBytes, maxUploadBytes(env));
  const limitMb = Math.round(limit / (1024 * 1024));
  const overLimit = () => limit < limits.uploadBytes
    ? json({ error: `Files over ${limitMb} MB upload in parts. Update Disband and try again.` }, 413, env)
    : tooLarge(limits, env);

  const contentLength = request.headers.get("content-length");
  if (!contentLength) {
    return json({ error: "A Content-Length header is required." }, 411, env);
  }
  const declared = Number(contentLength);
  if (!Number.isSafeInteger(declared) || declared < 0) {
    return json({ error: "Invalid Content-Length header." }, 400, env);
  }
  if (declared > limit) {
    return overLimit();
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "Expected a multipart form." }, 400, env);
  }

  const file = form.get("file");
  if (!file || typeof file === "string") {
    return json({ error: "No file field in the form." }, 400, env);
  }
  if (file.size > limit) {
    return overLimit();
  }

  let key;
  let hashing;
  try {
    const type = (file.type || "application/octet-stream").toLowerCase();
    const sniffed = await sniffInlineType(file);
    const contentType = sniffed === type ? storageTypeFor(type) : "application/octet-stream";
    key = `${auth.userId}/${crypto.randomUUID()}.${extensionOf(file.name, type)}`;
    const url = `${env.PUBLIC_BASE}/v1/images/${key}`;

    // Keep the live user-scoped key contract while hashing the upload.
    const [toStore, toHash] = file.stream().tee();
    const digestStream = new crypto.DigestStream("SHA-256");
    hashing = toHash.pipeTo(digestStream);
    await env.MEDIA.put(key, toStore, {
      httpMetadata: {
        contentType,
        cacheControl: "public, max-age=31536000, immutable",
      },
      customMetadata: {
        uploadedBy: auth.userId,
        uploadedAt: new Date().toISOString(),
        originalName: (file.name ?? "").slice(0, 200),
      },
    });
    await hashing;
    const sha256 = hex(await digestStream.digest);
    if (await isHashBanned(env, sha256)) {
      await env.MEDIA.delete(key);
      key = null;
      await recordBlockedUpload(env, sha256, auth.userId);
      return json({ error: "That file can't be uploaded. If you believe this is a mistake, contact support." }, 451, env);
    }
    await registerAsset(env, { url, key, sha256, bytes: file.size, contentType, userId: auth.userId });
    return json({ url, key }, 200, env);
  } catch (error) {
    await hashing?.catch(() => undefined);
    if (key) await env.MEDIA.delete(key).catch(() => undefined);
    throw error;
  }
}

/* ------------------------------------------------------- uploads in parts */

/**
 * Large uploads. The client starts one (POST /v1/uploads with name, type and
 * size), sends PART_BYTES pieces in order (PUT /v1/uploads/part), then
 * finishes (POST /v1/uploads/complete). Finishing applies every check a
 * single upload gets: the plan upload-size limit, the type sniff, the
 * banned-hash list, and asset registration for scanning.
 *
 * The parts are put together under staging/, which serve() never answers,
 * and the file only moves to its public key once every check has passed.
 *
 * R2 discards unfinished uploads after a week on its own.
 */
function ownsKey(auth, key) {
  if (typeof key !== "string") return false;
  // Uploads started before staging/ existed still finish.
  const bare = key.startsWith("staging/") ? key.slice("staging/".length) : key;
  return bare.startsWith(`${auth.userId}/`)
    && /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.[a-z0-9]+$/i.test(bare);
}

async function createMultipart(request, env) {
  const auth = await requireUser(request, env);
  if (auth.error) return json({ error: auth.error }, auth.status, env);
  const rate = await env.UPLOAD_RATE_LIMITER.limit({ key: auth.userId });
  if (!rate.success) return json({ error: "Too many uploads. Try again shortly." }, 429, env);

  const body = await request.json().catch(() => ({}));
  const size = Number(body.size);
  if (!Number.isSafeInteger(size) || size <= 0) return json({ error: "Invalid file size." }, 400, env);
  const limits = await planLimitsFor(env, auth.token);
  if (size > limits.uploadBytes) return tooLarge(limits, env);

  const type = String(body.type || "application/octet-stream").toLowerCase().slice(0, 100);
  const name = String(body.name ?? "").slice(0, 200);
  const key = `staging/${auth.userId}/${crypto.randomUUID()}.${extensionOf(name, type)}`;
  const upload = await env.MEDIA.createMultipartUpload(key, {
    httpMetadata: {
      contentType: storageTypeFor(type),
      cacheControl: "public, max-age=31536000, immutable",
    },
    customMetadata: {
      uploadedBy: auth.userId,
      uploadedAt: new Date().toISOString(),
      originalName: name,
      declaredType: type,
    },
  });
  return json({ key, uploadId: upload.uploadId, partBytes: PART_BYTES }, 200, env);
}

async function uploadPart(request, env, url) {
  const auth = await requireUser(request, env);
  if (auth.error) return json({ error: auth.error }, auth.status, env);

  const key = url.searchParams.get("key");
  const uploadId = url.searchParams.get("uploadId");
  const partNumber = Number(url.searchParams.get("part"));
  if (!ownsKey(auth, key) || !uploadId) return json({ error: "Unknown upload." }, 404, env);
  if (!Number.isSafeInteger(partNumber) || partNumber < 1 || partNumber > MAX_PARTS) {
    return json({ error: "Invalid part number." }, 400, env);
  }
  const length = Number(request.headers.get("content-length"));
  if (!Number.isSafeInteger(length) || length <= 0 || length > PART_BYTES) {
    return json({ error: "Invalid part size." }, 400, env);
  }

  try {
    const part = await env.MEDIA.resumeMultipartUpload(key, uploadId).uploadPart(partNumber, request.body);
    return json({ partNumber: part.partNumber, etag: part.etag }, 200, env);
  } catch {
    return json({ error: "That upload has expired. Try again." }, 404, env);
  }
}

async function completeMultipart(request, env) {
  const auth = await requireUser(request, env);
  if (auth.error) return json({ error: auth.error }, auth.status, env);

  const body = await request.json().catch(() => ({}));
  const { key, uploadId } = body;
  const parts = Array.isArray(body.parts) ? body.parts : [];
  if (!ownsKey(auth, key) || typeof uploadId !== "string") return json({ error: "Unknown upload." }, 404, env);
  if (parts.length === 0 || parts.length > MAX_PARTS
      || !parts.every((p) => Number.isSafeInteger(p?.partNumber) && typeof p?.etag === "string")) {
    return json({ error: "Invalid parts." }, 400, env);
  }

  let stored;
  try {
    stored = await env.MEDIA.resumeMultipartUpload(key, uploadId).complete(
      parts.map((p) => ({ partNumber: p.partNumber, etag: p.etag })),
    );
  } catch {
    return json({ error: "That upload couldn't be finished. Try again." }, 400, env);
  }

  const limits = await planLimitsFor(env, auth.token);
  const size = stored.size;
  if (size > limits.uploadBytes) {
    await env.MEDIA.delete(key);
    return tooLarge(limits, env);
  }

  // The type was only declared at the start; trust the bytes, as `upload`
  // does. A mismatch is kept as a plain download.
  const head = await env.MEDIA.get(key, { range: { offset: 0, length: 16 } });
  const declaredType = stored.customMetadata?.declaredType ?? "application/octet-stream";
  const sniffed = head ? sniffBytes(new Uint8Array(await new Response(head.body).arrayBuffer())) : null;
  let contentType = stored.httpMetadata?.contentType ?? "application/octet-stream";
  const mismatch = sniffed !== declaredType && contentType !== "application/octet-stream";
  if (mismatch) contentType = "application/octet-stream";

  // Hash the staged copy before anything is public.
  let sha256;
  try {
    const object = await env.MEDIA.get(key);
    const digest = new crypto.DigestStream("SHA-256");
    await object.body.pipeTo(digest);
    sha256 = hex(await digest.digest);
  } catch (error) {
    await env.MEDIA.delete(key).catch(() => undefined);
    throw error;
  }
  if (await isHashBanned(env, sha256)) {
    await env.MEDIA.delete(key);
    await recordBlockedUpload(env, sha256, auth.userId);
    return json({ error: "That file can't be uploaded. If you believe this is a mistake, contact support." }, 451, env);
  }

  // Publish under a fresh public key, then drop the staged copy.
  const ext = mismatch
    ? extensionOf(stored.customMetadata?.originalName ?? "", "application/octet-stream")
    : key.slice(key.lastIndexOf(".") + 1);
  const finalKey = `${auth.userId}/${crypto.randomUUID()}.${ext}`;
  try {
    const source = await env.MEDIA.get(key);
    await env.MEDIA.put(finalKey, source.body, {
      httpMetadata: { contentType, cacheControl: "public, max-age=31536000, immutable" },
      customMetadata: stored.customMetadata,
    });
    await env.MEDIA.delete(key);
    const url = `${env.PUBLIC_BASE}/v1/images/${finalKey}`;
    await registerAsset(env, { url, key: finalKey, sha256, bytes: size, contentType, userId: auth.userId });
    return json({ url, key: finalKey }, 200, env);
  } catch (error) {
    await env.MEDIA.delete(finalKey).catch(() => undefined);
    await env.MEDIA.delete(key).catch(() => undefined);
    throw error;
  }
}

async function abortMultipart(request, env) {
  const auth = await requireUser(request, env);
  if (auth.error) return json({ error: auth.error }, auth.status, env);
  const { key, uploadId } = await request.json().catch(() => ({}));
  if (!ownsKey(auth, key) || typeof uploadId !== "string") return json({ error: "Unknown upload." }, 404, env);
  await env.MEDIA.resumeMultipartUpload(key, uploadId).abort().catch(() => undefined);
  return json({ ok: true }, 200, env);
}

function hex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/* ---------------------------------------------------------- import by url */

/**
 * Fetch a remote image into R2 on the user's behalf.
 *
 * SSRF shape, in layers (no single layer is trusted alone):
 *   1. `isImportableUrl` refuses non-https URLs, credentials, odd ports, and
 *      hostnames that obviously name private/loopback/link-local space —
 *      re-checked on every redirect hop (max 3), same as link previews.
 *   2. `global_fetch_strictly_public` (wrangler.toml) makes the runtime
 *      refuse to connect to private/reserved IPs even if DNS lies to us
 *      between the check and the fetch (TOCTOU).
 *   3. The response must declare image/*, its first bytes must sniff as that
 *      same image type, and the body is capped at the upload limit while
 *      streaming — a header claiming 2 KB can still hide a 2 GB body.
 */
const IMPORT_UA = "DisbandImageImport/1.0 (+https://www.disband.dev)";
const IMPORT_MAX_HOPS = 3;
const IMPORT_TIMEOUT_MS = 15000;

function isImportableUrl(raw) {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2000) return false;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  // Imports become our bytes served from our origin: https only, so a
  // plaintext hop can never launder itself into a trusted CDN URL.
  if (parsed.protocol !== "https:") return false;
  if (!isFetchableUrl(raw)) return false;
  return true;
}

/** Read a body stream with a hard byte cap; null when it runs over. */
async function readCappedBytes(body, cap) {
  const reader = body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > cap) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function importFromUrl(request, env) {
  const auth = await requireUser(request, env);
  if (auth.error) return json({ error: auth.error }, auth.status, env);

  const uploadLimit = await env.UPLOAD_RATE_LIMITER.limit({ key: auth.userId });
  if (!uploadLimit.success) return json({ error: "Too many uploads. Try again shortly." }, 429, env);

  // The plan's own limit, as for uploads, never more than the global cap.
  const limit = Math.min(maxUploadBytes(env), (await planLimitsFor(env, auth.token)).uploadBytes);
  const limitMb = Math.round(limit / (1024 * 1024));

  let sourceUrl;
  try {
    sourceUrl = (await request.json())?.url;
  } catch {
    return json({ error: "Expected a JSON body with a url field." }, 400, env);
  }
  if (!isImportableUrl(sourceUrl)) {
    return json({ error: "That URL can't be imported. Use a direct https:// image link." }, 400, env);
  }

  // Follow redirects manually so every hop is revalidated; fetch's automatic
  // redirect following would not re-check the target.
  let upstream;
  try {
    let next = sourceUrl;
    for (let hop = 0; hop <= IMPORT_MAX_HOPS; hop++) {
      upstream = await fetch(next, {
        headers: {
          "user-agent": IMPORT_UA,
          accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
        },
        redirect: "manual",
        signal: AbortSignal.timeout(IMPORT_TIMEOUT_MS),
      });
      const location = upstream.headers.get("location");
      if (!(upstream.status >= 300 && upstream.status < 400 && location)) break;
      if (hop === IMPORT_MAX_HOPS) {
        return json({ error: "The image redirected too many times." }, 502, env);
      }
      next = new URL(location, next).toString();
      if (!isImportableUrl(next)) {
        return json({ error: "The image redirected somewhere it shouldn't." }, 502, env);
      }
    }
  } catch {
    return json({ error: "Could not reach that URL." }, 502, env);
  }

  if (!upstream.ok || !upstream.body) {
    return json({ error: `The image host answered ${upstream.status}.` }, 502, env);
  }

  const declared = (upstream.headers.get("content-type") ?? "application/octet-stream")
    .split(";", 1)[0].trim().toLowerCase();
  if (!declared.startsWith("image/")) {
    return json({ error: "That URL isn't an image." }, 400, env);
  }

  const contentLength = Number(upstream.headers.get("content-length") ?? 0);
  if (Number.isSafeInteger(contentLength) && contentLength > limit) {
    return json({ error: `That file is too large. The maximum is ${limitMb} MB.` }, 413, env);
  }

  const bytes = await readCappedBytes(upstream.body, limit);
  if (!bytes) {
    return json({ error: `That file is too large. The maximum is ${limitMb} MB.` }, 413, env);
  }

  // Trust the bytes, not the header: the declared type must sniff as itself.
  // Unknown bytes are refused outright — unlike `upload`, there is no
  // original filename to fall back on for an extension.
  const sniffed = await sniffInlineType(new Blob([bytes]));
  if (!sniffed || sniffed !== declared) {
    return json({ error: "That file isn't the image it claims to be." }, 400, env);
  }

  // From here the contract matches `upload`: key, hash-ban, register.
  let key;
  try {
    const contentType = storageTypeFor(declared);
    let filename = "image";
    try {
      const last = new URL(sourceUrl).pathname.split("/").pop();
      if (last) filename = last.slice(0, 200);
    } catch { /* keep the default */ }
    key = `${auth.userId}/${crypto.randomUUID()}.${extensionOf(filename, declared)}`;
    const url = `${env.PUBLIC_BASE}/v1/images/${key}`;

    const sha256 = hex(await crypto.subtle.digest("SHA-256", bytes));
    if (await isHashBanned(env, sha256)) {
      key = null;
      await recordBlockedUpload(env, sha256, auth.userId);
      return json({ error: "That file can't be uploaded. If you believe this is a mistake, contact support." }, 451, env);
    }

    await env.MEDIA.put(key, bytes, {
      httpMetadata: {
        contentType,
        cacheControl: "public, max-age=31536000, immutable",
      },
      customMetadata: {
        uploadedBy: auth.userId,
        uploadedAt: new Date().toISOString(),
        importedFrom: sourceUrl.slice(0, 500),
      },
    });
    await registerAsset(env, { url, key, sha256, bytes: bytes.byteLength, contentType, userId: auth.userId });
    return json({ url, key }, 200, env);
  } catch (error) {
    if (key) await env.MEDIA.delete(key).catch(() => undefined);
    throw error;
  }
}

/** Supabase REST with the service key, or null when it isn't configured. */
async function supabaseAdmin(env, path, init = {}) {
  const key = env.SUPABASE_SERVICE_KEY;
  if (!key) return null;
  return fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
}

async function isHashBanned(env, sha256) {
  try {
    const response = await supabaseAdmin(env, `banned_media_hashes?sha256=eq.${sha256}&select=sha256`);
    if (!response || !response.ok) return false;
    const rows = await response.json();
    return Array.isArray(rows) && rows.length > 0;
  } catch {
    // Never block a legitimate upload because the lookup failed; the sweep
    // will catch it within five hours.
    return false;
  }
}

async function recordBlockedUpload(env, sha256, userId) {
  try {
    await supabaseAdmin(env, "moderation_actions", {
      method: "POST",
      body: JSON.stringify({
        action: "blocked_upload",
        src_table: "media",
        src_id: sha256,
        owner_id: userId ?? null,
        category: "csam",
        reason: "Upload matched a banned hash",
        actor: "cdn",
      }),
    });
  } catch { /* logging only */ }
}

async function registerAsset(env, { url, key, sha256, bytes, contentType, userId }) {
  try {
    await supabaseAdmin(env, "media_assets?on_conflict=url", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates" },
      body: JSON.stringify({
        url, storage_key: key, sha256, bytes, content_type: contentType,
        owner_id: userId ?? null, scan_state: "pending",
      }),
    });
  } catch { /* best effort */ }
}

/** Preserve a blocked object outside public media routes for later review. */
// Secret DMs: the server's sweep deletes attachments of expired messages.
// Admin-secret only; takes up to 100 media keys per call.
async function adminDelete(request, env) {
  const secret = request.headers.get("x-admin-secret");
  if (!env.ADMIN_SECRET || !secret || !constantTimeEqual(secret, env.ADMIN_SECRET)) {
    return json({ error: "Unauthorized" }, 401, env);
  }
  const body = await request.json().catch(() => ({}));
  const mediaKey = /^[0-9a-f-]{36}(?:\/[0-9a-f-]{36})?\.[a-z0-9]+$/i;
  const keys = Array.isArray(body.keys) ? body.keys.filter((k) => typeof k === "string" && mediaKey.test(k)) : [];
  if (keys.length === 0 || keys.length > 100) return json({ error: "Give 1 to 100 valid keys" }, 400, env);
  await env.MEDIA.delete(keys);
  return json({ deleted: keys.length }, 200, env);
}

async function quarantine(request, env) {
  const secret = request.headers.get("x-admin-secret");
  if (!env.ADMIN_SECRET || !secret || !constantTimeEqual(secret, env.ADMIN_SECRET)) {
    return json({ error: "Unauthorized" }, 401, env);
  }
  const body = await request.json().catch(() => ({}));
  const key = body.key;
  let sha256 = body.sha256;
  const mediaKey = /^[0-9a-f-]{36}(?:\/[0-9a-f-]{36})?\.[a-z0-9]+$/i;
  if (typeof key !== "string" || !mediaKey.test(key)
      || (sha256 !== undefined && (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(sha256)))) {
    return json({ error: "Invalid key or sha256" }, 400, env);
  }

  // No hash given: work it out here. Large videos are too big for the caller
  // to download, and suspected abuse material should never have to leave
  // Cloudflare just to be fingerprinted. The digest streams, so size is no
  // problem; the object is then read again for the copy.
  if (sha256 === undefined) {
    const source = await env.MEDIA.get(key);
    if (!source) return json({ error: "Not found", quarantineKey: null }, 404, env);
    const digest = new crypto.DigestStream("SHA-256");
    await source.body.pipeTo(digest);
    sha256 = [...new Uint8Array(await digest.digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  sha256 = sha256.toLowerCase();

  const object = await env.MEDIA.get(key);
  if (!object) return json({ error: "Not found", quarantineKey: null }, 404, env);

  const quarantineKey = `quarantine/${sha256}`;
  await env.MEDIA.put(quarantineKey, object.body, {
    httpMetadata: { contentType: object.httpMetadata?.contentType ?? "application/octet-stream" },
    customMetadata: {
      ...(object.customMetadata ?? {}),
      quarantinedAt: new Date().toISOString(),
      originalKey: key,
      legalHold: "preserve-90-days",
    },
  });
  await env.MEDIA.delete(key);

  return json({ ok: true, quarantineKey, sha256 }, 200, env);
}

async function sniffInlineType(file) {
  return sniffBytes(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
}

function sniffBytes(bytes) {
  const ascii = String.fromCharCode(...bytes);
  if (bytes[0] === 0x89 && ascii.slice(1, 4) === "PNG") return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (ascii.startsWith("GIF87a") || ascii.startsWith("GIF89a")) return "image/gif";
  if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") return "image/webp";
  if (ascii.startsWith("%PDF-")) return "application/pdf";
  if (ascii.slice(4, 8) === "ftyp") return "video/mp4";
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return "video/webm";
  return null;
}

/* ------------------------------------------------------------------- serve */

async function serve(request, env, key, ctx) {
  const legacyKey = /^[0-9a-f-]{36}\.[a-z0-9]+$/i;
  const userKey = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.[a-z0-9]+$/i;
  if (!legacyKey.test(key) && !userKey.test(key)) {
    return json({ error: "Bad key" }, 400, env);
  }

  // Range requests matter for video scrubbing, so the request's own headers
  // are handed to R2 — but only when a range was actually asked for. Passing
  // them unconditionally made R2 report a range on every request, and the
  // response came back 206 to clients that had not asked for one, which is
  // not a valid answer to a plain GET.
  const wantsRange = request.headers.has("range");

  if (request.method === "GET" && !wantsRange && env.IMAGES && RESIZABLE.test(key)) {
    const params = new URL(request.url).searchParams;
    const size = Number(params.get("w"));
    if (THUMB_SIZES.has(size)) {
      const thumb = await serveThumbnail(request, env, key, size, params.get("still") === "1", ctx);
      if (thumb) return thumb;
    }
  }

  if (request.method === "GET" && !wantsRange && env.IMAGES
      && HEIC_CANDIDATE.test(key) && !new URL(request.url).searchParams.has("original")) {
    const converted = await serveHeicAsJpeg(request, env, key, ctx);
    if (converted) return converted;
  }
  const object = await env.MEDIA.get(key, {
    ...(wantsRange ? { range: request.headers } : {}),
    onlyIf: request.headers,
  });

  if (object === null) return json({ error: "Not found" }, 404, env);

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set("cache-control", "public, max-age=31536000, immutable");
  headers.set("access-control-allow-origin", "*");
  headers.set("x-content-type-options", "nosniff");
  // Never let a stored file execute as a document on this origin.
  headers.set("content-security-policy", "default-src 'none'; sandbox");

  if (!("body" in object)) {
    // A conditional request that matched: nothing to send.
    return new Response(null, { status: 304, headers });
  }
  if (wantsRange && object.range) {
    headers.set("content-range",
      `bytes ${object.range.offset}-${object.range.offset + object.range.length - 1}/${object.size}`);
  }
  headers.set("accept-ranges", "bytes");

  const status = wantsRange && object.range ? 206 : 200;
  return new Response(request.method === "HEAD" ? null : object.body, { status, headers });
}

/* ------------------------------------------------------------ thumbnails */

/**
 * `?w=<size>` serves a small square copy instead of the full upload: space
 * icons are drawn at 48px but were often uploaded as multi-megabyte photos
 * or GIFs, which is what made the space list slow to fill in. `&still=1`
 * gives just the first frame of an animated image, so a GIF icon costs a
 * few KB until someone hovers it. Made by the Images binding once per edge
 * location and cached there, so nothing extra is stored and every existing
 * upload gets it without being uploaded again. Only a few sizes are allowed,
 * so the cache can't be filled with every possible width.
 */
const THUMB_SIZES = new Set([64, 96, 128, 256]);
const RESIZABLE = /\.(png|jpe?g|gif|webp|avif)$/i;

async function serveThumbnail(request, env, key, size, still, ctx) {
  const cache = caches.default;
  const cacheUrl = new URL(request.url);
  cacheUrl.search = `?w=${size}${still ? "&still=1" : ""}`;
  const cacheKey = new Request(cacheUrl.toString(), { method: "GET" });
  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  const object = await env.MEDIA.get(key);
  if (object === null) return null;
  try {
    const result = await env.IMAGES.input(object.body)
      .transform({ width: size, height: size, fit: "cover" })
      .output({ format: "image/webp", quality: 85, anim: !still });
    const made = result.response();
    const tag = `${object.httpEtag.replace(/"$/, "")}-w${size}${still ? "s" : ""}"`;
    const response = new Response(made.body, { status: 200, headers: imageHeaders("image/webp", tag) });
    const toCache = response.clone();
    if (ctx) ctx.waitUntil(cache.put(cacheKey, toCache));
    else await cache.put(cacheKey, toCache);
    return response;
  } catch (err) {
    // Couldn't make one (an unusual file, Images unavailable): the original.
    console.error("thumbnail failed", key, size, err);
    return null;
  }
}

/* ------------------------------------------------------------ GIF thumbnails */

/**
 * `/v1/gif/thumb?url=<gif>&w=240`: the GIF scaled down to that width, as
 * animated WebP, for the picker grid.
 *
 * Favourite GIFs are stored as the full-size original (Klipy's smaller
 * renditions have unrelated file names, so they can't be derived from it),
 * and a grid of those was megabytes before anything moved. Only GIF hosts the
 * app already uses are accepted (Klipy, Giphy, and this CDN's own uploads),
 * so this can't be used to fetch arbitrary pages. Each thumbnail is made once
 * per edge location and cached there. Anything the Images binding can't
 * handle is sent to the original instead, so the picker never shows a hole.
 */
const GIF_THUMB_WIDTHS = new Set([160, 240, 320]);
const GIF_THUMB_HOSTS = [
  /^(?:[a-z0-9-]+\.)*klipy\.com$/i,
  /^(?:[a-z0-9-]+\.)*klipy\.co$/i,
  /^(?:[a-z0-9-]+\.)*giphy\.com$/i,
];

async function gifThumb(request, env, params, ctx) {
  const width = Number(params.get("w"));
  const raw = params.get("url") ?? "";
  let source;
  try {
    source = new URL(raw);
  } catch {
    return json({ error: "Bad url" }, 400, env);
  }
  if (!GIF_THUMB_WIDTHS.has(width) || source.protocol !== "https:") {
    return json({ error: "Bad request" }, 400, env);
  }
  const own = source.hostname === "cdn.disband.dev";
  const ownKey = own ? source.pathname.replace(/^\/v1\/images\//, "") : null;
  // Our own uploads: only the image keys serve() accepts (never the GIF
  // search cache that shares the bucket).
  const ownOk = own && /^[0-9a-f-]{36}(?:\/[0-9a-f-]{36})?\.(?:gif|webp|png|jpe?g)$/i.test(ownKey ?? "");
  if (own ? !ownOk : !GIF_THUMB_HOSTS.some((re) => re.test(source.hostname))) {
    return json({ error: "Host not allowed" }, 400, env);
  }
  if (!env.IMAGES) return Response.redirect(source.toString(), 302);

  const cache = caches.default;
  const cacheKey = new Request(
    `https://cdn.disband.dev/v1/gif/thumb?w=${width}&url=${encodeURIComponent(source.toString())}`,
    { method: "GET" },
  );
  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  try {
    let body;
    if (own) {
      const object = await env.MEDIA.get(ownKey);
      if (!object) return json({ error: "Not found" }, 404, env);
      body = object.body;
    } else {
      const upstream = await fetch(source.toString(), { redirect: "error", cf: { cacheTtl: 86400 } });
      if (!upstream.ok || !upstream.body) return Response.redirect(source.toString(), 302);
      const length = Number(upstream.headers.get("content-length") ?? 0);
      // Very large originals would cost more to shrink than to show.
      if (length > 40 * 1024 * 1024) return Response.redirect(source.toString(), 302);
      body = upstream.body;
    }
    const result = await env.IMAGES.input(body)
      .transform({ width, fit: "scale-down" })
      .output({ format: "image/webp", quality: 80, anim: true });
    const made = result.response();
    const response = new Response(made.body, { status: 200, headers: imageHeaders("image/webp") });
    ctx.waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  } catch (err) {
    console.error("gif thumb failed", source.hostname, err);
    return Response.redirect(source.toString(), 302);
  }
}

/* ------------------------------------------------------------ HEIC → JPEG */

/**
 * HEIC/HEIF photos only display on Apple devices. Older iPhone builds also
 * sent them named .jpg, so the bytes are checked, not the name. They stay
 * stored as uploaded; what's served is a JPEG made by the Images binding,
 * cached at the edge so each photo is converted once per location rather
 * than stored twice. `?original=1` returns the file as it was uploaded.
 */
const HEIC_CANDIDATE = /\.(jpe?g|hei[cf])$/i;
const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]);

function isHeic(bytes) {
  if (bytes.length < 12) return false;
  const ascii = (from, to) => String.fromCharCode(...bytes.subarray(from, to));
  return ascii(4, 8) === "ftyp" && HEIC_BRANDS.has(ascii(8, 12));
}

/** The first chunk of a stream, and a stream that still yields all of it. */
async function peek(body) {
  const reader = body.getReader();
  const first = await reader.read();
  const head = first.done ? new Uint8Array() : first.value;
  const stream = new ReadableStream({
    start(controller) {
      if (head.length) controller.enqueue(head);
    },
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
  return { head, stream };
}

function imageHeaders(contentType, etag) {
  const headers = new Headers();
  headers.set("content-type", contentType);
  if (etag) headers.set("etag", etag);
  headers.set("cache-control", "public, max-age=31536000, immutable");
  headers.set("access-control-allow-origin", "*");
  headers.set("x-content-type-options", "nosniff");
  headers.set("content-security-policy", "default-src 'none'; sandbox");
  return headers;
}

/** A JPEG response for a HEIC photo, or null to serve the file as usual. */
async function serveHeicAsJpeg(request, env, key, ctx) {
  const cache = caches.default;
  const cacheKey = new Request(new URL(request.url).toString(), { method: "GET" });
  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  const object = await env.MEDIA.get(key);
  if (object === null) return null;
  const { head, stream } = await peek(object.body);
  const etag = object.httpEtag;

  if (!isHeic(head)) {
    // An ordinary JPEG: send it on without reading it twice.
    const headers = imageHeaders(object.httpMetadata?.contentType ?? "image/jpeg", etag);
    headers.set("accept-ranges", "bytes");
    return new Response(stream, { status: 200, headers });
  }

  try {
    const result = await env.IMAGES.input(stream).output({ format: "image/jpeg", quality: 85 });
    const converted = result.response();
    const response = new Response(converted.body, {
      status: 200,
      headers: imageHeaders("image/jpeg", etag.replace(/"$/, '-jpg"')),
    });
    const toCache = response.clone();
    if (ctx) ctx.waitUntil(cache.put(cacheKey, toCache));
    else await cache.put(cacheKey, toCache);
    return response;
  } catch (err) {
    console.error("heic conversion failed", key, err);
    return null;
  }
}

/* ----------------------------------------------------------- link preview */

/**
 * Only public http(s) targets are fetched.
 *
 * A preview endpoint fetches whatever URL it is handed, which is a request
 * forgery primitive if the target can be an internal address. Workers cannot
 * reach a private network from the edge, but a hostname is still refused when
 * it obviously names one — the check costs nothing and does not rely on that
 * staying true.
 */
function isFetchableUrl(raw) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;

  if (parsed.username || parsed.password || (parsed.port && !["80", "443"].includes(parsed.port))) return false;
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (host.endsWith(".local")) return false;
  if (host.startsWith("[")) return false; // Preview service accepts DNS names and public IPv4 only.
  if (/^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)) return false;
  if (/^(?:22[4-9]|2[3-5]\d)\./.test(host)) return false;
  if (/^198\.(?:18|19)\./.test(host)) return false;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) return false;
  if (/^(?:0|127|10)\./.test(host)) return false;
  if (/^169\.254\./.test(host)) return false;
  if (/^192\.168\./.test(host)) return false;
  if (/^172\.(?:1[6-9]|2\d|3[01])\./.test(host)) return false;
  if (host === "[::1]" || host === "::1") return false;
  return true;
}

function decodeHtml(text) {
  return text
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&apos;/g, "'");
}

function metaContent(html, key) {
  const re = new RegExp(
    `<meta[^>]+(?:property|name)=["']${key}["'][^>]+content=["']([^"']+)["']|`
      + `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${key}["']`,
    "i",
  );
  const match = html.match(re);
  return decodeHtml((match?.[1] ?? match?.[2] ?? "").trim()) || undefined;
}

async function linkPreview(request, env, target) {
  const caller = request.headers.get("cf-connecting-ip") ?? "unknown";
  const allowed = await env.PREVIEW_RATE_LIMITER.limit({ key: caller });
  if (!allowed.success) return json({ error: "Too many preview requests." }, 429, env);
  if (!target) return json({ error: "Missing url parameter." }, 400, env);
  if (!isFetchableUrl(target)) return json({ error: "Invalid or disallowed url." }, 400, env);

  // Previews of the same link are identical for everyone, so one scrape per
  // hour serves every client rather than every client scraping for itself.
  const cache = caches.default;
  const cacheKey = new Request(`https://cdn.disband.dev/v1/link/preview?url=${encodeURIComponent(target)}`);
  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  let upstream;
  try {
    let next = target;
    for (let hop = 0; hop <= 5; hop++) {
      upstream = await fetch(next, {
        headers: { "user-agent": "DisbandLinkPreview/1.0 (+https://www.disband.dev)" },
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
        cf: { cacheTtl: 3600 },
      });
      const location = upstream.headers.get("location");
      if (!(upstream.status >= 300 && upstream.status < 400 && location)) break;
      if (hop === 5) return json({ error: "Preview unavailable." }, 502, env);
      next = new URL(location, next).toString();
      if (!isFetchableUrl(next)) return json({ error: "Preview unavailable." }, 502, env);
    }
  } catch {
    return json({ error: "Preview unavailable." }, 502, env);
  }

  if (!upstream.ok) return json({ error: "Preview unavailable." }, 502, env);
  if (!(upstream.headers.get("content-type") ?? "").includes("html")) {
    return json({ error: "Preview unavailable." }, 502, env);
  }

  // Open Graph tags live in <head>; reading the whole of a large page to find
  // them wastes the Worker's memory and time budget.
  // Bound bytes while streaming; slicing after .text() already allocated the
  // entire attacker-controlled response.
  const reader = upstream.body?.getReader();
  if (!reader) return json({ error: "Preview unavailable." }, 502, env);
  const decoder = new TextDecoder();
  let html = "";
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 512 * 1024) { await reader.cancel(); break; }
      html += decoder.decode(value, { stream: true });
    }
    html += decoder.decode();
  } catch { return json({ error: "Preview unavailable." }, 502, env); }
  finally { reader.releaseLock(); }

  const title = metaContent(html, "og:title")
    ?? metaContent(html, "twitter:title")
    ?? html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim();
  const description = metaContent(html, "og:description")
    ?? metaContent(html, "description")
    ?? metaContent(html, "twitter:description");
  const image = metaContent(html, "og:image") ?? metaContent(html, "twitter:image");

  if (!title && !description && !image) {
    return json({ error: "Preview unavailable." }, 502, env);
  }

  let site = target;
  try {
    site = new URL(target).hostname;
  } catch {
    // keep the raw url
  }

  const body = {
    title: decodeHtml(title ?? site),
    description: description ? decodeHtml(description) : undefined,
    image: image && /^https:\/\//i.test(image) ? decodeHtml(image) : undefined,
    site,
  };

  const response = new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      "content-type": "application/json",
      "cache-control": "public, max-age=3600",
      ...corsHeaders(env),
    },
  });
  await cache.put(cacheKey, response.clone());
  return response;
}

/* -------------------------------------------------------------------- gifs */

/**
 * GIF search, proxied so the API key stays on the server.
 *
 * The provider changed twice, once for a rate limit and once for a shutdown.
 * Giphy's free key allowed 100 calls an hour and 1,000 a day — a few hundred
 * people opening the picker past that before lunch broke it for everyone —
 * and Tenor, which had the headroom, was decommissioned by Google in June
 * 2026.
 *
 * Klipy is the current provider: a Tenor-style API (key in the path, fully
 * stated renditions) whose public allowance does not force a redesign. The
 * rate limit is still shaped around rather than trusted, though, because the
 * traffic makes caching nearly free: what costs a call is a *distinct cold
 * query*, not a user. Searches cluster hard — a hundred people type "cat",
 * "lol", "ok" — and the picker's opening screen is one query shared by
 * everybody. Two caches sit in front of Klipy:
 *
 *   1. The colo's edge cache. Free, instant, per-datacentre.
 *   2. R2, which every colo shares and which survives evictions.
 *
 * R2 also keeps answers well past the point where they are served as fresh,
 * so if Klipy does refuse, the picker shows a slightly old result rather than
 * an error. A day-old list of cat GIFs is not wrong; it is only unfashionable.
 */
async function gifSearch(request, env, params) {
  const caller = request.headers.get("cf-connecting-ip") ?? "unknown";
  const allowed = await env.GIF_RATE_LIMITER.limit({ key: caller });
  if (!allowed.success) return json({ error: "Too many GIF requests." }, 429, env);
  // Normalised so "Cat", "cat " and "CAT" are one cache entry rather than
  // three calls against the same allowance.
  const q = (params.get("q") ?? "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 100);
  const limit = Math.min(Math.max(Number(params.get("limit")) || 20, 1), 50);

  const edge = caches.default;
  const edgeKey = new Request(
    `https://cdn.disband.dev/v1/giphy/search?q=${encodeURIComponent(q)}&limit=${limit}`,
  );
  const edgeHit = await edge.match(edgeKey);
  if (edgeHit) return edgeHit;

  const stored = await readGifCache(env, q, limit);
  if (stored && stored.age < GIF_FRESH_SECONDS) {
    const response = gifResponse(env, stored.results);
    await edge.put(edgeKey, response.clone());
    return response;
  }

  let results;
  try {
    results = env.KLIPY_APP_KEY
      ? await searchKlipy(env, q, limit)
      : env.GIPHY_API_KEY
        ? await searchGiphy(env, q, limit)
        : await legacyGifSearch(env, q, limit);
  } catch (err) {
    // Rate-limited or down. A stale answer beats an empty picker, and this is
    // exactly the moment the allowance has run out.
    if (stored) return gifResponse(env, stored.results, { stale: true });
    return json({ error: err.message ?? "Could not reach GIF search." }, 502, env);
  }

  await writeGifCache(env, q, limit, results);
  const response = gifResponse(env, results);
  await edge.put(edgeKey, response.clone());
  return response;
}

/** How long a cached answer is served without asking Klipy again. */
const GIF_FRESH_SECONDS = 6 * 60 * 60;
/** How long it stays usable as a fallback once Klipy refuses. */
const GIF_STALE_SECONDS = 30 * 24 * 60 * 60;

function gifResponse(env, results, { stale = false } = {}) {
  return new Response(JSON.stringify({ results }), {
    status: 200,
    headers: {
      "content-type": "application/json",
      "cache-control": `public, max-age=${GIF_FRESH_SECONDS}`,
      // Visible in devtools, so "why is this GIF list old" has an answer.
      ...(stale ? { "x-disband-gif-cache": "stale" } : {}),
      ...corsHeaders(env),
    },
  });
}

/**
 * Where a cached search lives in the bucket.
 *
 * The prefix cannot match the flat or user-scoped UUID keys accepted by
 * `serve()`, so cache objects are unreachable through /v1/images/.
 */
function gifCacheKey(q, limit) {
  return `gif-cache/${limit}/${encodeURIComponent(q || "__trending__")}.json`;
}

async function readGifCache(env, q, limit) {
  try {
    const object = await env.MEDIA.get(gifCacheKey(q, limit));
    if (!object) return null;
    const body = await object.json();
    const age = (Date.now() - (body.storedAt ?? 0)) / 1000;
    if (age > GIF_STALE_SECONDS) return null;
    return { results: body.results ?? [], age };
  } catch {
    // A cache that cannot be read is a cache miss, never an error.
    return null;
  }
}

async function writeGifCache(env, q, limit, results) {
  if (!results?.length) return;
  try {
    await env.MEDIA.put(
      gifCacheKey(q, limit),
      JSON.stringify({ storedAt: Date.now(), results }),
      { httpMetadata: { contentType: "application/json" } },
    );
  } catch {
    // Failing to cache is not worth failing the request over.
  }
}

/**
 * One GIF, in the shape every client already reads.
 *
 * `mp4` is the addition: an animated GIF is several times the bytes of the
 * same clip as video, and the URL used to have to be invented by swapping a
 * file extension — which 403s for the renditions that have no mp4. Both Giphy
 * and Klipy state it for the ones that do, so it is passed through rather
 * than guessed.
 */
function gifResult({ id, title, gif, preview, mp4, width, height }) {
  return {
    id,
    title,
    url: gif,
    preview: preview ?? gif,
    mp4,
    width: Number(width) || undefined,
    height: Number(height) || undefined,
    // The old nested Giphy shape, kept so an older client build still works.
    images: { fixed_width: { url: preview ?? gif }, original: { url: gif } },
  };
}

/**
 * The first URL of a format, walking renditions largest-first.
 *
 * Klipy publishes each rendition as a full object ({ url, width, height,
 * size }) in several sizes; callers pick which size they want by ordering the
 * list, and the format by name.
 */
function firstUrl(file, format, sizes) {
  for (const size of sizes) {
    const rendition = file?.[size]?.[format];
    if (rendition?.url) return rendition;
  }
  return null;
}

/**
 * Klipy search, or trending when the query is empty.
 *
 * Klipy's API is Tenor-shaped — app key in the path, never in query or header
 * — so the key cannot leak into a log or a referrer. Its v1 response nests
 * the array twice ({ data: { data: [...] }}) and each item carries a numeric
 * id plus a `file` tree keyed by size (hd/md/sm/xs) then format
 * (gif/webp/jpg/mp4/webm). That is flattened down to the one gifResult shape
 * every client already reads, with the small mp4 kept for the picker grid and
 * the full-size gif kept for what actually gets sent in chat.
 */
async function searchKlipy(env, q, limit) {
  const base = (env.KLIPY_BASE_URL ?? "https://api.klipy.com/api/v1/").replace(/\/+$/, "");
  const content = env.KLIPY_CONTENT_FILTER ?? "medium";

  // Klipy's per_page floor is 8 and cap is 50, so ask for the clamped size
  // and slice to the requested limit to keep the response contract exact.
  const perPage = Math.min(50, Math.max(8, limit));

  // Only the formats this client can show (gif, webp, mp4); Klipy says that
  // roughly halves the payload, and this response is cached for hours.
  const params = new URLSearchParams({
    per_page: String(perPage),
    content_filter: content,
    format_filter: "gif,webp,mp4",
  });
  if (q) params.set("q", q);

  const endpoint = `${base}/${env.KLIPY_APP_KEY}/gifs/${q ? "search" : "trending"}?${params}`;

  const res = await fetch(endpoint, { cf: { cacheTtl: GIF_FRESH_SECONDS } });
  if (!res.ok) {
    throw new Error(
      res.status === 429
        ? "GIF search is rate limited right now."
        : `GIF search failed (${res.status}).`,
    );
  }
  const payload = await res.json();
  const items = payload?.data?.data ?? [];

  return items
    .map((item) => {
      const gif = firstUrl(item.file, "gif", ["hd", "md", "sm"]);
      return gifResult({
        id: String(item.id ?? item.slug ?? ""),
        title: item.title,
        gif: gif?.url,
        preview: firstUrl(item.file, "gif", ["sm", "md", "xs", "hd"])?.url ?? gif?.url,
        mp4: firstUrl(item.file, "mp4", ["sm", "md"])?.url,
        width: gif?.width,
        height: gif?.height,
      });
    })
    .slice(0, limit)
    .filter((gif) => gif.url);
}

async function searchGiphy(env, q, limit) {
  const rating = env.GIPHY_RATING ?? "pg-13";
  const endpoint = q
    ? `https://api.giphy.com/v1/gifs/search?api_key=${env.GIPHY_API_KEY}&q=${encodeURIComponent(q)}&limit=${limit}&rating=${rating}&bundle=messaging_non_clips`
    : `https://api.giphy.com/v1/gifs/trending?api_key=${env.GIPHY_API_KEY}&limit=${limit}&rating=${rating}&bundle=messaging_non_clips`;

  const res = await fetch(endpoint, { cf: { cacheTtl: GIF_FRESH_SECONDS } });
  if (!res.ok) {
    throw new Error(
      res.status === 429
        ? "GIF search is rate limited right now."
        : `GIF search failed (${res.status}).`,
    );
  }
  const payload = await res.json();

  return (payload.data ?? []).map((item) => gifResult({
    id: item.id,
    title: item.title,
    gif: item.images?.original?.url,
    preview: item.images?.fixed_width?.url ?? item.images?.preview_gif?.url,
    mp4: item.images?.original_mp4?.url ?? item.images?.looping?.mp4,
    width: item.images?.original?.width,
    height: item.images?.original?.height,
  })).filter((gif) => gif.url);
}

/**
 * The old media host, which still holds a Giphy key.
 *
 * Used while no GIPHY_API_KEY is set here, so the clients could be pointed at
 * this origin before the key moved rather than after. Returns the same
 * normalised results as the direct path so both feed the same cache.
 */
async function legacyGifSearch(env, q, limit) {
  const legacy = env.LEGACY_GIPHY_URL ?? "https://api.wsgpolar.me/v1/giphy/search";
  const res = await fetch(`${legacy}?q=${encodeURIComponent(q)}&limit=${limit}`, {
    cf: { cacheTtl: GIF_FRESH_SECONDS },
  });
  if (!res.ok) throw new Error(`GIF search failed (${res.status}).`);
  const payload = await res.json();
  const rows = payload.results ?? payload.data ?? [];

  return rows.map((item) => gifResult({
    id: item.id,
    title: item.title,
    gif: item.url ?? item.images?.original?.url,
    preview: item.preview ?? item.images?.fixed_width?.url,
    mp4: item.mp4,
    width: item.width,
    height: item.height,
  })).filter((gif) => gif.url);
}

/* ----------------------------------------------------------------- ingest */

async function ingest(request, env) {
  const secret = request.headers.get("x-migration-secret");
  if (!env.MIGRATION_SECRET || !secret || !constantTimeEqual(secret, env.MIGRATION_SECRET)) {
    return json({ error: "Forbidden" }, 403, env);
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Expected a JSON body." }, 400, env);
  }
  const { sourceUrl, key } = payload;
  if (!sourceUrl || !key || key.includes("/") || key.includes("..")) {
    return json({ error: "sourceUrl and a flat key are required" }, 400, env);
  }
  let source;
  try {
    source = new URL(sourceUrl);
  } catch {
    return json({ error: "Invalid sourceUrl" }, 400, env);
  }
  if (source.origin !== env.LEGACY_MEDIA_ORIGIN || !source.pathname.startsWith("/v1/images/")) {
    return json({ error: "Source origin is not allowed" }, 400, env);
  }

  // Already copied: say so rather than fetching it again, so the script can
  // be re-run safely after a failure part way through.
  const existing = await env.MEDIA.head(key);
  if (existing) return json({ ok: true, key, skipped: true }, 200, env);

  // Workers only support "follow" or "manual" here ("error" throws 1101).
  const upstream = await fetch(source.toString(), { redirect: "manual" });
  if (upstream.status >= 300 && upstream.status < 400) {
    return json({ error: `Upstream redirect ${upstream.status}`, key }, 502, env);
  }
  if (!upstream.ok || !upstream.body) {
    return json({ error: `Upstream ${upstream.status}`, key }, 502, env);
  }

  await env.MEDIA.put(key, upstream.body, {
    httpMetadata: {
      contentType: storageTypeFor((upstream.headers.get("content-type") ?? "application/octet-stream").split(";", 1)[0].toLowerCase()),
      cacheControl: "public, max-age=31536000, immutable",
    },
    customMetadata: { migratedFrom: sourceUrl, migratedAt: new Date().toISOString() },
  });

  return json({ ok: true, key }, 200, env);
}

/* -------------------------------------------------------------------- auth */

/**
 * Uploads require a signed-in Disband user.
 *
 * The old endpoint accepted anything from anyone, which makes the bucket free
 * storage for whoever finds the URL.
 *
 * The token is checked by asking Supabase who it belongs to, rather than by
 * verifying a signature here. That costs one request per upload — irrelevant
 * next to storing the file — and in exchange the Worker holds no secret at
 * all: the anon key is already public in every client. It also means a
 * session that has been revoked stops working immediately, which a local
 * signature check cannot know.
 */
async function requireUser(request, env) {
  if (env.REQUIRE_AUTH !== "true") return { error: "Upload authentication is misconfigured.", status: 503 };

  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return { error: "Sign in to upload.", status: 401 };

  try {
    const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
      headers: {
        apikey: env.SUPABASE_ANON_KEY,
        authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) return { error: "Session expired — sign in again.", status: 401 };
    const user = await res.json();
    if (!user?.id) return { error: "Invalid session.", status: 401 };
    return { userId: user.id, token };
  } catch {
    return { error: "Could not verify your session.", status: 503 };
  }
}

function constantTimeEqual(left, right) {
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) difference |= (a[i % a.length] ?? 0) ^ (b[i % b.length] ?? 0);
  return difference === 0;
}

/* ------------------------------------------------------------------- utils */

function corsHeaders(env) {
  return {
    "access-control-allow-origin": env.ALLOWED_ORIGIN ?? "*",
    "access-control-allow-methods": "GET, HEAD, POST, PUT, OPTIONS",
    "access-control-allow-headers": "authorization, content-type, x-migration-secret",
    "access-control-max-age": "86400",
  };
}

function preflight(env) {
  return new Response(null, { status: 204, headers: corsHeaders(env) });
}

function json(body, status, env) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...corsHeaders(env) },
  });
}
