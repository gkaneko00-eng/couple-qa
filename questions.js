// 質問プール（QUESTION-POOL.md の初期14問）と、日付→質問の選択ロジック。
export const QUESTIONS = [
  "悩み事がある時、まず一人で考える？それとも誰かに話してから考える？（二択）",
  "自分のクローンがもう一人いたら、何を任せたい？（仮定）",
  "相手の第一印象と今の印象で、一番違うところは？（相手認識）",
  "休みの日に急に予定が消えたら、嬉しい？残念？（選好）",
  "現実で魔法が1つだけ使えるなら、何の魔法がほしい？（仮定）",
  "人に言うほどでもない自分の特技といえば？（自己開示）",
  "死ぬまでに一度は行ってみたい場所は？（選好）",
  "自分は落ち込みやすいタイプだと思う？（自己認識）",
  "旅行先で道に迷ったら、まず自分で探す？すぐ人に聞く？（二択）",
  "仕事や学校で最悪な気分になった日、家に帰ったら何をしたい？（選好）",
  "相手について「この人を選んで良かった」と思った場面は？（相手認識）",
  "1日だけ誰かと入れ替われるなら、誰と何をしてみたい？（仮定）",
  "自分が一番集中できるのは、朝・昼・夜のいつ？（自己認識）",
  "お金で買えないのに、自分が持っていると思うものは？（価値観）",
  "究極の晩ごはん、外食派？それとも家でのんびり派？（二択）",
  "宝くじで100万円当たったら、全額貯金する？それともすぐに何かを買う？（二択）",
  "もし明日から無人島で暮らすとしたら、一つだけ持って行ける家電は何？（仮定）",
  "もし人生を映画にできるとしたら、ジャンルは何がいい？（仮定）",
  "もし今から新しい趣味を始めるとしたら、何に挑戦してみたい？（仮定）",
  "相手のファッションで、一番似合っていると思うスタイルはどれ？（相手認識）",
  "相手の癖で、ついつい見てしまう可愛い（面白い）ポイントはどこ？（相手認識）",
  "一つだけ一生食べ続けられる料理を選ぶとしたら？（選好）",
  "最近、自分が「大人になったな」と感じた瞬間は？（自己開示）",
];

const DAY_MS = 86400000;

function parseYmd(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) throw new Error(`日付の形式が不正です: ${s}`);
  return Date.UTC(+m[1], +m[2] - 1, +m[3]);
}

export function todayString(now = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

// start_date を第1問の日として、q_date の日数から問題番号（1始まり）を返す。
// 出題列は「初期14問＋自作の質問（追加順）」。列を使い切ったら先頭へ循環する（cycle=2 以降が循環中）。
// start_date より前は第1問扱い。
export function questionFor(startDate, qDate, customTexts = []) {
  const days = Math.max(0, Math.round((parseYmd(qDate) - parseYmd(startDate)) / DAY_MS));
  const pool = [...QUESTIONS, ...customTexts];
  const n = pool.length;
  return { number: (days % n) + 1, cycle: Math.floor(days / n) + 1, text: pool[days % n] };
}

// その日に見えている回答行のうち、質問文スナップショットを持つ最も早い行（相手が先に回答した日はその質問文に揃える）。
// 無ければ null（＝まだ誰も回答していない日。呼び出し側が questionFor で計算する）。
export function snapshotRow(rows) {
  return rows.filter((r) => r.q_ciphertext && r.q_iv).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))[0] ?? null;
}
