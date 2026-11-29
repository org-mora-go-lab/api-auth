import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

function key(secret) {
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET must contain at least 32 characters");
  return createHash("sha256").update(secret).digest();
}

export function seal(value, secret, ttl, now = Date.now()) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(secret), iv);
  const payload = Buffer.from(JSON.stringify({ ...value, exp: now + ttl * 1000 }));
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}

export function unseal(token, secret, now = Date.now()) {
  try {
    if (typeof token !== "string" || token.length > 4096) return null;
    const raw = Buffer.from(token, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", key(secret), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const data = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString());
    return Number.isFinite(data.exp) && data.exp > now ? data : null;
  } catch {
    return null;
  }
}

export function cookies(header = "") {
  return Object.fromEntries(header.split(";").map((entry) => {
    const i = entry.indexOf("=");
    return i < 0 ? [entry.trim(), ""] : [entry.slice(0, i).trim(), entry.slice(i + 1).trim()];
  }));
}
