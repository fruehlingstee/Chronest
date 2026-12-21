// iPhone のホーム画面ウィジェット（Scriptable アプリ）へタスクとブックマークを渡す。
// Webアプリはウィジェットを作れず、Scriptable からブラウザ内の保存データも読めない。
// そこで「ウィジェットに送る」を押したときだけ、データをURLに入れて Scriptable を起動し、
// Scriptable 側でiPhone内に保存してウィジェットに表示する。データはネットには出ない。
// 期限切れ・今日までの判定はウィジェット側で表示のたびに行う（日付が変わっても表示がずれないように）。

const WIDGET_SCRIPT_NAME = 'Chronest';  // Scriptable に作るスクリプトの名前と一致させる
const WIDGET_MAX_ITEMS = 12;            // 大サイズのウィジェットに収まる件数
const WIDGET_TITLE_MAX = 40;            // 長いタイトルは切り詰めてURLを短く保つ
const WIDGET_URL_MAX = 500;             // とても長いブックマークのURLは送らない（データが大きくなりすぎないように）

// 絵文字を途中で切らないよう、文字単位で数えて切り詰める。
const widgetClip = text => Array.from(String(text).trim()).slice(0, WIDGET_TITLE_MAX).join('');

// ウィジェットから開いてよいのは http / https のページだけにする。
function widgetLink(value) {
  try {
    const url = new URL(String(value));
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.href.length <= WIDGET_URL_MAX ? url.href : '';
  } catch (_) {
    return '';
  }
}

// 未完了タスクを「期限切れ・期限の近い順 → 期限なし（優先度順）」に並べ、
// ブックマークはブックマーク画面と同じ並び（新しい順）で、送る形に絞る。
function widgetPayload(tasks, bookmarks = [], now = new Date()) {
  const rank = { high: 0, medium: 1, low: 2 };
  const open = (Array.isArray(tasks) ? tasks : []).filter(task => task && !task.done && typeof task.title === 'string' && task.title.trim());
  const sorted = [...open].sort((a, b) =>
    (a.due || '9999-99-99').localeCompare(b.due || '9999-99-99') ||
    (rank[a.priority] ?? 1) - (rank[b.priority] ?? 1));
  const links = (Array.isArray(bookmarks) ? bookmarks : [])
    .map(item => ({ title: item && typeof item.title === 'string' ? item.title : '', url: widgetLink(item && item.url) }))
    .filter(item => item.url);
  return {
    v: 1,                       // 形式の版。将来変えたときにウィジェット側で見分ける
    at: now.toISOString(),      // 送った日時（ウィジェットに「◯時◯分 更新」と出す）
    open: open.length,          // 送りきれない分も「ほか◯件」と出せるよう総数を送る
    items: sorted.slice(0, WIDGET_MAX_ITEMS).map(task => ({
      t: widgetClip(task.title),
      d: /^\d{4}-\d{2}-\d{2}$/.test(task.due || '') ? task.due : '',
      p: task.priority === 'high' ? 'h' : task.priority === 'low' ? 'l' : 'm'
    })),
    bn: links.length,           // ブックマークの総数
    // タイトルが空のブックマークは、ウィジェット側でURLのドメイン名を代わりに出す。
    b: links.slice(0, WIDGET_MAX_ITEMS).map(item => ({ t: widgetClip(item.title), u: item.url }))
  };
}

// Scriptable の URLスキーム。?data= の中身はスクリプトで args.queryParameters.data として受け取れる。
function widgetUrl(payload) {
  return `scriptable:///run/${encodeURIComponent(WIDGET_SCRIPT_NAME)}?data=${encodeURIComponent(JSON.stringify(payload))}`;
}

// ボタンから呼ぶ。data は app.js が読み込んだ保存データ。
globalThis.chronestWidget = {
  send() {
    window.location.href = widgetUrl(widgetPayload(data.tasks, data.bookmarks));
  }
};
