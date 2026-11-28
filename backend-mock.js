// モックアダプタ：localStorage 上で動くバックエンド。Supabase 側の RLS と同じ規則をここでも実装する。
// 同一端末で2ユーザーを切り替えて全フローを試すためのもの（本番データには使わない）。
const DB_KEY = "cqa_mock_db";
const SESSION_KEY = "cqa_mock_session";

const TRIAL_STATUSES = ["open", "revealed", "judged"]; // schema.sql の CHECK と同じ
const uid = () => globalThis.crypto.randomUUID();
const now = () => new Date().toISOString();

import { PBKDF2_ITERATIONS, MIN_PBKDF2_ITERATIONS } from "./crypto.js";
import { todayString, isSlotOpen, slotById } from "./questions.js";

// 時計の差し込み口（テストで固定するため）：
//   now：現在時刻（Date、または日付文字列）を返す関数。新規テストで時刻つきのスロットゲートを検証するのに使う。
//   today：ローカル日付文字列を返す関数（従来の口）。日付文字列だけの時計は「その日の終わり」＝全スロット解放済みとして扱う。
// どちらも無ければ実時計（new Date()）。now が優先。
export function createMockBackend(storage = globalThis.localStorage, { today, now: clock } = {}) {
  const clockNow = clock ?? (today ? () => today() : () => new Date());
  const emptyDb = () => ({ users: [], pairs: [], pair_members: [], answers: [], trials: [], trial_statements: [], verdicts: [], verdict_views: [], custom_questions: [] });
  const load = () => {
    const raw = storage.getItem(DB_KEY);
    return raw ? JSON.parse(raw) : emptyDb();
  };
  const save = (db) => storage.setItem(DB_KEY, JSON.stringify(db));
  const me = () => {
    const id = storage.getItem(SESSION_KEY);
    if (!id) throw new Error("ログインしていません");
    return id;
  };
  const myPairId = (db, user) => db.pair_members.find((m) => m.user_id === user)?.pair_id ?? null;
  const isMember = (db, pairId, user) => db.pair_members.some((m) => m.pair_id === pairId && m.user_id === user);
  const pairOfTrial = (db, trialId) => db.trials.find((t) => t.id === trialId)?.pair_id;

  return {
    mode: "mock",

    async signUp(email, password) {
      const db = load();
      email = String(email).trim().toLowerCase();
      if (!email || !password) throw new Error("ユーザー名とパスワードを入力してください");
      if (db.users.some((u) => u.email === email)) throw new Error("そのユーザー名は登録済みです");
      const user = { id: uid(), email, password };
      db.users.push(user);
      save(db);
      storage.setItem(SESSION_KEY, user.id);
      return { id: user.id, email };
    },
    async signIn(email, password) {
      const u = load().users.find((x) => x.email === String(email).trim().toLowerCase());
      if (!u || u.password !== password) throw new Error("ユーザー名またはパスワードが違います");
      storage.setItem(SESSION_KEY, u.id);
      return { id: u.id, email: u.email };
    },
    async signOut() {
      storage.removeItem(SESSION_KEY);
    },
    async getUser() {
      const id = storage.getItem(SESSION_KEY);
      const u = id && load().users.find((x) => x.id === id);
      return u ? { id: u.id, email: u.email } : null;
    },

    async getMyPair() {
      const db = load();
      const pid = myPairId(db, me());
      return pid ? { ...db.pairs.find((p) => p.id === pid), member_count: db.pair_members.filter((m) => m.pair_id === pid).length } : null;
    },
    async createPair({ start_date, salt, key_check, kdf_iterations = PBKDF2_ITERATIONS }) {
      if (!Number.isInteger(kdf_iterations) || kdf_iterations < MIN_PBKDF2_ITERATIONS) throw new Error("反復回数が不正です");
      const db = load();
      const user = me();
      if (myPairId(db, user)) throw new Error("すでにペアに参加しています");
      const pair = { id: uid(), invite_code: uid().replace(/-/g, "").slice(0, 8).toUpperCase(), start_date, salt, key_check, kdf_iterations, created_at: now() };
      db.pairs.push(pair);
      db.pair_members.push({ pair_id: pair.id, user_id: user });
      save(db);
      return { ...pair, member_count: 1 };
    },
    async joinPair(code) {
      const db = load();
      const user = me();
      if (myPairId(db, user)) throw new Error("すでにペアに参加しています");
      const pair = db.pairs.find((p) => p.invite_code === String(code).trim().toUpperCase());
      if (!pair) throw new Error("招待コードが見つかりません");
      if (db.pair_members.filter((m) => m.pair_id === pair.id).length >= 2) throw new Error("このペアはすでに2人です");
      db.pair_members.push({ pair_id: pair.id, user_id: user });
      save(db);
      return { ...pair, member_count: 2 };
    },

    // answers：自分の行は常時。相手の行は「同じ (q_date, q_slot) に自分の行がある」ときだけ。
    async putAnswer({ pair_id, q_date, q_slot = "morning", ciphertext, iv, q_ciphertext, q_iv }) {
      const db = load();
      const user = me();
      if (!isMember(db, pair_id, user)) throw new Error("このペアのメンバーではありません");
      if (!q_ciphertext || !q_iv) throw new Error("質問文のスナップショットがありません");
      if (!slotById(q_slot)) throw new Error(`不正なスロットです: ${q_slot}`);
      const c = clockNow();
      if (q_date > (typeof c === "string" ? c : todayString(c))) throw new Error("未来の日付には回答できません");
      if (!isSlotOpen(q_date, q_slot, c)) throw new Error("このスロットはまだ解放されていません");
      if (db.answers.some((a) => a.pair_id === pair_id && a.q_date === q_date && (a.q_slot ?? "morning") === q_slot && a.author_id === user)) throw new Error("このスロットはすでに回答済みです");
      const row = { id: uid(), pair_id, q_date, q_slot, author_id: user, ciphertext, iv, q_ciphertext, q_iv, created_at: now() };
      db.answers.push(row);
      save(db);
      return row;
    },
    async listAnswers(pair_id) {
      const db = load();
      const user = me();
      if (!isMember(db, pair_id, user)) return [];
      const key = (a) => `${a.q_date}|${a.q_slot ?? "morning"}`;
      const mine = new Set(db.answers.filter((a) => a.pair_id === pair_id && a.author_id === user).map(key));
      return db.answers.filter((a) => a.pair_id === pair_id && (a.author_id === user || mine.has(key(a)))).map((a) => ({ ...a, q_slot: a.q_slot ?? "morning" }));
    },

    async listTrials(pair_id) {
      const db = load();
      return isMember(db, pair_id, me()) ? db.trials.filter((t) => t.pair_id === pair_id) : [];
    },
    // 開廷：trials 作成＋原告の文の保存を不可分に行う（検証をすべて終えてから1回の save で書く）。
    async openTrial({ pair_id, title_ciphertext, title_iv, ciphertext, iv }) {
      const db = load();
      const user = me();
      if (!isMember(db, pair_id, user)) throw new Error("このペアのメンバーではありません");
      const t = { id: uid(), pair_id, title_ciphertext: title_ciphertext ?? null, title_iv: title_iv ?? null, appeal_of: null, status: "open", created_at: now() };
      db.trials.push(t);
      db.trial_statements.push({ id: uid(), trial_id: t.id, author_id: user, role: "plaintiff", ciphertext, iv, created_at: now() });
      save(db);
      return t;
    },
    // 控訴：judged の原審のペアメンバーのみ。原審へのリンク付きの新しい裁判を立て、控訴人を原告にする（不可分）。
    async openAppeal({ original_id, title_ciphertext, title_iv, ciphertext, iv }) {
      const db = load();
      const user = me();
      const orig = db.trials.find((t) => t.id === original_id);
      if (!orig || !isMember(db, orig.pair_id, user)) throw new Error("控訴できる裁判ではありません");
      if (orig.status !== "judged") throw new Error("判決済みの裁判だけ控訴できます");
      if (db.trials.some((t) => t.appeal_of === orig.id)) throw new Error("この裁判にはすでに二審があります"); // DB の unique index と同じ意味論
      const t = { id: uid(), pair_id: orig.pair_id, title_ciphertext: title_ciphertext ?? null, title_iv: title_iv ?? null, appeal_of: orig.id, status: "open", created_at: now() };
      db.trials.push(t);
      db.trial_statements.push({ id: uid(), trial_id: t.id, author_id: user, role: "plaintiff", ciphertext, iv, created_at: now() });
      save(db);
      return t;
    },
    async setTrialStatus(trial_id, status) {
      const db = load();
      const t = db.trials.find((x) => x.id === trial_id);
      if (!t || !isMember(db, t.pair_id, me())) throw new Error("裁判が見つかりません");
      if (!TRIAL_STATUSES.includes(status)) throw new Error(`不正な状態です: ${status}`);
      t.status = status;
      save(db);
    },
    // trial_statements：ペアメンバーなら相手の文も読める（起訴状は即、答弁は提出直後に開示）。
    async putStatement({ trial_id, role, ciphertext, iv }) {
      const db = load();
      const user = me();
      const pid = pairOfTrial(db, trial_id);
      if (!pid || !isMember(db, pid, user)) throw new Error("裁判が見つかりません");
      if (db.trial_statements.some((s) => s.trial_id === trial_id && (s.author_id === user || s.role === role))) throw new Error("この裁判にはすでに提出済みです");
      const row = { id: uid(), trial_id, author_id: user, role, ciphertext, iv, created_at: now() };
      db.trial_statements.push(row);
      save(db);
      return row;
    },
    // 自分の既存の文だけを差し替える。判決（status=judged）後は不可。相手の提出有無は問わない。
    async updateStatement({ trial_id, ciphertext, iv }) {
      const db = load();
      const user = me();
      const pid = pairOfTrial(db, trial_id);
      if (!pid || !isMember(db, pid, user)) throw new Error("裁判が見つかりません");
      const row = db.trial_statements.find((s) => s.trial_id === trial_id && s.author_id === user);
      if (!row) throw new Error("編集できる提出文がありません");
      if (db.trials.find((t) => t.id === trial_id).status === "judged") throw new Error("判決済みのため編集できません");
      row.ciphertext = ciphertext;
      row.iv = iv;
      save(db);
      return row;
    },
    // 件名の編集（原告のみ・判決前まで）。
    async updateTrialTitle({ trial_id, title_ciphertext, title_iv }) {
      const db = load();
      const user = me();
      const t = db.trials.find((x) => x.id === trial_id);
      if (!t || !isMember(db, t.pair_id, user)) throw new Error("裁判が見つかりません");
      const stmts = db.trial_statements.filter((s) => s.trial_id === trial_id);
      if (!stmts.some((s) => s.author_id === user && s.role === "plaintiff")) throw new Error("件名を編集できるのは原告だけです");
      if (t.status === "judged") throw new Error("判決済みのため編集できません");
      t.title_ciphertext = title_ciphertext;
      t.title_iv = title_iv;
      save(db);
      return t;
    },
    async listStatements() {
      const db = load();
      const user = me();
      return db.trial_statements.filter((s) => {
        const pid = pairOfTrial(db, s.trial_id);
        return pid && isMember(db, pid, user);
      });
    },
    // 判決保存：verdicts 挿入＋status を judged へ更新を不可分に行う。
    // 判決は双方の文が開示されている裁判にだけ置ける（自分の文が存在することを条件にする）。
    async saveVerdict({ trial_id, ciphertext, iv }) {
      const db = load();
      const user = me();
      const pid = pairOfTrial(db, trial_id);
      if (!pid || !isMember(db, pid, user)) throw new Error("裁判が見つかりません");
      if (db.verdicts.some((v) => v.trial_id === trial_id)) throw new Error("判決はすでに保存済みです");
      const stmts = db.trial_statements.filter((s) => s.trial_id === trial_id);
      if (stmts.length < 2 || !stmts.some((s) => s.author_id === user)) throw new Error("双方の提出が揃うまで判決は保存できません");
      const row = { id: uid(), trial_id, ciphertext, iv, created_at: now() };
      db.verdicts.push(row);
      db.verdict_views ??= [];
      if (!db.verdict_views.some((v) => v.trial_id === trial_id && v.user_id === user)) db.verdict_views.push({ trial_id, user_id: user, seen_at: now() }); // 保存者は保存時点で既読（save_verdict RPC と同じ）
      db.trials.find((t) => t.id === trial_id).status = "judged";
      save(db);
      return row;
    },
    async listVerdicts() {
      const db = load();
      const user = me();
      return db.verdicts.filter((v) => {
        const pid = pairOfTrial(db, v.trial_id);
        return pid && isMember(db, pid, user);
      });
    },
    // 判決の既読：自分の行だけ読める／書ける。2回目以降は何もしない（冪等）。
    async listVerdictViews() {
      const db = load();
      const user = me();
      return (db.verdict_views ?? []).filter((v) => v.user_id === user);
    },
    async markVerdictSeen(trial_id) {
      const db = load();
      const user = me();
      const pid = pairOfTrial(db, trial_id);
      if (!pid || !isMember(db, pid, user)) throw new Error("裁判が見つかりません");
      db.verdict_views ??= [];
      if (db.verdict_views.some((v) => v.trial_id === trial_id && v.user_id === user)) return;
      db.verdict_views.push({ trial_id, user_id: user, seen_at: now() });
      save(db);
    },

    // 自作の質問（暗号文のみ）。出題順は追加順。
    async addCustomQuestion({ pair_id, ciphertext, iv }) {
      const db = load();
      if (!isMember(db, pair_id, me())) throw new Error("このペアのメンバーではありません");
      const row = { id: uid(), pair_id, ciphertext, iv, author_id: me(), created_at: now() };
      db.custom_questions.push(row);
      save(db);
      return row;
    },
    async listCustomQuestions(pair_id) {
      const db = load();
      if (!isMember(db, pair_id, me())) return [];
      return db.custom_questions.filter((q) => q.pair_id === pair_id); // 配列は追加順
    },
  };
}
