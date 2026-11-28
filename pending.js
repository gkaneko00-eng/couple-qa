// 未対応（自分が対応すべきもの）の定義。純粋関数のみ（UI・アイコンバッジ・将来のサーバ側 Push が共用する）。
// 暗号文の中身は見ない。存在と author_id / role / 日時だけで判定する。
import { slotsOn, isSlotOpen, clockOf } from "./questions.js";

// 1. 未回答の質問：今日の解放済みスロットのうち、自分がまだ回答していないもの。過去日・未解放は数えない。
export function pendingQuestions({ answers, userId, now = new Date() }) {
  const today = clockOf(now).date;
  const mine = new Set(answers.filter((a) => a.author_id === userId && a.q_date === today).map((a) => a.q_slot ?? "morning"));
  return slotsOn(today).filter((s) => isSlotOpen(today, s.id, now) && !mine.has(s.id)).map((s) => ({ date: today, slot: s.id }));
}

// 2. 答弁していない裁判：原告（自分以外）の文があり、自分の文がまだ無いもの。自分が原告の裁判は数えない。
export function pendingDefenses({ trials, statements, userId }) {
  return trials.filter((t) => {
    const rows = statements.filter((s) => s.trial_id === t.id);
    return rows.some((s) => s.author_id !== userId && s.role === "plaintiff") && !rows.some((s) => s.author_id === userId);
  });
}

// 3. 判決を見ていない裁判：判決があり、自分の既読行（verdict_views）が無いもの。
// views が null（既読の取得に失敗）のときは判定できないので 0 件とする（誤った未読を出さない）。
export function unseenVerdicts({ trials, verdicts, views, userId }) {
  if (!views) return [];
  const seen = new Set(views.filter((v) => !v.user_id || v.user_id === userId).map((v) => v.trial_id));
  const judged = new Set(verdicts.map((v) => v.trial_id));
  return trials.filter((t) => judged.has(t.id) && !seen.has(t.id));
}

// 総数の合成。バッジの数字・タブ・バナーはすべてここから出す。
export function summarize({ answers, trials, statements, verdicts, views, userId, now = new Date() }) {
  const questions = pendingQuestions({ answers, userId, now }).length;
  const defenses = pendingDefenses({ trials, statements, userId });
  const verdictsUnseen = unseenVerdicts({ trials, verdicts, views, userId });
  return {
    questions,
    defenses: defenses.length,
    verdicts: verdictsUnseen.length,
    defenseIds: new Set(defenses.map((t) => t.id)),
    verdictIds: new Set(verdictsUnseen.map((t) => t.id)),
    trials: defenses.length + verdictsUnseen.length,
    total: questions + defenses.length + verdictsUnseen.length,
  };
}
