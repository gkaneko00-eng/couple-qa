// Supabase アダプタ：supabase-js を使わず Auth / PostgREST の REST を直接叩く（ビルド工程なし・外部CDN不要）。
// モックと同一インターフェース。ブラインド規則は supabase/schema.sql の RLS が強制する。
import { PBKDF2_ITERATIONS } from "./crypto.js";

const SESSION_KEY = "cqa_sb_session";

export function createSupabaseBackend(url, anonKey, storage = globalThis.localStorage) {
  url = url.replace(/\/+$/, "");
  let session = null;
  try {
    session = JSON.parse(storage.getItem(SESSION_KEY) || "null");
  } catch {
    storage.removeItem(SESSION_KEY); // 壊れたセッションは捨ててログイン画面へ
  }
  const saveSession = (s) => {
    session = s;
    s ? storage.setItem(SESSION_KEY, JSON.stringify(s)) : storage.removeItem(SESSION_KEY);
  };

  async function raw(path, { method = "GET", body, token, prefer } = {}) {
    const headers = { apikey: anonKey, "Content-Type": "application/json" };
    if (prefer) headers.Prefer = prefer;
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(url + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      if (res.ok) throw new Error("サーバの応答を解釈できませんでした");
    }
    if (!res.ok) {
      const msg = data?.message || data?.msg || data?.error_description || data?.error || `HTTP ${res.status}`;
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  const adoptAuth = (data) => {
    if (!data?.access_token) return null; // メール確認待ちの場合などはセッションが付かない
    saveSession({
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: Date.now() + (data.expires_in ?? 3600) * 1000,
      user: { id: data.user.id, email: data.user.email },
    });
    return session.user;
  };

  async function token() {
    if (!session) throw new Error("ログインしていません");
    if (Date.now() > session.expires_at - 60000) {
      try {
        adoptAuth(await raw("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: session.refresh_token } }));
      } catch (e) {
        if (e.status === 400 || e.status === 401) {
          saveSession(null); // refresh token が無効と確定したときだけ破棄
          throw new Error("セッションが切れました。ログインし直してください");
        }
        throw new Error(`認証の更新に失敗しました（通信状態を確認してください）：${e.message}`);
      }
    }
    return session.access_token;
  }
  const api = async (path, opts = {}) => raw(path, { ...opts, token: await token() });

  // PostgREST で挿入結果を受け取る（Prefer: return=representation）
  async function insertReturning(table, row) {
    const res = await fetch(`${url}/rest/v1/${table}`, {
      method: "POST",
      headers: { apikey: anonKey, Authorization: `Bearer ${await token()}`, "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify(row),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
    if (!data?.[0]) throw new Error("保存結果を取得できませんでした");
    return data[0];
  }

  return {
    mode: "supabase",

    async signUp(email, password) {
      const data = await raw("/auth/v1/signup", { method: "POST", body: { email, password } });
      const user = adoptAuth(data);
      if (!user) throw new Error("確認メールを送信しました。メール内のリンクで認証してからログインしてください");
      return user;
    },
    async signIn(email, password) {
      return adoptAuth(await raw("/auth/v1/token?grant_type=password", { method: "POST", body: { email, password } }));
    },
    async signOut() {
      try {
        if (session) await raw("/auth/v1/logout", { method: "POST", token: session.access_token });
      } catch {
        // サーバ側ログアウトに失敗してもローカルのセッションは必ず消す
      }
      saveSession(null);
    },
    async getUser() {
      return session ? session.user : null;
    },

    async getMyPair() {
      if (!session) throw new Error("ログインしていません");
      const user = session.user;
      const rows = await api(`/rest/v1/pair_members?select=pair_id,pairs(*)&user_id=eq.${user.id}`);
      if (!rows.length) return null;
      const pair = rows[0].pairs;
      const members = await api(`/rest/v1/pair_members?select=user_id&pair_id=eq.${pair.id}`);
      return { ...pair, member_count: members.length };
    },
    async createPair({ start_date, salt, key_check, kdf_iterations = PBKDF2_ITERATIONS }) {
      const pair = await api("/rest/v1/rpc/create_pair", { method: "POST", body: { p_start_date: start_date, p_salt: salt, p_key_check: key_check, p_kdf_iterations: kdf_iterations } });
      return { ...pair, member_count: 1 };
    },
    async joinPair(code) {
      const pair = await api("/rest/v1/rpc/join_pair", { method: "POST", body: { p_code: String(code).trim().toUpperCase() } });
      return { ...pair, member_count: 2 };
    },

    async putAnswer({ pair_id, q_date, q_slot = "morning", ciphertext, iv, q_ciphertext, q_iv }) {
      return insertReturning("answers", { pair_id, q_date, q_slot, author_id: session.user.id, ciphertext, iv, q_ciphertext, q_iv });
    },
    async listAnswers(pair_id) {
      return api(`/rest/v1/answers?select=*&pair_id=eq.${pair_id}&order=q_date.desc`);
    },

    async listTrials(pair_id) {
      return api(`/rest/v1/trials?select=*&pair_id=eq.${pair_id}&order=created_at.desc`);
    },
    // 開廷（trials 作成＋原告の文）と判決保存（verdicts 挿入＋status 更新）は RPC で不可分に行う。
    async openTrial({ pair_id, title_ciphertext, title_iv, ciphertext, iv }) {
      return api("/rest/v1/rpc/open_trial", { method: "POST", body: { p_pair: pair_id, p_title_ciphertext: title_ciphertext, p_title_iv: title_iv, p_ciphertext: ciphertext, p_iv: iv } });
    },
    async openAppeal({ original_id, title_ciphertext, title_iv, ciphertext, iv }) {
      return api("/rest/v1/rpc/open_appeal", { method: "POST", body: { p_original: original_id, p_title_ciphertext: title_ciphertext, p_title_iv: title_iv, p_ciphertext: ciphertext, p_iv: iv } });
    },
    async setTrialStatus(trial_id, status) {
      const rows = await api(`/rest/v1/trials?id=eq.${trial_id}`, { method: "PATCH", body: { status }, prefer: "return=representation" });
      if (!rows?.length) throw new Error("裁判の状態を更新できませんでした（権限がないか、存在しません）");
    },
    async putStatement({ trial_id, role, ciphertext, iv }) {
      return insertReturning("trial_statements", { trial_id, role, author_id: session.user.id, ciphertext, iv });
    },
    // 自分の既存の文だけを差し替える（RLS：判決前の自分の文のみ。0行更新は例外）。
    async updateStatement({ trial_id, ciphertext, iv }) {
      const rows = await api(`/rest/v1/trial_statements?trial_id=eq.${trial_id}&author_id=eq.${session.user.id}`, { method: "PATCH", body: { ciphertext, iv }, prefer: "return=representation" });
      if (!rows?.length) throw new Error("提出文を更新できませんでした（判決済みか、自分の文がありません）");
      return rows[0];
    },
    async updateTrialTitle({ trial_id, title_ciphertext, title_iv }) {
      const rows = await api(`/rest/v1/trials?id=eq.${trial_id}`, { method: "PATCH", body: { title_ciphertext, title_iv }, prefer: "return=representation" });
      if (!rows?.length) throw new Error("件名を更新できませんでした（権限がないか、存在しません）");
      return rows[0];
    },
    async listStatements() {
      return api("/rest/v1/trial_statements?select=*");
    },
    async saveVerdict({ trial_id, ciphertext, iv }) {
      return api("/rest/v1/rpc/save_verdict", { method: "POST", body: { p_trial: trial_id, p_ciphertext: ciphertext, p_iv: iv } });
    },
    async listVerdicts() {
      return api("/rest/v1/verdicts?select=*");
    },
    // 判決の既読（RLS で自分の行のみ）。重複は無視（冪等）。
    async listVerdictViews() {
      return api(`/rest/v1/verdict_views?select=*&user_id=eq.${session.user.id}`);
    },
    async markVerdictSeen(trial_id) {
      await api("/rest/v1/verdict_views?on_conflict=trial_id,user_id", { method: "POST", body: { trial_id, user_id: session.user.id }, prefer: "resolution=ignore-duplicates,return=minimal" });
    },

    async addCustomQuestion({ pair_id, ciphertext, iv }) {
      if (!session) throw new Error("ログインしていません");
      return insertReturning("custom_questions", { pair_id, ciphertext, iv, author_id: session.user.id }); // 追加者は自分のセッションから（詐称不可）
    },
    async listCustomQuestions(pair_id) {
      return api(`/rest/v1/custom_questions?select=*&pair_id=eq.${pair_id}&order=created_at.asc,id.asc`);
    },
  };
}
