// Chronest のタスクとブックマークを iPhone のホーム画面に出す Scriptable 用スクリプト。
// 使い方: Scriptable アプリで新しいスクリプトを作り、名前を「Chronest」にして、このファイルの中身を貼り付ける。
//  - Chronest の「ウィジェットに送る」から起動されたとき: 受け取ったデータを iPhone 内に保存する。
//  - ウィジェットとして表示されるとき: 上段に未完了タスク（重要度の高い順）、
//    下段に Chronest のブックマーク画面で★を付けたブックマークを表示する。
// 期限切れ・今日までの判定は、表示のたびにその日の日付で行う。
// 途中で失敗したときは、エラーの内容をウィジェットに表示する（原因を調べられるように）。

const FILE_NAME = 'chronest-tasks.json';

// 大きさごとの行数（タスクとブックマークの合計）と、ブックマークに確保する行数。
// 小・中は高さが同じなので同じ行数にする。いちばん小さい iPhone（SE）でも収まるように見積もっている。
const LAYOUT = {
  small: { rows: 5, bookmarks: 1, font: 12, gap: 2, padding: 10, footer: false },
  medium: { rows: 5, bookmarks: 2, font: 12, gap: 2, padding: 10, footer: false },
  large: { rows: 12, bookmarks: 5, font: 13, gap: 4, padding: 12, footer: true },
  extraLarge: { rows: 12, bookmarks: 5, font: 13, gap: 4, padding: 12, footer: true },
  // ロック画面は行ごとに押し分けられず狭いので、タスクだけにする。
  accessoryRectangular: { rows: 2, bookmarks: 0, font: 12, gap: 1, padding: 0, footer: false }
};

// 色は処理の中で作る（ここで失敗しても、下の catch でエラーを表示できるように）。
function makeColors() {
  return {
    background: Color.dynamic(new Color('#ffffff'), new Color('#0b0c0e')),
    text: Color.dynamic(new Color('#111111'), new Color('#f2f2f2')),
    sub: Color.dynamic(new Color('#6b6b70'), new Color('#9a9aa0')),
    red: new Color('#ff5f57'),
    orange: new Color('#f5a623'),
    link: Color.dynamic(new Color('#2f6fde'), new Color('#7ab0ff')),
    priority: { h: new Color('#ff5f57'), m: new Color('#f5a623'), l: new Color('#8e8e93') }
  };
}

const isLockScreen = family => family === 'accessoryRectangular';
const isLink = value => typeof value === 'string' && /^https?:\/\/\S+$/.test(value);

// Chronest から届いたデータが想定どおりの形かを確かめる（壊れたデータでウィジェットが止まらないように）。
// ブックマーク（b）は後から増えた項目なので、無いデータも受け付ける。
function validPayload(payload) {
  return Boolean(payload) && payload.v === 1 && Array.isArray(payload.items) &&
    payload.items.every(item => item && typeof item.t === 'string' && typeof item.d === 'string' && ['h', 'm', 'l'].includes(item.p)) &&
    (payload.b === undefined || (Array.isArray(payload.b) && payload.b.every(item => item && typeof item.t === 'string' && isLink(item.u))));
}

function readSaved(fm, filePath) {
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
function dueLabel(due, now, colors) {
  if (!due) return { text: '', color: colors.sub };
  const today = dayKey(now);
  if (due < today) return { text: '期限切れ', color: colors.red };
  if (due === today) return { text: '今日まで', color: colors.orange };
  const [year, month, day] = due.split('-').map(Number);
  return { text: year === now.getFullYear() ? `${month}/${day}` : `${year}/${month}/${day}`, color: colors.sub };
}

// URL からドメイン名だけを取り出す（https://www.example.com/a → example.com）。
// Scriptable にはブラウザの URL が無いことがあるので、文字列の処理で行う。
function hostOf(url) {
  return url.replace(/^https?:\/\//, '').split(/[/?#]/)[0].replace(/^www\./, '');
}

function updatedText(at) {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')} 更新`;
}

function addText(stack, text, size, color, bold = false) {
  const line = stack.addText(text);
  line.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
  if (color) line.textColor = color;
  line.lineLimit = 1;
  return line;
}

// 行をタスクとブックマークに分ける。★のブックマークには決まった行数を確保し、
// タスクが少なくて行が余れば、その分もブックマークに使う。
function splitRows(layout, taskCount, linkCount) {
  if (layout.bookmarks === 0) return { taskRows: layout.rows, linkRows: 0 };
  const taskNeed = Math.max(1, taskCount);  // タスクが無いときも「ありません」の1行を使う
  const linkRows = Math.min(linkCount, Math.max(layout.bookmarks, layout.rows - taskNeed));
  return { taskRows: layout.rows - linkRows, linkRows };
}

function buildWidget(payload, family, now, colors) {
  const widget = new ListWidget();
  widget.backgroundColor = colors.background;
  // 次に描き直してよい時刻の目安。実際にいつ描き直すかは iOS が決める。
  widget.refreshAfterDate = new Date(now.getTime() + 30 * 60 * 1000);

  // ロック画面の小さい形は、未完了タスクの件数だけにする。
  if (family === 'accessoryInline' || family === 'accessoryCircular') {
    addText(widget, `✓ ${payload ? payload.open : '-'}`, 14, null, true);
    return widget;
  }

  const layout = LAYOUT[family] || LAYOUT.medium;
  const lockScreen = isLockScreen(family);
  const compact = family === 'small' || lockScreen;
  if (!lockScreen) widget.setPadding(layout.padding, 14, layout.padding, 14);

  // 見出し: 「Chronest タスク　未完了 ◯件」
  const header = widget.addStack();
  header.centerAlignContent();
  addText(header, compact ? 'タスク' : 'Chronest タスク', lockScreen ? 12 : 13, colors.text, true);
  header.addSpacer();
  if (payload) addText(header, compact ? `${payload.open}件` : `未完了 ${payload.open}件`, 11, colors.sub);
  widget.addSpacer(lockScreen ? 2 : 4);

  if (!payload) {
    const guide = widget.addText('Chronest の「ウィジェットに送る」を押すと、ここにタスクとブックマークが出ます。');
    guide.font = Font.systemFont(12);
    guide.textColor = colors.sub;
    widget.addSpacer();
    return widget;
  }

  const links = Array.isArray(payload.b) ? payload.b : [];
  const { taskRows, linkRows } = splitRows(layout, payload.items.length, links.length);

  // 上段: 未完了タスク（Chronest が重要度の高い順に並べて送っている）
  const tasks = payload.items.slice(0, taskRows);
  if (tasks.length === 0) {
    addText(widget, '未完了のタスクはありません', layout.font, colors.sub);
    widget.addSpacer(layout.gap);
  }
  for (const item of tasks) {
    const row = widget.addStack();
    row.centerAlignContent();
    addText(row, '●', 8, colors.priority[item.p]);
    row.addSpacer(6);
    addText(row, item.t, layout.font, colors.text);
    row.addSpacer();
    const due = dueLabel(item.d, now, colors);
    if (due.text) addText(row, due.text, layout.font - 1, due.color);
    widget.addSpacer(layout.gap);
  }

  // 下段: ★を付けたブックマーク。行を押すとそのページを開く（行ごとのリンクが効くのは中・大サイズだけ）。
  const shownLinks = links.slice(0, linkRows);
  if (shownLinks.length) widget.addSpacer(layout.footer ? 8 : 4);
  for (const item of shownLinks) {
    const row = widget.addStack();
    row.centerAlignContent();
    row.url = item.u;
    addText(row, '🔗', layout.font - 3);
    row.addSpacer(4);
    addText(row, item.t || hostOf(item.u), layout.font, colors.link);
    row.addSpacer();
    if (item.t && family !== 'small') addText(row, hostOf(item.u), layout.font - 2, colors.sub);
    widget.addSpacer(layout.gap);
  }
  // 小サイズは行ごとに押し分けられないので、どこを押してもブックマークのページを開く。
  if (family === 'small' && shownLinks.length) widget.url = shownLinks[0].u;

  widget.addSpacer();
  if (layout.footer) {
    const rest = payload.open - tasks.length;
    addText(widget, [rest > 0 ? `ほか ${rest}件のタスク` : '', updatedText(payload.at)].filter(Boolean).join(' · '), 10, colors.sub);
  }
  return widget;
}

async function receive(fm, filePath, raw) {
  let payload = null;
  try { payload = JSON.parse(raw); } catch (_) { /* 下で知らせる */ }
  const alert = new Alert();
  if (validPayload(payload)) {
    fm.writeString(filePath, JSON.stringify(payload));
    alert.title = 'ウィジェットに保存しました';
    const bookmarks = Array.isArray(payload.b) ? `、★のブックマーク ${payload.b.length}件` : '';
    alert.message = `未完了タスク ${payload.open}件のうち上位 ${payload.items.length}件${bookmarks}を保存しました。ホーム画面への反映は、iOS の都合で数分かかることがあります。`;
  } else {
    alert.title = 'データを読み込めませんでした';
    alert.message = 'Chronest を最新にしてから、もう一度「ウィジェットに送る」を押してください。';
  }
  alert.addAction('OK');
  await alert.present();
}

async function main() {
  const fm = FileManager.local();  // iCloud ではなく、この iPhone の中だけに保存する
  const filePath = fm.joinPath(fm.documentsDirectory(), FILE_NAME);
  const now = new Date();
  if (config.runsInWidget) {
    Script.setWidget(buildWidget(readSaved(fm, filePath), config.widgetFamily, now, makeColors()));
  } else if (args.queryParameters && args.queryParameters.data) {
    await receive(fm, filePath, args.queryParameters.data);
  } else {
    // アプリ内で直接実行したときは、中サイズと大サイズの見た目を続けて確認できる。
    const saved = readSaved(fm, filePath);
    await buildWidget(saved, 'medium', now, makeColors()).presentMedium();
    await buildWidget(saved, 'large', now, makeColors()).presentLarge();
  }
}

try {
  await main();
} catch (error) {
  const message = String(error && error.message ? error.message : error);
  if (config.runsInWidget) {
    // 何も出ないままにせず、エラーの内容をウィジェットに表示する。
    const widget = new ListWidget();
    const title = widget.addText('Chronest ウィジェットのエラー');
    title.font = Font.boldSystemFont(12);
    const detail = widget.addText(message);
    detail.font = Font.systemFont(10);
    Script.setWidget(widget);
  } else {
    const alert = new Alert();
    alert.title = 'エラーが起きました';
    alert.message = message;
    alert.addAction('OK');
    await alert.present();
  }
}
Script.complete();
