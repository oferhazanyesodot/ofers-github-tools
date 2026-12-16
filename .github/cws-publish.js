/**
 * Upload a zip to the Chrome Web Store and submit it for review (Chrome Web
 * Store API v2). Run by .github/workflows/publish.yml; can also run locally.
 * No dependencies.
 *
 *   CWS_ACCESS_TOKEN=…                        an access token with the chromewebstore scope
 *                                             (GitHub Actions gets one keylessly, through
 *                                             Workload Identity Federation), or:
 *   CWS_SERVICE_ACCOUNT_KEY='{…json key…}'   a service account JSON key, for local use
 *   CWS_PUBLISHER_ID=…                        Developer Dashboard → Publisher → Settings
 *   CWS_EXTENSION_ID=…                        the item's 32-letter ID
 *   node .github/cws-publish.js dist/<package>.zip [--upload-only]
 *   node .github/cws-publish.js --status      only print the item's store status
 *
 * The item must already exist (first version uploaded by hand, listing and
 * privacy tabs filled in). A key never leaves this process except to
 * Google's token endpoint, as a signed JWT.
 */
const crypto = require("crypto");
const fs = require("fs");

const SCOPE = "https://www.googleapis.com/auth/chromewebstore";
const API = "https://chromewebstore.googleapis.com";

const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

/** A signed RS256 JWT asking Google for an access token for the service account. */
function serviceAccountJwt(key, now = Math.floor(Date.now() / 1000)) {
  if (!key || !key.client_email || !key.private_key) throw new Error("CWS_SERVICE_ACCOUNT_KEY is not a service account JSON key");
  const header = { alg: "RS256", typ: "JWT", ...(key.private_key_id ? { kid: key.private_key_id } : {}) };
  const claims = {
    iss: key.client_email,
    scope: SCOPE,
    aud: key.token_uri || "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  };
  const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  const sig = crypto.createSign("RSA-SHA256").update(unsigned).sign(key.private_key);
  return `${unsigned}.${b64url(sig)}`;
}

async function accessToken(key) {
  const res = await fetch(key.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: serviceAccountJwt(key) }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new Error(`token request failed (${res.status}): ${body.error_description || body.error || "no token"}`);
  return body.access_token;
}

async function call(token, method, url, body, headers = {}) {
  const res = await fetch(url, { method, headers: { authorization: `Bearer ${token}`, ...headers }, body });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  if (!res.ok) throw new Error(`${method} ${url.replace(API, "")} → ${res.status}: ${(json.error && json.error.message) || text}`);
  return json;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const uploadOnly = process.argv.includes("--upload-only");
  const { CWS_ACCESS_TOKEN, CWS_SERVICE_ACCOUNT_KEY, CWS_PUBLISHER_ID, CWS_EXTENSION_ID } = process.env;
  const missing = ["CWS_PUBLISHER_ID", "CWS_EXTENSION_ID"].filter((k) => !process.env[k]);
  if (!CWS_ACCESS_TOKEN && !CWS_SERVICE_ACCOUNT_KEY) missing.unshift("CWS_ACCESS_TOKEN or CWS_SERVICE_ACCOUNT_KEY");
  if (missing.length) throw new Error(`missing: ${missing.join(", ")}`);

  const token = CWS_ACCESS_TOKEN || (await accessToken(JSON.parse(CWS_SERVICE_ACCOUNT_KEY)));
  const item = `publishers/${encodeURIComponent(CWS_PUBLISHER_ID)}/items/${encodeURIComponent(CWS_EXTENSION_ID)}`;

  if (process.argv.includes("--status")) {
    return console.log(JSON.stringify(await call(token, "GET", `${API}/v2/${item}:fetchStatus`), null, 2));
  }

  const zip = process.argv.slice(2).find((a) => !a.startsWith("--"));
  if (!zip || !fs.existsSync(zip)) throw new Error(`zip not found: ${zip || "(none given)"}`);

  console.log(`Uploading ${zip}…`);
  let up = await call(token, "POST", `${API}/upload/v2/${item}:upload`, fs.readFileSync(zip), { "content-type": "application/zip" });
  for (let i = 0; up.uploadState === "IN_PROGRESS" && i < 30; i++) {
    await sleep(5000);
    const st = await call(token, "GET", `${API}/v2/${item}:fetchStatus`);
    up = { ...up, uploadState: st.lastAsyncUploadState || st.uploadState || up.uploadState };
  }
  if (up.uploadState !== "SUCCEEDED") throw new Error(`upload ${up.uploadState || "failed"}: ${JSON.stringify(up)}`);
  console.log("✓ uploaded");

  if (uploadOnly) return console.log("Upload only: submit it from the dashboard.");
  const pub = await call(token, "POST", `${API}/v2/${item}:publish`, "{}", { "content-type": "application/json" });
  console.log(`✓ submitted for review: ${pub.state || JSON.stringify(pub)}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`✗ ${err.message}`);
    process.exit(1);
  });
}

module.exports = { serviceAccountJwt };
