import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import { stmtLines } from "./stmt.js";
import { buildMuseText } from "./copytext.js";
import { createMockBackend } from "./backend-mock.js";
import { createSupabaseBackend } from "./backend-supabase.js";
import { PBKDF2_ITERATIONS, iterationsFor, deriveKey, generateSalt, makeKeyCheck, verifyKeyCheck, encryptJson, decryptJson, exportKey, importKey } from "./crypto.js";
import { trialLevel, levelLabel, appealOf } from "./appeal.js";
import { summarize } from "./pending.js";
import { setBadge, clearBadge } from "./badge.js";
import { ownCustom } from "./customq.js";
import { questionFor, snapshotRow, todayString, slotsOn, isSlotOpen } from "./questions.js";

const MOCK = !SUPABASE_URL && !SUPABASE_ANON_KEY;
const CONFIG_ERROR = !MOCK && (!SUPABASE_URL || !SUPABASE_ANON_KEY) ? "config.js の SUPABASE_URL と SUPABASE_ANON_KEY は両方を設定してください" : null;
const backend = MOCK || CONFIG_ERROR ? createMockBackend() : createSupabaseBackend(SUPABASE_URL, SUPABASE_ANON_KEY);

const S = { user: null, pair: null, key: null, creating: false, pending: null, viewsError: false, page: "today" };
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
const STATUS = { open: "答弁待ち", revealed: "答弁済み", judged: "判決済み" };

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
  if (opts.value != null) input.value = opts.value;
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
// author_id を保持する（設定画面の一覧は自分が追加した分だけに絞る）。出題計算には全件を使う。
async function customEntries() {
  const rows = await backend.listCustomQuestions(S.pair.id);
  return Promise.all(rows.map(async (r) => {
    const d = await decryptRow(r);
    return { author_id: r.author_id ?? null, text: d.error ? "（復号できない質問）" : d.text };
  }));
}
async function customTexts() {
  return (await customEntries()).map((e) => e.text);
}

// ---------- 未対応（pending.js の定義を使う）----------
// 未対応の計算に必要なデータを取って数える。取得に失敗したら null（バッジ類を変えない）。
// verdict_views だけは migration-006 未適用などで失敗しうるので、失敗時は判決未読を 0 件として扱う（他の件数は出す）。
async function loadPending() {
  try {
    const [answers, trials, statements, verdicts, views] = await Promise.all([
      backend.listAnswers(S.pair.id), backend.listTrials(S.pair.id), backend.listStatements(), backend.listVerdicts(),
      backend.listVerdictViews().catch((ex) => { console.warn("既読の取得に失敗（判決未読は前回値を保ちます）", ex); return null; }),
    ]);
    S.viewsError = !views;
    const p = summarize({ answers, trials, statements, verdicts, views, userId: S.user.id, now: new Date() });
    if (!views && S.pending) {
      // 既読が取れないときは判決未読だけ前回値を引き継ぐ（0 に戻して見落とさせない）
      const { verdicts: n, verdictIds } = S.pending;
      return { ...p, verdicts: n, verdictIds, trials: p.defenses + n, total: p.total + n };
    }
    return p;
  } catch (ex) {
    console.warn("未対応の取得に失敗", ex);
    return null;
  }
}
const syncBadge = () => (S.pending && S.user ? setBadge(S.pending.total) : null);
async function refreshPending() {
  const p = await loadPending();
  if (!p || !S.user || !S.pair) return; // 取得中にログアウトされた場合は反映しない
  S.pending = p;
  renderTabs();
  syncBadge();
}
const TAB_DEFS = [["today", "今日"], ["history", "履歴"], ["trials", "裁判"], ["settings", "設定"]];
function renderTabs() {
  const count = { today: S.pending?.questions ?? 0, trials: S.pending?.trials ?? 0 };
  $tabs.replaceChildren(...TAB_DEFS.map(([k, label]) => h("a", { href: `#/${k}`, class: S.page === k ? "on" : "" }, label, count[k] > 0 ? h("span", { class: "tabbadge" }, count[k]) : null)));
}
function pendingBanner() {
  const p = S.pending;
  if (!p || p.total === 0) return null;
  const parts = [];
  if (p.questions) parts.push(`未回答の質問が${p.questions}件`);
  if (p.defenses) parts.push(`答弁待ちの裁判が${p.defenses}件`);
  if (p.verdicts) parts.push(`未読の判決が${p.verdicts}件`);
  return h("div", { class: "card banner" }, `${parts.join("、")}あります`, p.trials ? h("a", { href: "#/trials" }, "　裁判を見る") : null);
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
// 1スロット分のカード。今日画面・履歴画面で共用する。回答の対応付けは (q_date, q_slot) 単位。
// 見出しは「日付　スロット名　第N問」。未解放なら質問文を出さず解放時刻だけ示す。
// history=true は閲覧専用（従来どおり履歴からは回答フォームを出さない）。
async function slotCard(date, slot, { custom, answers, now, link, history = false }) {
  const q = questionFor(S.pair.start_date, date, custom, slot.id);
  const head = `${date}　${slot.label}　第${q.number}問`;
  if (!isSlotOpen(date, slot.id, now)) {
    return h("div", { class: "card" }, h("p", { class: "mute" }, head), h("h2", {}, `${slot.label}の質問は${slot.opensHour}:00から`));
  }
  const rows = answers.filter((a) => a.q_date === date && (a.q_slot ?? "morning") === slot.id);
  const mine = rows.find((a) => a.author_id === S.user.id);
  const other = rows.find((a) => a.author_id !== S.user.id);
  const qText = await questionText(rows, q);
  const card = h("div", { class: "card" },
    h("p", { class: "mute" }, head, q.cycle > 1 ? `（質問が一巡しました：${q.cycle}周目）` : ""),
    h("h2", {}, qText),
    link ? h("a", { href: "#/settings" }, "質問を追加する") : null);
  if (!mine && history) {
    card.append(h("span", { class: "badge" }, "未回答"), h("p", { class: "mute" }, "（回答していない日の相手の回答は見えません）"));
  } else if (!mine) {
    card.append(h("h2", {}, "あなたの回答"),
      h("p", { class: "mute" }, "提出するまで相手の回答は見えません。答えない日はそのまま欠けとして残ります。"),
      form([field("回答", "text", { area: true })], "提出する", async (v) => {
        await backend.putAnswer({ pair_id: S.pair.id, q_date: date, q_slot: slot.id, ...(await encryptJson(S.key, { text: v.text })), ...(await encryptQuestion(qText)) });
        render();
      }));
  } else if (!other) {
    card.append(h("span", { class: "badge ok" }, "提出済み"), h("span", { class: "badge warn" }, history ? "相手未回答" : "相手待ち"),
      h("p", { class: "body" }, textOrError(await decryptRow(mine))));
  } else {
    card.append(await answerPair(mine, other));
  }
  return card;
}
async function viewToday() {
  const today = todayString();
  const [custom, answers] = await Promise.all([customTexts(), backend.listAnswers(S.pair.id)]);
  const now = new Date();
  const wrap = h("div", {});
  const banner = pendingBanner();
  if (banner) wrap.append(banner);
  for (const slot of slotsOn(today)) wrap.append(await slotCard(today, slot, { custom, answers, now, link: slot.id === "morning" }));
  return wrap;
}
const encryptQuestion = async (text) => {
  const { ciphertext, iv } = await encryptJson(S.key, { text });
  return { q_ciphertext: ciphertext, q_iv: iv };
};
async function answerPair(mine, other) {
  const [a, b] = await Promise.all([decryptRow(mine), decryptRow(other)]);
  return h("div", {}, h("span", { class: "badge ok" }, "開示"),
    h("div", { class: "pair" }, h("div", {}, h("span", { class: "who" }, "あなた"), textOrError(a)), h("div", {}, h("span", { class: "who" }, "相手"), textOrError(b))));
}

// ---------- 画面：履歴 ----------
async function viewHistory() {
  const [custom, answers] = await Promise.all([customTexts(), backend.listAnswers(S.pair.id)]);
  const wrap = h("div", {});
  const dates = [];
  for (let d = new Date(`${todayString()}T00:00:00`); todayString(d) >= S.pair.start_date; d.setDate(d.getDate() - 1)) dates.push(todayString(d));
  const now = new Date();
  for (const date of dates) for (const slot of slotsOn(date)) wrap.append(await slotCard(date, slot, { custom, answers, now, link: false, history: true }));
  return wrap;
}

// ---------- 画面：裁判 ----------
async function viewTrials() {
  const trials = await backend.listTrials(S.pair.id);
  const wrap = h("div", {});
  wrap.append(h("div", { class: "card" }, h("h2", {}, "新規開廷（原告として起訴）"),
    form([
      field("件名", "title"),
      field("言い分", "claim", { area: true }),
      field("望む結果", "wish", { area: true }),
    ], "開廷する", async (v) => {
      const title = String(v.title ?? "").trim();
      if (!title) throw new Error("件名を入力してください");
      const enc = await encryptJson(S.key, { title });
      const t = await backend.openTrial({ pair_id: S.pair.id, title_ciphertext: enc.ciphertext, title_iv: enc.iv, ...(await encryptJson(S.key, { claim: v.claim, wish: v.wish })) });
      location.hash = `#/trials/${t.id}`;
    })));
  if (S.viewsError) wrap.append(h("p", { class: "mute" }, "判決の既読情報を取得できないため、判決の未読表示は更新されていません。"));
  if (!trials.length) wrap.append(h("p", { class: "mute" }, "まだ裁判はありません。"));
  for (const t of trials) {
    wrap.append(h("a", { class: "card item", href: `#/trials/${t.id}` },
      h("span", { class: `badge ${t.status === "judged" ? "ok" : ""}` }, STATUS[t.status]),
      S.pending?.defenseIds.has(t.id) ? h("span", { class: "badge warn" }, "あなたの答弁待ち") : null,
      S.pending?.verdictIds.has(t.id) ? h("span", { class: "badge warn" }, "判決あり・未読") : null,
      h("span", { class: "mute" }, fmtDate(t.created_at)),
      h("div", {}, await trialTitle(t), trialLevel(trials, t) > 1 ? h("span", { class: "badge" }, levelLabel(trialLevel(trials, t))) : null)));
  }
  return wrap;
}

// 件名（trials 側の暗号文。被告も答弁前に読める）。NULL は旧データ。
async function trialTitle(t) {
  if (!t.title_ciphertext) return "（件名なし）";
  const d = await decryptRow({ ciphertext: t.title_ciphertext, iv: t.title_iv });
  return d.error ?? d.title;
}

async function viewTrialDetail(id, sub) {
  const [trials, allStmts, verdicts] = await Promise.all([backend.listTrials(S.pair.id), backend.listStatements(), backend.listVerdicts()]);
  const trial = trials.find((t) => t.id === id);
  if (!trial) return h("p", { class: "err" }, "裁判が見つかりません");
  const stmts = allStmts.filter((s) => s.trial_id === id);
  const mine = stmts.find((s) => s.author_id === S.user.id);
  const other = stmts.find((s) => s.author_id !== S.user.id);
  if (sub === "appeal") return viewAppealForm(trial, trials);
  const wrap = h("div", {}, h("a", { href: "#/trials" }, "← 裁判一覧"));
  const level = trialLevel(trials, trial);
  const original = trial.appeal_of && trials.find((t) => t.id === trial.appeal_of);
  const appeal = appealOf(trials, trial);
  wrap.append(h("div", { class: "card" }, h("span", { class: "badge" }, STATUS[trial.status]), level > 1 ? h("span", { class: "badge" }, levelLabel(level)) : null, h("span", { class: "mute" }, fmtDate(trial.created_at)),
    h("p", { class: "body" }, `件名：${await trialTitle(trial)}`),
    original ? h("a", { href: `#/trials/${original.id}` }, "原審を見る") : null,
    appeal ? h("a", { href: `#/trials/${appeal.id}` }, "二審を見る") : null));

  const judged = trial.status === "judged" || verdicts.some((v) => v.trial_id === id);
  const m = mine && (await decryptRow(mine));
  // 自分の文は判決（judged）まで編集できる。保存後は画面を描き直す。
  const withEdit = (card) => {
    if (!judged && !m.error) card.append(h("button", { type: "button", onclick: async () => card.replaceWith(await editCard(trial, mine, m)) }, "編集する"));
    return card;
  };
  if (!mine) {
    // 被告：原告の起訴状は開廷時点で読める。読んでから答弁を書く。
    wrap.append(h("div", { class: "card" }, h("h2", {}, "起訴状（原告）"), stmtBody("plaintiff", await decryptRow(other))),
      h("div", { class: "card" }, h("h2", {}, "答弁（被告）"),
        form([
          h("div", {}, h("label", {}, "認否"), h("select", { name: "stance" }, h("option", {}, "認めます"), h("option", {}, "異議あり"))),
          field("言い分", "claim", { area: true }),
        ], "答弁を提出", async (v) => {
          await backend.putStatement({ trial_id: id, role: "defendant", ...(await encryptJson(S.key, { stance: v.stance, claim: v.claim })) });
          render();
        })));
    return wrap;
  }
  if (!other) {
    // 原告：自分の起訴状。被告の答弁を待つ。
    wrap.append(withEdit(h("div", { class: "card" }, h("h2", {}, "起訴状（原告）"), h("span", { class: "badge warn" }, "答弁待ち"), stmtBody(mine.role, m))));
    return wrap;
  }
  // 両者の文が揃った。status を revealed に進める（失敗は表示して続行しない）。
  if (trial.status === "open") await backend.setTrialStatus(id, "revealed");
  const o = await decryptRow(other);
  const mineIsPlaintiff = mine.role === "plaintiff";
  const plaintiffCard = h("div", { class: "card" }, h("h2", {}, "起訴状（原告）"), stmtBody("plaintiff", mineIsPlaintiff ? m : o));
  const defendantCard = h("div", { class: "card" }, h("h2", {}, "答弁（被告）"), stmtBody("defendant", mineIsPlaintiff ? o : m));
  wrap.append(mineIsPlaintiff ? withEdit(plaintiffCard) : plaintiffCard, mineIsPlaintiff ? defendantCard : withEdit(defendantCard));
  const p = mineIsPlaintiff ? m : o;
  const d = mineIsPlaintiff ? o : m;
  if (!p.error && !d.error) {
    let original;
    if (trial.appeal_of) {
      const ov = verdicts.find((v) => v.trial_id === trial.appeal_of);
      original = { title: await originalTitle(trial.appeal_of, trials), verdict: ov ? textOrError(await decryptRow(ov)) : "（なし）" };
    }
    wrap.append(copyButton(buildMuseText({ title: trial.title_ciphertext ? await trialTitle(trial) : null, plaintiff: p, defendant: d, original })));
  }
  const verdict = verdicts.find((v) => v.trial_id === id);
  if (verdict) {
    if (trial.status !== "judged") await backend.setTrialStatus(id, "judged");
    const vd = await decryptRow(verdict);
    wrap.append(h("div", { class: "card" }, h("h2", {}, "判決"), h("p", { class: "body" }, textOrError(vd)),
      appeal ? h("a", { class: "btn", href: `#/trials/${appeal.id}` }, "二審を見る") : h("a", { class: "btn", href: `#/trials/${id}/appeal` }, "二審へ")));
    // 判決カードが画面に載った後で既読にする（render が呼ぶ）。一覧を見ただけでは既読にしない。失敗しても画面は壊さない。
    if (!vd.error && (S.pending?.verdictIds.has(id) || S.viewsError)) {
      wrap.afterShown = async () => {
        try {
          await backend.markVerdictSeen(id);
          await refreshPending();
        } catch (ex) {
          console.warn("既読の記録に失敗", ex);
        }
      };
    }
  } else {
    wrap.append(h("div", { class: "card" }, h("h2", {}, "判決文の貼り付け"),
      h("p", { class: "mute" }, "2つの文（起訴状と答弁）をMuseに渡して判決をもらい、ここに貼り付けて保存します。"),
      form([field("判決文", "text", { area: true })], "判決を保存", async (v) => {
        await backend.saveVerdict({ trial_id: id, ...(await encryptJson(S.key, { text: v.text })) });
        render();
      })));
  }
  return wrap;
}
async function originalTitle(id, trials) {
  const t = trials.find((x) => x.id === id);
  return t?.title_ciphertext ? await trialTitle(t) : null;
}
async function writeClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // フォールバック：textarea + execCommand
  }
  const ta = h("textarea", { style: "position:fixed;opacity:0" });
  ta.value = text;
  document.body.append(ta);
  ta.select();
  const ok = document.execCommand("copy");
  ta.remove();
  if (!ok) throw new Error("コピーに失敗しました");
}
function copyButton(text) {
  const note = h("span", { class: "mute" });
  const btn = h("button", { type: "button", onclick: async () => {
    try {
      await writeClipboard(text);
      note.className = "mute";
      note.textContent = "コピーしました";
    } catch (e) {
      note.className = "err";
      note.textContent = e.message;
    }
    setTimeout(() => { note.textContent = ""; }, 3000);
  } }, "Museに渡す文面をコピー");
  return h("div", { class: "card" }, btn, " ", note);
}
// 二審の開廷フォーム：原審の件名を示したうえで、新しい件名＋起訴状を書く。提出した人が二審の原告になる。
async function viewAppealForm(original, trials) {
  if (original.status !== "judged") return h("p", { class: "err" }, "判決済みの裁判だけ二審へ進めます");
  const wrap = h("div", {}, h("a", { href: `#/trials/${original.id}` }, "← 原審に戻る"));
  wrap.append(h("div", { class: "card" }, h("h2", {}, `二審を開く（${levelLabel(trialLevel(trials, original) + 1)}）`),
    h("p", { class: "mute" }, `原審の件名：${await trialTitle(original)}`),
    form([
      field("件名", "title"),
      field("言い分", "claim", { area: true }),
      field("望む結果", "wish", { area: true }),
    ], "二審を開廷する", async (v) => {
      const title = String(v.title ?? "").trim();
      if (!title) throw new Error("件名を入力してください");
      const enc = await encryptJson(S.key, { title });
      const t = await backend.openAppeal({ original_id: original.id, title_ciphertext: enc.ciphertext, title_iv: enc.iv, ...(await encryptJson(S.key, { claim: v.claim, wish: v.wish })) });
      location.hash = `#/trials/${t.id}`;
    })));
  return wrap;
}
// 編集フォーム：復号した現在の内容を初期値にし、保存で差し替える。原告は件名も直せる。
async function editCard(trial, mine, m) {
  const plaintiff = mine.role === "plaintiff";
  const titleNow = plaintiff && trial.title_ciphertext ? await trialTitle(trial) : "";
  const fields = plaintiff
    ? [field("件名", "title", { value: titleNow }), field("言い分", "claim", { area: true, value: m.claim }), field("望む結果", "wish", { area: true, value: m.wish })]
    : [h("div", {}, h("label", {}, "認否"), h("select", { name: "stance" }, ["認めます", "異議あり"].map((o) => h("option", o === m.stance ? { selected: "" } : {}, o)))), field("言い分", "claim", { area: true, value: m.claim })];
  const f = form(fields, "保存する", async (v) => {
    const payload = plaintiff ? { claim: v.claim, wish: v.wish } : { stance: v.stance, claim: v.claim };
    let t;
    if (plaintiff) {
      t = String(v.title ?? "").trim();
      if (!t) throw new Error("件名を入力してください");
    }
    await backend.updateStatement({ trial_id: trial.id, ...(await encryptJson(S.key, payload)) });
    if (plaintiff) {
      const enc = await encryptJson(S.key, { title: t });
      await backend.updateTrialTitle({ trial_id: trial.id, title_ciphertext: enc.ciphertext, title_iv: enc.iv });
    }
    render();
  });
  return h("div", { class: "card" }, h("h2", {}, plaintiff ? "起訴状を編集" : "答弁を編集"), f,
    h("button", { type: "button", onclick: () => render() }, "キャンセル"));
}
function stmtBody(role, d) {
  if (d.error) return h("p", { class: "err" }, d.error);
  const lines = stmtLines(role, d);
  return h("div", {}, lines.map(([k, v]) => h("p", { class: "body" }, h("span", { class: "who mute" }, k), v)));
}

// ---------- 画面：設定 ----------
async function viewSettings() {
  const mineCustom = ownCustom(await customEntries(), S.user.id).map((e) => e.text);
  return h("div", {},
    h("div", { class: "card" }, h("h2", {}, "ペア"), h("p", {}, "招待コード："), h("span", { class: "code" }, S.pair.invite_code),
      h("p", { class: "mute" }, `参加人数 ${S.pair.member_count}/2　開始日 ${S.pair.start_date}`)),
    h("div", { class: "card" }, h("h2", {}, "質問を追加"),
      h("p", { class: "mute" }, `初期14問の後に、追加順で出題されます（あなたが追加した質問：${mineCustom.length} 問）。あなたが追加した質問だけが表示されます。相手が追加した質問は、出題されるまでここには出ません。内容は暗号化して保存されます。`),
      form([field("質問", "text", { area: true })], "追加する", async (v) => {
        const text = v.text.trim();
        if (!text) throw new Error("質問を入力してください");
        await backend.addCustomQuestion({ pair_id: S.pair.id, ...(await encryptJson(S.key, { text })) });
        render();
      }),
      mineCustom.length ? h("ol", {}, mineCustom.map((t) => h("li", {}, t))) : null),
    notifyCard(),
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
const PERM_LABEL = { default: "未設定", granted: "許可済み", denied: "拒否（端末の設定から変更してください）" };
function notifyCard() {
  if (typeof Notification === "undefined") return null; // 非対応環境ではボタン自体を出さない
  const state = h("span", {}, PERM_LABEL[Notification.permission] ?? Notification.permission);
  const err = h("div", { class: "err" });
  const card = h("div", { class: "card" }, h("h2", {}, "通知"), h("p", {}, "許可状態：", state),
    h("p", { class: "mute" }, "バッジ表示のために使います。アプリを閉じている間の通知は今後の対応です"));
  if (Notification.permission === "default") {
    card.append(h("button", { type: "button", onclick: async () => {
      err.textContent = "";
      try {
        const r = await Notification.requestPermission();
        state.textContent = PERM_LABEL[r] ?? r;
        syncBadge();
      } catch (ex) {
        err.textContent = ex.message || String(ex);
      }
    } }, "通知を許可する"), err);
  }
  return card;
}
async function logout() {
  clearBadge();
  if (S.pair) sessionStorage.removeItem(keyStore(S.pair.id));
  await backend.signOut();
  Object.assign(S, { user: null, pair: null, key: null, creating: false, pending: null });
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
    if (!S.user) { clearBadge(); return $app.append(viewLogin()); }
    if (!S.pair) return $app.append(viewPairing());
    if (!S.key) return $app.append(viewPassphrase("unlock"));
    const route = location.hash.replace(/^#\/?/, "") || "today";
    const [page, arg, sub] = route.split("/");
    S.page = page;
    renderTabs();
    S.pending = (await loadPending()) ?? S.pending; // 今日・裁判一覧が使う。取得失敗時は前回値のまま
    if (mine !== renderSeq) return;
    const views = { today: viewToday, history: viewHistory, trials: () => (arg ? viewTrialDetail(arg, sub) : viewTrials()), settings: viewSettings };
    const el = await (views[page] || viewToday)();
    if (mine === renderSeq) {
      $app.replaceChildren(el);
      renderTabs();
      syncBadge();
      el.afterShown?.();
    }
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
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && S.user && S.pair && S.key) refreshPending();
});
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch((e) => console.warn("SW登録失敗", e));
boot();
