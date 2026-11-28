// 設定画面の追加質問一覧の絞り込み（純粋関数）。
// entries は { author_id, text } の配列（追加順）。自分が追加したものだけを順序を保って返す。
// author_id が null（追加者不明の既存行）は除外する。出題列（questionFor の入力）には影響しない。
export function ownCustom(entries, userId) {
  return entries.filter((e) => e.author_id != null && e.author_id === userId);
}
