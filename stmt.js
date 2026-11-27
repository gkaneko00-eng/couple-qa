// 原告・被告の提出文を表示行へ。旧データ（theme を含む起訴状）は「テーマ」行も出し、新データでは出さない。
export function stmtLines(role, d) {
  return role === "plaintiff"
    ? [...(d.theme ? [["テーマ", d.theme]] : []), ["言い分", d.claim], ["望む結果", d.wish]]
    : [["認否", d.stance], ["言い分", d.claim]];
}
