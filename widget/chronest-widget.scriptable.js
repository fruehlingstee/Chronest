// Chronest のタスクを iPhone のホーム画面に出す Scriptable 用スクリプト。
// 使い方: Scriptable アプリで新しいスクリプトを作り、名前を「Chronest」にして、このファイルの中身を貼り付ける。
//  - Chronest の「ウィジェットに送る」から起動されたとき: 受け取ったタスクを iPhone 内に保存する。
//  - ウィジェットとして表示されるとき: 保存したタスクを読んで表示する。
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
  priority: { h: new Color('#ff5f57'), m: new Color('#f5a623'), l: new Color('#8e8e93') }
};

// Chronest から届いたデータが想定どおりの形かを確かめる（壊れたデータでウィジェットが止まらないように）。
function validPayload(payload) {
  return Boolean(payload) && payload.v === 1 && Array.isArray(payload.items) &&
    payload.items.every(item => item && typeof item.t === 'string' && typeof item.d === 'string' && ['h', 'm', 'l'].includes(item.p));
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

function updatedText(at) {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')} 更新`;
}

// ウィジェットの大きさごとに、表示できる件数を決める。
const ROWS = { small: 3, medium: 4, large: 8, extraLarge: 8, accessoryRectangular: 2 };

function buildWidget(payload, family, now) {
  const widget = new ListWidget();
  widget.backgroundColor = COLORS.background;
  // 次に描き直してよい時刻の目安。実際にいつ描き直すかは iOS が決める。
  widget.refreshAfterDate = new Date(now.getTime() + 30 * 60 * 1000);

  // ロック画面の小さい形は件数だけにする。
  if (family === 'accessoryInline' || family === 'accessoryCircular') {
    const count = widget.addText(payload ? `✓ ${payload.open}` : '✓ -');
    count.font = Font.boldSystemFont(14);
    return widget;
  }
  const lockScreen = family === 'accessoryRectangular';
  if (!lockScreen) widget.setPadding(12, 14, 12, 14);

  const header = widget.addStack();
  header.centerAlignContent();
  const title = header.addText(lockScreen ? 'タスク' : 'Chronest タスク');
  title.font = Font.boldSystemFont(lockScreen ? 12 : 13);
  title.textColor = COLORS.text;
  header.addSpacer();
  const count = header.addText(payload ? `未完了 ${payload.open}件` : '');
  count.font = Font.systemFont(11);
  count.textColor = COLORS.sub;
  widget.addSpacer(lockScreen ? 2 : 6);

  if (!payload) {
    const empty = widget.addText('Chronest の「ウィジェットに送る」を押すと、ここにタスクが出ます。');
    empty.font = Font.systemFont(12);
    empty.textColor = COLORS.sub;
    widget.addSpacer();
    return widget;
  }
  if (payload.items.length === 0) {
    const empty = widget.addText('未完了のタスクはありません');
    empty.font = Font.systemFont(13);
    empty.textColor = COLORS.sub;
  }

  const rows = payload.items.slice(0, ROWS[family] || ROWS.medium);
  for (const item of rows) {
    const row = widget.addStack();
    row.centerAlignContent();
    const dot = row.addText('●');
    dot.font = Font.systemFont(8);
    dot.textColor = COLORS.priority[item.p];
    row.addSpacer(6);
    const name = row.addText(item.t);
    name.font = Font.systemFont(13);
    name.textColor = COLORS.text;
    name.lineLimit = 1;
    row.addSpacer();
    const due = dueLabel(item.d, now);
    if (due.text) {
      const label = row.addText(due.text);
      label.font = Font.systemFont(11);
      label.textColor = due.color;
    }
    widget.addSpacer(lockScreen ? 1 : 4);
  }

  widget.addSpacer();
  if (!lockScreen) {
    const rest = payload.open - rows.length;
    const footer = widget.addText([rest > 0 ? `ほか ${rest}件` : '', updatedText(payload.at)].filter(Boolean).join(' · '));
    footer.font = Font.systemFont(10);
    footer.textColor = COLORS.sub;
  }
  return widget;
}

async function receive(raw) {
  let payload = null;
  try { payload = JSON.parse(raw); } catch (_) { /* 下で知らせる */ }
  const alert = new Alert();
  if (validPayload(payload)) {
    fm.writeString(filePath, JSON.stringify(payload));
    alert.title = 'ウィジェットに保存しました';
    alert.message = `未完了 ${payload.open}件のうち、上位 ${payload.items.length}件を保存しました。ホーム画面への反映は、iOS の都合で数分かかることがあります。`;
  } else {
    alert.title = 'タスクを読み込めませんでした';
    alert.message = 'Chronest を最新にしてから、もう一度「ウィジェットに送る」を押してください。';
  }
  alert.addAction('OK');
  await alert.present();
}

const now = new Date();
if (config.runsInWidget) {
  Script.setWidget(buildWidget(readSaved(), config.widgetFamily, now));
} else if (args.queryParameters && args.queryParameters.data) {
  await receive(args.queryParameters.data);
} else {
  // アプリ内で直接実行したときは、大サイズで見た目を確認できる。
  await buildWidget(readSaved(), 'large', now).presentLarge();
}
Script.complete();
