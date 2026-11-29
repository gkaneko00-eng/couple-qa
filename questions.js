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
  "おうちデートするなら、映画鑑賞？それともゲーム？（二択）",
  "もし一日だけ動物になれるとしたら、何になりたい？（仮定）",
  "相手の笑った顔で、一番好きなパーツはどこ？（相手認識）",
  "今、一番食べたいスイーツは？（revisit）",
  "次の休み、海に行く？それとも山に行く？（二択）",
  "もし世界中の言語が話せるようになったら、まず誰と話したい？（仮定）",
  "相手の「ここがすごい！」と尊敬しているところは？（相手認識）",
  "最近、一番よく聴いている曲は何？（revisit）",
  "連絡を返すなら、すぐ派？それとも溜めてから派？（二択）",
  "もし明日、いきなり数日間の休暇がもらえたら、何をする？（仮定）",
  "相手が最近頑張っているな、と思うことは？（相手認識）",
  "今週一番テンションが上がった出来事は？（revisit）",
  "犬派？それとも猫派？（二択）",
  "もし透明人間になれたら、こっそり何を覗いてみたい？（仮定）",
  "相手の寝顔は、どんな感じだと思う？（相手認識）",
  "最近、スマホのカメラロールに増えた写真はどんなもの？（revisit）",
  "料理の味付け、濃いめ派？それとも薄め派？（二択）",
  "もし過去か未来の自分に会えるなら、どっちに行きたい？（仮定）",
  "相手の好きなところを、今一つだけ挙げるとしたら？（相手認識）",
  "部屋の掃除は、毎日こまめにやる？それとも週末にまとめてやる？（二択）",
  "もし空を飛べたら、どこに行ってみたい？（仮定）",
  "自分の性格で、実は意外と「頑固だな」と思うところはある？（自己開示）",
  "最近、初めて知って驚いたことはある？（revisit）",
  "飲み物は、冷たい派？それとも温かい派？（二択）",
  "もしドラえもんの道具を一つもらえるとしたら、何がほしい？（仮定）",
  "自分の子供時代の、一番古い記憶はどんなもの？（自己開示）",
  "最近、新しく始めた習慣やルーティンはある？（revisit）",
  "朝食は、パン派？それともご飯派？（二択）",
  "もし名前を一つだけ変えられるとしたら、どんな名前にしたい？（仮定）",
  "自分の人生で、一番の「ラッキー！」だった瞬間は？（自己開示）",
  "最近読んだ本や見た動画で、おすすめはある？（revisit）",
  "買い物をするなら、オンライン派？それとも店舗派？（二択）",
  "もし100年後の未来に行けるとしたら、何を確認しに行きたい？（仮定）",
  "相手の落ち着く場所は、家の中のどこだと思う？（相手認識）",
  "今、一番心に残っている言葉やフレーズはある？（revisit）",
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

// 1日3スロット（朝・昼・晩）。opensHour は端末ローカル時刻の解放時（DB 側のゲートは Asia/Tokyo で同じ時刻）。
export const SLOTS = [
  { id: "morning", label: "朝", opensHour: 8 },
  { id: "noon", label: "昼", opensHour: 12 },
  { id: "evening", label: "晩", opensHour: 19 },
];
// この日から1日3問。これより前の日は従来どおり1日1問（morning のみ）。
export const CUTOVER_DATE = "2026-11-28";

export const slotById = (id) => SLOTS.find((s) => s.id === id);
// その日に存在するスロット（切り替え前は morning のみ）
export const slotsOn = (qDate) => (qDate < CUTOVER_DATE ? SLOTS.slice(0, 1) : SLOTS);

// 時計を {date, hour} にそろえる。Date は端末ローカルの日付・時。
// 日付文字列だけの時計は「その日の終わり」（hour=24：全スロット解放済み）として扱う。
export function clockOf(now) {
  if (typeof now === "string") return { date: now, hour: 24 };
  return { date: todayString(now), hour: now.getHours() };
}

// 解放判定（純粋関数）：過去日は全スロット解放済み、未来日は全て未解放、今日は現在時刻で判定。
// 存在しないスロット（切り替え前の noon/evening）は常に未解放。
export function isSlotOpen(qDate, slotId, now = new Date()) {
  const slot = slotById(slotId);
  if (!slot || !slotsOn(qDate).includes(slot)) return false;
  const c = clockOf(now);
  if (qDate < c.date) return true;
  if (qDate > c.date) return false;
  return c.hour >= slot.opensHour;
}
export const slotState = (qDate, slotId, now = new Date()) => (isSlotOpen(qDate, slotId, now) ? "open" : "locked");

// start_date を第1問の日として、q_date とスロットから問題番号（1始まり）を返す。
// 出題列は「初期プール＋自作の質問（追加順）」。列を使い切ったら先頭へ循環する（cycle=2 以降が循環中）。
// index：CUTOVER 前は日数（1日1問）。CUTOVER 以降は（開始日→CUTOVER の日数）＋（CUTOVER 以降の日数）×3＋スロット位置。
// 開始日が CUTOVER 以降なら前半は 0、日数は開始日から数える。start_date より前は第1問扱い。
export function questionFor(startDate, qDate, customTexts = [], slotId = "morning") {
  const slot = slotById(slotId);
  if (!slot || !slotsOn(qDate).includes(slot)) throw new Error(`この日に存在しないスロットです: ${qDate} ${slotId}`);
  const days = (from, to) => Math.max(0, Math.round((parseYmd(to) - parseYmd(from)) / DAY_MS));
  const base = startDate > CUTOVER_DATE ? startDate : CUTOVER_DATE;
  parseYmd(startDate);
  const index = qDate < CUTOVER_DATE
    ? days(startDate, qDate)
    : days(startDate, CUTOVER_DATE) + days(base, qDate) * 3 + SLOTS.indexOf(slot);
  const pool = [...QUESTIONS, ...customTexts];
  const n = pool.length;
  return { number: (index % n) + 1, cycle: Math.floor(index / n) + 1, text: pool[index % n], slot: slot.id };
}

// その日に見えている回答行のうち、質問文スナップショットを持つ最も早い行（相手が先に回答した日はその質問文に揃える）。
// 無ければ null（＝まだ誰も回答していない日。呼び出し側が questionFor で計算する）。
export function snapshotRow(rows) {
  return rows.filter((r) => r.q_ciphertext && r.q_iv).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))[0] ?? null;
}
