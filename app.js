import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import { createMockBackend } from "./backend-mock.js";
import { createSupabaseBackend } from "./backend-supabase.js";
import { PBKDF2_ITERATIONS, iterationsFor, deriveKey, generateSalt, makeKeyCheck, verifyKeyCheck, encryptJson, decryptJson, exportKey, importKey } from "./crypto.js";
import { questionFor, snapshotRow, todayString } from "./questions.js";

const MOCK = !SUPABASE_URL && !SUPABASE_ANON_KEY;
const CONFIG_ERROR = !MOCK && (!SUPABASE_URL || !SUPABASE_ANON_KEY) ? "config.js の SUPABASE_URL と SUPABASE_ANON_KEY は両方を設定してください" : null;
const backend = MOCK || CONFIG_ERROR ? createMockBackend() : createSupabaseBackend(SUPABASE_URL, SUPABASE_ANON_KEY);

const S = { user: null, pair: null, key: null, creating: false };
const $app = document.getElementById("app");
const $top = document.getElementById("top");
const $tabs = document.getElementById("tabs");

// ---------- 小道具 ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
const keyStore = (pairId) => `cqa_key_${pairId}`;
const fmtDate = (iso) => new Date(iso).toLocaleDateString("ja-JP");
const STATUS = { open: "提出待ち", revealed: "開示済み", judged: "判決済み" };

// フォーム送信の共通処理：二重送信防止＋エラーを画面に出す（握りつぶさない）
function form(fields, submitLabel, onSubmit) {
  const err = h("div", { class: "err" });
  const btn = h("button", { type: "submit" }, submitLabel);
  const f = h("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = "";
      btn.disabled = true;
      try {
        await onSubmit(Object.fromEntries(new FormData(f)));
      } catch (ex) {
        err.textContent = ex.message || String(ex);
        btn.disabled = false;
      }
    },
  }, fields, btn, err);
  return f;
}
const field = (label, name, opts = {}) => {
  const input = opts.area ? h("textarea", { name, required: "", ...opts.attrs }) : h("input", { name, required: "", type: opts.type || "text", autocomplete: opts.auto || "off", ...opts.attrs });
  return h("div", {}, h("label", {}, label), input);
};

async function decryptRow(row) {
  try {
    return await decryptJson(S.key, row);
  } catch {
    return { error: "復号できません（パスフレーズが違う可能性があります）" };
  }
}
const textOrError = (d) => d.error ?? d.text;

// その日の質問文：回答（スナップショット）があればそれを復号して使い、無い日だけ計算で出す。
async function questionText(rows, calc) {
  const snap = snapshotRow(rows);
  if (!snap) return calc.text;
  return textOrError(await decryptRow({ ciphertext: snap.q_ciphertext, iv: snap.q_iv }));
}

// 自作質問を復号して出題列に足す文字列の配列にする（追加順。復号できないものも位置は保つ）
async function customTexts() {
  const rows = await backend.listCustomQuestions(S.pair.id);
  return Promise.all(rows.map(async (r) => {
    const d = await decryptRow(r);
    return d.error ? "（復号できない質問）" : d.text;
  }));
}

// ---------- 画面：ログイン ----------
function viewLogin() {
  const f = form(
    [
      field(MOCK ? "ユーザー名（モック：同じ端末で2人分を切り替えられます）" : "メールアドレス", "email", { type: MOCK ? "text" : "email", auto: "username" }),
      field("パスワード", "password", { type: "password", auto: "current-password" }),
    ],
    "ログイン",
    async (v) => {
      S.user = await backend.signIn(v.email, v.password);
      await boot();
    },
  );
  const reg = h("button", {
    type: "button", class: "sub",
    onclick: async () => {
      const v = Object.fromEntries(new FormData(f));
      try {
        S.user = await backend.signUp(v.email, v.password);
        await boot();
      } catch (ex) {
        f.querySelector(".err").textContent = ex.message;
      }
    },
  }, "新規登録");
  f.querySelector("button[type=submit]").after(reg);
  return h("div", { class: "card" }, h("h2", {}, "ログイン／新規登録"), MOCK ? h("p", { class: "mute" }, "モックモード：config.js が未設定のため、データはこの端末の localStorage にだけ保存されます。") : null, f);
}

// ---------- 画面：ペアリング ----------
function viewPairing() {
  if (S.creating) return viewPassphrase("create");
  const join = form([field("招待コード", "code", { attrs: { autocapitalize: "characters" } })], "コードで参加", async (v) => {
    S.pair = await backend.joinPair(v.code);
    await boot();
  });
  return h("div", {},
    h("div", { class: "card" }, h("h2", {}, "ペアを作る"), h("p", { class: "mute" }, "招待コードを発行し、2人共通のパスフレーズを決めます。"),
      h("button", { onclick: () => { S.creating = true; render(); } }, "招待コードを発行する")),
    h("div", { class: "card" }, h("h2", {}, "コードで参加する"), join),
  );
}

// ---------- 画面：パスフレーズ ----------
// mode: create（ペア作成時・確認入力あり）／unlock（参加時・鍵未保持時）
function viewPassphrase(mode) {
  const fields = [field("パスフレーズ（2人で同じもの）", "pass", { type: "password", auto: "off" })];
  if (mode === "create") fields.push(field("パスフレーズ（確認）", "pass2", { type: "password", auto: "off" }));
  const f = form(fields, mode === "create" ? "ペアを作成" : "解錠", async (v) => {
    if (mode === "create") {
      if (v.pass !== v.pass2) throw new Error("確認入力が一致しません");
      const salt = generateSalt();
      const key = await deriveKey(v.pass, salt, PBKDF2_ITERATIONS);
      S.pair = await backend.createPair({ start_date: todayString(), salt, key_check: await makeKeyCheck(key), kdf_iterations: PBKDF2_ITERATIONS });
      S.creating = false;
      await adoptKey(key);
    } else {
      const key = await deriveKey(v.pass, S.pair.salt, iterationsFor(S.pair));
      if (!(await verifyKeyCheck(key, S.pair.key_check))) throw new Error("パスフレーズが違います");
      await adoptKey(key);
    }
    location.hash = "#/today";
    await boot();
  });
  return h("div", { class: "card" }, h("h2", {}, mode === "create" ? "パスフレーズを決める" : "パスフレーズを入力"),
    h("p", { class: "mute" }, "パスフレーズはサーバへ送られません。忘れるとデータは復号できません（サーバにも鍵はありません）。"),
    f,
    mode === "create" ? h("button", { class: "sub", onclick: () => { S.creating = false; render(); } }, "戻る") : null);
}
async function adoptKey(key) {
  S.key = key;
  sessionStorage.setItem(keyStore(S.pair.id), await exportKey(key));
}

// ---------- 画面：今日の質問 ----------
async function viewToday() {
  const today = todayString();
  const [custom, answers] = await Promise.all([customTexts(), backend.listAnswers(S.pair.id)]);
  const q = questionFor(S.pair.start_date, today, custom);
  const mine = answers.find((a) => a.q_date === today && a.author_id === S.user.id);
  const other = answers.find((a) => a.q_date === today && a.author_id !== S.user.id);
  const qText = await questionText(answers.filter((a) => a.q_date === today), q);
  const wrap = h("div", {});
  wrap.append(h("div", { class: "card" },
    h("p", { class: "mute" }, `${today}　第${q.number}問`, q.cycle > 1 ? `（質問が一巡しました：${q.cycle}周目）` : ""),
    h("h2", {}, qText),
    h("a", { href: "#/settings" }, "質問を追加する")));
  if (!mine) {
    wrap.append(h("div", { class: "card" }, h("h2", {}, "あなたの回答"),
      h("p", { class: "mute" }, "提出するまで相手の回答は見えません。答えない日はそのまま欠けとして残ります。"),
      form([field("回答", "text", { area: true })], "提出する", async (v) => {
        await backend.putAnswer({ pair_id: S.pair.id, q_date: today, ...(await encryptJson(S.key, { text: v.text })), ...(await encryptQuestion(qText)) });
        render();
      })));
  } else if (!other) {
    wrap.append(h("div", { class: "card" }, h("span", { class: "badge ok" }, "提出済み"), h("span", { class: "badge warn" }, "相手待ち"),
      h("p", { class: "body" }, textOrError(await decryptRow(mine)))));
  } else {
    wrap.append(await answerPair(mine, other));
  }
  return wrap;
}
const encryptQuestion = async (text) => {
  const { ciphertext, iv } = await encryptJson(S.key, { text });
  return { q_ciphertext: ciphertext, q_iv: iv };
};
async function answerPair(mine, other) {
  const [a, b] = await Promise.all([decryptRow(mine), decryptRow(other)]);
  return h("div", { class: "card" }, h("span", { class: "badge ok" }, "開示"),
    h("div", { class: "pair" }, h("div", {}, h("span", { class: "who" }, "あなた"), textOrError(a)), h("div", {}, h("span", { class: "who" }, "相手"), textOrError(b))));
}

// ---------- 画面：履歴 ----------
async function viewHistory() {
  const [custom, answers] = await Promise.all([customTexts(), backend.listAnswers(S.pair.id)]);
  const wrap = h("div", {});
  const dates = [];
  for (let d = new Date(`${todayString()}T00:00:00`); todayString(d) >= S.pair.start_date; d.setDate(d.getDate() - 1)) dates.push(todayString(d));
  for (const date of dates) {
    const q = questionFor(S.pair.start_date, date, custom);
    const mine = answers.find((a) => a.q_date === date && a.author_id === S.user.id);
    const other = answers.find((a) => a.q_date === date && a.author_id !== S.user.id);
    const qText = await questionText(answers.filter((a) => a.q_date === date), q);
    const card = h("div", { class: "card" }, h("p", { class: "mute" }, `${date}　第${q.number}問`), h("h2", {}, qText));
    if (mine && other) card.append((await answerPair(mine, other)).firstChild.nextSibling);
    else if (mine) card.append(h("span", { class: "badge warn" }, "相手未回答"), h("p", { class: "body" }, textOrError(await decryptRow(mine))));
    else card.append(h("span", { class: "badge" }, "未回答"), h("p", { class: "mute" }, "（回答していない日の相手の回答は見えません）"));
    wrap.append(card);
  }
  return wrap;
}

// ---------- 画面：裁判 ----------
async function viewTrials() {
  const trials = await backend.listTrials(S.pair.id);
  const wrap = h("div", {});
  wrap.append(h("div", { class: "card" }, h("h2", {}, "新規開廷（原告として起訴）"),
    form([
      field("件名", "title"),
      field("テーマ", "theme"),
      field("言い分", "claim", { area: true }),
      field("望む結果", "wish", { area: true }),
    ], "開廷する", async (v) => {
      const title = String(v.title ?? "").trim();
      if (!title) throw new Error("件名を入力してください");
      const enc = await encryptJson(S.key, { title });
      const t = await backend.openTrial({ pair_id: S.pair.id, title_ciphertext: enc.ciphertext, title_iv: enc.iv, ...(await encryptJson(S.key, { theme: v.theme, claim: v.claim, wish: v.wish })) });
      location.hash = `#/trials/${t.id}`;
    })));
  if (!trials.length) wrap.append(h("p", { class: "mute" }, "まだ裁判はありません。"));
  for (const t of trials) {
    wrap.append(h("a", { class: "card item", href: `#/trials/${t.id}` },
      h("span", { class: `badge ${t.status === "judged" ? "ok" : ""}` }, STATUS[t.status]), h("span", { class: "mute" }, fmtDate(t.created_at)),
      h("div", {}, await trialTitle(t))));
  }
  return wrap;
}

// 件名（trials 側の暗号文。被告も答弁前に読める）。NULL は旧データ。
async function trialTitle(t) {
  if (!t.title_ciphertext) return "（件名なし）";
  const d = await decryptRow({ ciphertext: t.title_ciphertext, iv: t.title_iv });
  return d.error ?? d.title;
}

async function viewTrialDetail(id) {
  const [trials, allStmts, verdicts] = await Promise.all([backend.listTrials(S.pair.id), backend.listStatements(), backend.listVerdicts()]);
  const trial = trials.find((t) => t.id === id);
  if (!trial) return h("p", { class: "err" }, "裁判が見つかりません");
  const stmts = allStmts.filter((s) => s.trial_id === id);
  const mine = stmts.find((s) => s.author_id === S.user.id);
  const other = stmts.find((s) => s.author_id !== S.user.id);
  const wrap = h("div", {}, h("a", { href: "#/trials" }, "← 裁判一覧"));
  wrap.append(h("div", { class: "card" }, h("span", { class: "badge" }, STATUS[trial.status]), h("span", { class: "mute" }, fmtDate(trial.created_at)),
    h("p", { class: "body" }, `件名：${await trialTitle(trial)}`)));

  if (!mine) {
    wrap.append(h("div", { class: "card" }, h("h2", {}, "答弁（被告）"),
      h("p", { class: "mute" }, "提出すると原告の起訴状が開示されます。"),
      form([
        h("div", {}, h("label", {}, "認否"), h("select", { name: "stance" }, h("option", {}, "認めます"), h("option", {}, "異議あり"))),
        field("言い分", "claim", { area: true }),
      ], "答弁を提出", async (v) => {
        await backend.putStatement({ trial_id: id, role: "defendant", ...(await encryptJson(S.key, { stance: v.stance, claim: v.claim })) });
        render();
      })));
    return wrap;
  }
  const m = await decryptRow(mine);
  if (!other) {
    wrap.append(h("div", { class: "card" }, h("span", { class: "badge ok" }, "提出済み"), h("span", { class: "badge warn" }, "相手待ち"),
      stmtBody(mine.role, m)));
    return wrap;
  }
  // 両者の文が揃った＝同時開示。status を revealed に進める（失敗は表示して続行しない）。
  if (trial.status === "open") await backend.setTrialStatus(id, "revealed");
  const o = await decryptRow(other);
  const plaintiff = mine.role === "plaintiff" ? m : o;
  const defendant = mine.role === "plaintiff" ? o : m;
  wrap.append(h("div", { class: "card" }, h("h2", {}, "起訴状（原告）"), stmtBody("plaintiff", plaintiff)),
    h("div", { class: "card" }, h("h2", {}, "答弁（被告）"), stmtBody("defendant", defendant)));
  const verdict = verdicts.find((v) => v.trial_id === id);
  if (verdict) {
    if (trial.status !== "judged") await backend.setTrialStatus(id, "judged");
    wrap.append(h("div", { class: "card" }, h("h2", {}, "判決"), h("p", { class: "body" }, textOrError(await decryptRow(verdict)))));
  } else {
    wrap.append(h("div", { class: "card" }, h("h2", {}, "判決文の貼り付け"),
      h("p", { class: "mute" }, "起訴状と答弁をMuseへ渡し、返ってきた判決文をここへ貼り付けて保存します。"),
      form([field("判決文", "text", { area: true })], "判決を保存", async (v) => {
        await backend.saveVerdict({ trial_id: id, ...(await encryptJson(S.key, { text: v.text })) });
        render();
      })));
  }
  return wrap;
}
function stmtBody(role, d) {
  if (d.error) return h("p", { class: "err" }, d.error);
  const lines = role === "plaintiff"
    ? [["テーマ", d.theme], ["言い分", d.claim], ["望む結果", d.wish]]
    : [["認否", d.stance], ["言い分", d.claim]];
  return h("div", {}, lines.map(([k, v]) => h("p", { class: "body" }, h("span", { class: "who mute" }, k), v)));
}

// ---------- 画面：設定 ----------
async function viewSettings() {
  const custom = await customTexts();
  return h("div", {},
    h("div", { class: "card" }, h("h2", {}, "ペア"), h("p", {}, "招待コード："), h("span", { class: "code" }, S.pair.invite_code),
      h("p", { class: "mute" }, `参加人数 ${S.pair.member_count}/2　開始日 ${S.pair.start_date}`)),
    h("div", { class: "card" }, h("h2", {}, "質問を追加"),
      h("p", { class: "mute" }, `初期14問の後に、追加順で出題されます（現在 ${custom.length} 問を追加済み）。内容は暗号化して保存されます。`),
      form([field("質問", "text", { area: true })], "追加する", async (v) => {
        const text = v.text.trim();
        if (!text) throw new Error("質問を入力してください");
        await backend.addCustomQuestion({ pair_id: S.pair.id, ...(await encryptJson(S.key, { text })) });
        render();
      }),
      custom.length ? h("ol", { start: 15 }, custom.map((t) => h("li", {}, t))) : null),
    h("div", { class: "card" }, h("h2", {}, "パスフレーズの再入力"),
      h("p", { class: "mute" }, "鍵を再導出します（端末の鍵を入れ直したいときに）。"),
      form([field("パスフレーズ", "pass", { type: "password" })], "再導出", async (v) => {
        const key = await deriveKey(v.pass, S.pair.salt, iterationsFor(S.pair));
        if (!(await verifyKeyCheck(key, S.pair.key_check))) throw new Error("パスフレーズが違います");
        await adoptKey(key);
        alert("鍵を再導出しました");
        render();
      })),
    h("div", { class: "card" }, h("button", { class: "sub", onclick: logout }, "ログアウト")));
}
async function logout() {
  if (S.pair) sessionStorage.removeItem(keyStore(S.pair.id));
  await backend.signOut();
  Object.assign(S, { user: null, pair: null, key: null, creating: false });
  render();
}

// ---------- ルーティング ----------
let renderSeq = 0;
async function render() {
  $app.replaceChildren();
  $tabs.replaceChildren();
  $top.replaceChildren(h("span", {}, "ふたりの質問"), h("small", {}, MOCK ? `モック：${S.user?.email ?? "未ログイン"}` : S.user?.email ?? ""));
  const mine = ++renderSeq;
  try {
    if (CONFIG_ERROR) return $app.append(h("p", { class: "err" }, CONFIG_ERROR));
    if (!S.user) return $app.append(viewLogin());
    if (!S.pair) return $app.append(viewPairing());
    if (!S.key) return $app.append(viewPassphrase("unlock"));
    const route = location.hash.replace(/^#\/?/, "") || "today";
    const [page, arg] = route.split("/");
    const tabs = [["today", "今日"], ["history", "履歴"], ["trials", "裁判"], ["settings", "設定"]];
    $tabs.append(...tabs.map(([k, label]) => h("a", { href: `#/${k}`, class: page === k ? "on" : "" }, label)));
    const views = { today: viewToday, history: viewHistory, trials: () => (arg ? viewTrialDetail(arg) : viewTrials()), settings: viewSettings };
    const el = await (views[page] || viewToday)();
    if (mine === renderSeq) $app.replaceChildren(el);
  } catch (ex) {
    if (mine === renderSeq) $app.append(h("p", { class: "err" }, `エラー：${ex.message || ex}`));
  }
}

async function boot() {
  S.user = await backend.getUser();
  S.pair = null;
  S.key = null;
  if (S.user) {
    try {
      S.pair = await backend.getMyPair();
    } catch (ex) {
      $app.replaceChildren(h("p", { class: "err" }, `ペア情報の取得に失敗：${ex.message}`),
        h("button", { onclick: boot }, "再試行"), h("button", { class: "sub", onclick: logout }, "ログアウト"));
      return;
    }
    const saved = S.pair && sessionStorage.getItem(keyStore(S.pair.id));
    if (saved) {
      try {
        const key = await importKey(saved);
        if (await verifyKeyCheck(key, S.pair.key_check)) S.key = key;
        else sessionStorage.removeItem(keyStore(S.pair.id));
      } catch {
        sessionStorage.removeItem(keyStore(S.pair.id));
      }
    }
  }
  render();
}

window.addEventListener("hashchange", render);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch((e) => console.warn("SW登録失敗", e));
boot();
