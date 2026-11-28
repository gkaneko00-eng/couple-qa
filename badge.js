// アプリアイコンのバッジ（Badging API）。非対応環境（Android Chrome など）では黙って何もしない。
export async function setBadge(count, nav = globalThis.navigator) {
  try {
    if (!(count > 0)) return clearBadge(nav);
    if (typeof nav?.setAppBadge === "function") await nav.setAppBadge(count);
  } catch {
    // バッジは補助表示。権限なし・非対応でも本体の動作は止めない
  }
}
export async function clearBadge(nav = globalThis.navigator) {
  try {
    if (typeof nav?.clearAppBadge === "function") await nav.clearAppBadge();
  } catch {
    // 同上
  }
}
