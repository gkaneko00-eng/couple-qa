// 審級：appeal_of チェーンの深さ（一審=1、二審=2…）。循環・欠損があっても止まるよう上限を持つ。
export function trialLevel(trials, trial) {
  const byId = new Map(trials.map((t) => [t.id, t]));
  let level = 1;
  for (let cur = trial; cur?.appeal_of && level <= trials.length; level++) cur = byId.get(cur.appeal_of);
  return level;
}
const NUM = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
export const levelLabel = (level) => `${NUM[level] ?? level}審`;
// この裁判に対する控訴（二審）。複数あれば最初に立ったもの。
export const appealOf = (trials, trial) => trials.filter((t) => t.appeal_of === trial.id).sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
