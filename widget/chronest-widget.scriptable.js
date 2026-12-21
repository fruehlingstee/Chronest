// Chronest のタスクとブックマークを iPhone のホーム画面に出す Scriptable 用スクリプト。
// 使い方: Scriptable アプリで新しいスクリプトを作り、名前を「Chronest」にして、このファイルの中身を貼り付ける。
//  - Chronest の「ウィジェットに送る」から起動されたとき: 受け取ったデータを iPhone 内に保存する。
//  - ウィジェットとして表示されるとき: 保存したデータを読んで表示する。
//    ウィジェットの「Parameter」に「ブックマーク」と入れるとブックマーク、空ならタスクを表示する。
// 期限切れ・今日までの判定は、表示のたびにその日の日付で行う。

const FILE_NAME = 'chronest-tasks.json';
const fm = FileManager.local();  // iCloud ではなく、この iPhone の中だけに保存する
const filePath = fm.joinPath(fm.documentsDirectory(), FILE_NAME);

const COLORS = {
  background: Color.dynamic(new Color('#ffffff'), new Color('#0b0c0e')),
  text: Color.dynamic(new Color('#111111'), new Color('#f2f2f2')),
  sub: Color.dynamic(new Color('#6b6b70'), new Color('#9a9aa0')),
  red: new Color('#ff5f57'),
  orange: new Color('#f5a623'),
  link: Color.dynamic(new Color('#2f6fde'), new Color('#7ab0ff')),
  priority: { h: new Color('#ff5f57'), m: new Color('#f5a623'), l: new Color('#8e8e93') }
};

// 大きさごとの表示件数と文字の大きさ。小・中は高さが同じなので同じ件数にする。
// 件数は、いちばん小さい iPhone（SE）でも収まるように見積もっている。
const LAYOUT = {
  small: { rows: 5, font: 12, gap: 2, padding: 10 },
  medium: { rows: 5, font: 12, gap: 2, padding: 10 },
  large: { rows: 12, font: 13, gap: 4, padding: 12 },
  extraLarge: { rows: 12, font: 13, gap: 4, padding: 12 },
  accessoryRectangular: { rows: 2, font: 12, gap: 1, padding: 0 }
};

// ロック画面の横長ウィジェット（見出しと2行だけ入る）かどうか。
const isLockScreen = family => family === 'accessoryRectangular';
const isLink = value => typeof value === 'string' && /^https?:\/\/\S+$/.test(value);

// Chronest から届いたデータが想定どおりの形かを確かめる（壊れたデータでウィジェットが止まらないように）。
// ブックマーク（b）は後から増えた項目なので、無いデータも受け付ける。
function validPayload(payload) {
  return Boolean(payload) && payload.v === 1 && Array.isArray(payload.items) &&
    payload.items.every(item => item && typeof item.t === 'string' && typeof item.d === 'string' && ['h', 'm', 'l'].includes(item.p)) &&
    (payload.b === undefined || (Array.isArray(payload.b) && payload.b.every(item => item && typeof item.t === 'string' && isLink(item.u))));
}

function readSaved() {
  if (!fm.fileExists(filePath)) return null;
  try {
    const payload = JSON.parse(fm.readString(filePath));
    return validPayload(payload) ? payload : null;
  } catch (_) {
    return null;
  }
}

// 端末の日付で「YYYY-MM-DD」を作る（toISOString は世界標準時なので日本では朝9時まで前日になる）。
function dayKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

// 期限の表示。Chronest のタスク画面と同じ書き方にそろえる。
function dueLabel(due, now) {
  if (!due) return { text: '', color: COLORS.sub };
  const today = dayKey(now);
  if (due < today) return { text: '期限切れ', color: COLORS.red };
  if (due === today) return { text: '今日まで', color: COLORS.orange };
  const [year, month, day] = due.split('-').map(Number);
  return { text: year === now.getFullYear() ? `${month}/${day}` : `${year}/${month}/${day}`, color: COLORS.sub };
}

// URL からドメイン名だけを取り出す（https://www.example.com/a → example.com）。
function hostOf(url) {
  return url.replace(/^https?:\/\//, '').split(/[/?#]/)[0].replace(/^www\./, '');
}

function updatedText(at) {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')} 更新`;
}

function addLine(widget, text, size, color) {
  const line = widget.addText(text);
  line.font = Font.systemFont(size);
  line.textColor = color;
  return line;
}

// ウィジェットの土台（背景・見出し・件数）を作る。
function frame(family, now, title, count) {
  const widget = new ListWidget();
  widget.backgroundColor = COLORS.background;
  // 次に描き直してよい時刻の目安。実際にいつ描き直すかは iOS が決める。
  widget.refreshAfterDate = new Date(now.getTime() + 30 * 60 * 1000);
  const layout = LAYOUT[family] || LAYOUT.medium;
  const lockScreen = isLockScreen(family);
  if (!lockScreen) widget.setPadding(layout.padding, 14, layout.padding, 14);

  const header = widget.addStack();
  header.centerAlignContent();
  const heading = header.addText(title);
  heading.font = Font.boldSystemFont(lockScreen ? 12 : 13);
  heading.textColor = COLORS.text;
  header.addSpacer();
  const counter = header.addText(count);
  counter.font = Font.systemFont(11);
  counter.textColor = COLORS.sub;
  widget.addSpacer(lockScreen ? 2 : 4);
  return { widget, layout, lockScreen };
}

function footer(widget, rest, unit, at) {
  widget.addSpacer();
  const line = addLine(widget, [rest > 0 ? `ほか ${rest}${unit}` : '', updatedText(at)].filter(Boolean).join(' · '), 10, COLORS.sub);
  line.lineLimit = 1;
}

function taskWidget(payload, family, now) {
  const { widget, layout, lockScreen } = frame(family, now, isLockScreen(family) ? 'タスク' : 'Chronest タスク', payload ? `未完了 ${payload.open}件` : '');
  if (!payload) {
    addLine(widget, 'Chronest の「ウィジェットに送る」を押すと、ここにタスクが出ます。', 12, COLORS.sub);
    widget.addSpacer();
    return widget;
  }
  if (payload.items.length === 0) addLine(widget, '未完了のタスクはありません', 13, COLORS.sub);

  const rows = payload.items.slice(0, layout.rows);
  for (const item of rows) {
    const row = widget.addStack();
    row.centerAlignContent();
    const dot = row.addText('●');
    dot.font = Font.systemFont(8);
    dot.textColor = COLORS.priority[item.p];
    row.addSpacer(6);
    const name = row.addText(item.t);
    name.font = Font.systemFont(layout.font);
    name.textColor = COLORS.text;
    name.lineLimit = 1;
    row.addSpacer();
    const due = dueLabel(item.d, now);
    if (due.text) {
      const label = row.addText(due.text);
      label.font = Font.systemFont(layout.font - 1);
      label.textColor = due.color;
    }
    widget.addSpacer(layout.gap);
  }
  if (!lockScreen) footer(widget, payload.open - rows.length, '件', payload.at);
  return widget;
}

function bookmarkWidget(payload, family, now) {
  const links = payload && Array.isArray(payload.b) ? payload.b : null;
  const total = links ? (typeof payload.bn === 'number' ? payload.bn : links.length) : 0;
  const { widget, layout, lockScreen } = frame(family, now, isLockScreen(family) ? 'ブックマーク' : 'Chronest ブックマーク', links ? `${total}件` : '');
  if (!links) {
    addLine(widget, 'Chronest の「ウィジェットに送る」を押すと、ここにブックマークが出ます。', 12, COLORS.sub);
    widget.addSpacer();
    return widget;
  }
  if (links.length === 0) addLine(widget, 'ブックマークはありません', 13, COLORS.sub);

  const rows = links.slice(0, layout.rows);
  for (const item of rows) {
    // 行を押すとそのページを開く。行ごとのリンクが効くのは中・大サイズだけ（iOS の決まり）。
    const row = widget.addStack();
    row.centerAlignContent();
    row.url = item.u;
    const name = row.addText(item.t || hostOf(item.u));
    name.font = Font.systemFont(layout.font);
    name.textColor = COLORS.link;
    name.lineLimit = 1;
    row.addSpacer();
    if (item.t && family !== 'small' && !lockScreen) {
      const host = row.addText(hostOf(item.u));
      host.font = Font.systemFont(layout.font - 2);
      host.textColor = COLORS.sub;
      host.lineLimit = 1;
    }
    widget.addSpacer(layout.gap);
  }
  // 小サイズとロック画面は、どこを押しても先頭のブックマークを開く。
  if ((family === 'small' || lockScreen) && rows.length) widget.url = rows[0].u;
  if (!lockScreen) footer(widget, total - rows.length, '件', payload.at);
  return widget;
}

// ウィジェットの「Parameter」に「ブックマーク」（または bookmark / b）と入れたらブックマークを表示する。
function wantsBookmarks(parameter) {
  return typeof parameter === 'string' && /^\s*(ブックマーク|bookmarks?|b)\s*$/i.test(parameter);
}

function buildWidget(payload, family, now, parameter) {
  // ロック画面の小さい形は件数だけにする。
  if (family === 'accessoryInline' || family === 'accessoryCircular') {
    const widget = new ListWidget();
    const bookmarks = wantsBookmarks(parameter);
    const count = bookmarks
      ? (payload && Array.isArray(payload.b) ? (typeof payload.bn === 'number' ? payload.bn : payload.b.length) : '-')
      : (payload ? payload.open : '-');
    const text = widget.addText(`${bookmarks ? '🔖' : '✓'} ${count}`);
    text.font = Font.boldSystemFont(14);
    return widget;
  }
  return wantsBookmarks(parameter) ? bookmarkWidget(payload, family, now) : taskWidget(payload, family, now);
}

async function receive(raw) {
  let payload = null;
  try { payload = JSON.parse(raw); } catch (_) { /* 下で知らせる */ }
  const alert = new Alert();
  if (validPayload(payload)) {
    fm.writeString(filePath, JSON.stringify(payload));
    alert.title = 'ウィジェットに保存しました';
    const bookmarks = Array.isArray(payload.b) ? `、ブックマーク ${payload.b.length}件` : '';
    alert.message = `未完了タスク ${payload.open}件のうち上位 ${payload.items.length}件${bookmarks}を保存しました。ホーム画面への反映は、iOS の都合で数分かかることがあります。`;
  } else {
    alert.title = 'データを読み込めませんでした';
    alert.message = 'Chronest を最新にしてから、もう一度「ウィジェットに送る」を押してください。';
  }
  alert.addAction('OK');
  await alert.present();
}

const now = new Date();
if (config.runsInWidget) {
  Script.setWidget(buildWidget(readSaved(), config.widgetFamily, now, args.widgetParameter));
} else if (args.queryParameters && args.queryParameters.data) {
  await receive(args.queryParameters.data);
} else {
  // アプリ内で直接実行したときは、タスクとブックマークを大サイズで続けて確認できる。
  await buildWidget(readSaved(), 'large', now, '').presentLarge();
  await buildWidget(readSaved(), 'large', now, 'ブックマーク').presentLarge();
}
Script.complete();
