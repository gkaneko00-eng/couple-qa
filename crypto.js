// WebCrypto：PBKDF2(SHA-256, 反復回数はペアのレコード値, ペア毎ソルト) → AES-GCM-256。
// パスフレーズと鍵はサーバへ送らない。サーバに置くのは salt と key_check（暗号文）のみ。
const subtle = globalThis.crypto.subtle;
export const PBKDF2_ITERATIONS = 600000; // 新規ペアのデフォルト（OWASP 現行推奨）
export const LEGACY_PBKDF2_ITERATIONS = 210000; // kdf_iterations を持たない v1 のペア用
export const MIN_PBKDF2_ITERATIONS = 100000; // schema.sql の CHECK 下限と同じ

// 鍵導出に使う反復回数は常にペアのレコード値。将来デフォルトを上げても既存ペアは復号できる。
export function iterationsFor(pair) {
  const n = pair?.kdf_iterations ?? LEGACY_PBKDF2_ITERATIONS;
  if (!Number.isInteger(n) || n < MIN_PBKDF2_ITERATIONS) throw new Error(`反復回数が不正です: ${n}`);
  return n;
}
const KEY_CHECK_TEXT = "couple-qa-key-check-v1";

export const b64 = {
  enc(buf) {
    let s = "";
    for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
    return btoa(s);
  },
  dec(str) {
    const s = atob(str);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  },
};

export function generateSalt() {
  return b64.enc(globalThis.crypto.getRandomValues(new Uint8Array(16)));
}

export async function deriveKey(passphrase, saltB64, iterations = PBKDF2_ITERATIONS) {
  const base = await subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: b64.dec(saltB64), iterations },
    base,
    { name: "AES-GCM", length: 256 },
    true, // sessionStorage への保持のため exportKey できる必要がある
    ["encrypt", "decrypt"],
  );
}

export async function encryptText(key, text) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(text));
  return { ciphertext: b64.enc(ct), iv: b64.enc(iv) };
}

// 鍵が違う／改ざんされている場合は例外（OperationError）になる。
export async function decryptText(key, { ciphertext, iv }) {
  const pt = await subtle.decrypt({ name: "AES-GCM", iv: b64.dec(iv) }, key, b64.dec(ciphertext));
  return new TextDecoder().decode(pt);
}

export const encryptJson = (key, obj) => encryptText(key, JSON.stringify(obj));
export async function decryptJson(key, row) {
  return JSON.parse(await decryptText(key, row));
}

// key_check は "iv.ciphertext" の1文字列としてペアレコードに置く。
export async function makeKeyCheck(key) {
  const { ciphertext, iv } = await encryptText(key, KEY_CHECK_TEXT);
  return `${iv}.${ciphertext}`;
}

export async function verifyKeyCheck(key, keyCheck) {
  try {
    const [iv, ciphertext] = String(keyCheck).split(".");
    return (await decryptText(key, { ciphertext, iv })) === KEY_CHECK_TEXT;
  } catch {
    return false;
  }
}

export async function exportKey(key) {
  return b64.enc(await subtle.exportKey("raw", key));
}
export function importKey(rawB64) {
  return subtle.importKey("raw", b64.dec(rawB64), { name: "AES-GCM" }, true, ["encrypt", "decrypt"]);
}
