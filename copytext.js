// Muse に渡す文面の組み立て（純粋関数）。形式は仕様（JOB11）どおり。
// plaintiff/defendant は復号済みペイロード、title は件名（無ければ旧データ）、original は二審のとき { title, verdict}。
export function buildMuseText({ title, plaintiff, defendant, original}) {
const body = [
`件名：${title || "（なし）"}`,
"",
...(plaintiff.theme? [`テーマ：${plaintiff.theme}`]: []),
"原告の言い分：",
plaintiff.claim,
"",
"原告の望む結果：",
plaintiff.wish,
"",
`被告の認否：${defendant.stance}`,
"被告の言い分：",
defendant.claim,
];
if (!original) return ["\u3010お気持ち裁判\u3011", "", ...body].join("\n");
return ["\u3010お気持ち裁判（二審）\u3011", "", `原審の件名：${original.title || "（なし）"}`, "原審の判決：", original.verdict, "",...body].join("\n");
}
