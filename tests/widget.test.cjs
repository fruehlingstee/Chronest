const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// 日付・時刻の表示を日本時間で確かめる（どのPCで実行しても結果をそろえるため）。
process.env.TZ = 'Asia/Tokyo';
const root = path.join(__dirname, '..');

// widget.js（Chronest 側）を読み込み、関数と「送る」ボタンの動きを取り出す。
function widgetModule(tasks = []) {
  const location = { href: '' };
  const context = vm.createContext({ data: { tasks }, window: { location }, encodeURIComponent, JSON, Array, Date });
  vm.runInContext(fs.readFileSync(path.join(root, 'widget.js'), 'utf8') + '\n;globalThis.widgetPayload = widgetPayload; globalThis.widgetUrl = widgetUrl;', context, { filename: 'widget.js' });
  return { context, location };
}

const task = (title, extra = {}) => ({ title, done: false, priority: 'medium', due: '', ...extra });

test('未完了タスクだけを、期限の近い順・期限なしは優先度順に並べて最大8件にする', () => {
  const { context } = widgetModule();
  const payload = context.widgetPayload([
    task('期限なし・低', { priority: 'low' }),
    task('完了済み', { done: true, due: '2026-12-01' }),
    task('来週', { due: '2026-12-28' }),
    task('期限なし・高', { priority: 'high' }),
    task('期限切れ', { due: '2026-12-01', priority: 'low' }),
    task('   '),
    ...Array.from({ length: 10 }, (_, index) => task('ほか' + index, { priority: 'low' }))
  ], new Date('2026-12-21T09:00:00Z'));
  assert.equal(payload.v, 1);
  assert.equal(payload.at, '2026-12-21T09:00:00.000Z');
  assert.equal(payload.open, 14, '空のタイトルと完了済みは数えない');
  assert.equal(payload.items.length, 8);
  // vm の中で作った配列は別の Array から生まれているため、比べる前にこちら側の配列へ詰め替える。
  assert.deepEqual([...payload.items.slice(0, 4).map(item => item.t)],['期限切れ', '来週', '期限なし・高', '期限なし・低']);
  assert.deepEqual({ ...payload.items[0] }, { t: '期限切れ', d: '2026-12-01', p: 'l' });
  assert.equal(payload.items[2].p, 'h');
});

test('長いタイトルは絵文字を割らずに40文字で切り、不正な期限は送らない', () => {
  const { context } = widgetModule();
  const long = '😀'.repeat(45);
  const [item] = context.widgetPayload([task(long, { due: '12/25' })]).items;
  assert.equal(Array.from(item.t).length, 40);
  assert.equal(item.t, '😀'.repeat(40));
  assert.equal(item.d, '');
});

test('「ウィジェットに送る」は Scriptable の Chronest スクリプトをデータ付きで開く', () => {
  const { context, location } = widgetModule([task('買い物 & 振込', { due: '2026-12-24', priority: 'high' })]);
  context.chronestWidget.send();
  const url = new URL(location.href);
  assert.equal(url.protocol, 'scriptable:');
  assert.equal(url.pathname, '/run/Chronest');
  const payload = JSON.parse(url.searchParams.get('data'));
  assert.deepEqual(payload.items, [{ t: '買い物 & 振込', d: '2026-12-24', p: 'h' }]);
});

// Scriptable の機能を最小限まねて、iPhone 用スクリプトをこのPCで動かす。
async function runScriptable({ query, runsInWidget = false, family = 'large', saved, now = '2026-12-21T10:00:00+09:00' } = {}) {
  const files = new Map();
  const filePath = '/docs/chronest-tasks.json';
  if (saved !== undefined) files.set(filePath, typeof saved === 'string' ? saved : JSON.stringify(saved));
  const alerts = [];
  const result = { widget: null, presented: null, completed: false };
  const clock = new Date(now).getTime();
  class ClockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock])); }
    static now() { return clock; }
  }
  class Color { constructor(hex) { this.hex = hex; } static dynamic(light, dark) { return { light, dark }; } }
  const Font = { systemFont: size => ({ size }), boldSystemFont: size => ({ size, bold: true }) };
  class Stack {
    constructor() { this.items = []; }
    addText(text) { const item = { type: 'text', text }; this.items.push(item); return item; }
    addStack() { const stack = new Stack(); this.items.push(stack); return stack; }
    addSpacer() { this.items.push({ type: 'spacer' }); }
    centerAlignContent() {}
    setPadding() {}
    texts() { return this.items.flatMap(item => item instanceof Stack ? [item.texts().join(' ')] : item.type === 'text' ? [item.text] : []); }
  }
  class ListWidget extends Stack { async presentLarge() { result.presented = this; } }
  class Alert {
    constructor() { this.actions = []; }
    addAction(label) { this.actions.push(label); }
    async present() { alerts.push({ title: this.title, message: this.message }); }
  }
  const FileManager = {
    local: () => ({
      documentsDirectory: () => '/docs',
      joinPath: (a, b) => a + '/' + b,
      fileExists: file => files.has(file),
      readString: file => files.get(file),
      writeString: (file, text) => files.set(file, text)
    })
  };
  const context = vm.createContext({
    Date: ClockDate, JSON, Number, String, Boolean, Array, Color, Font, ListWidget, Alert, FileManager,
    config: { runsInWidget, widgetFamily: family },
    args: { queryParameters: query === undefined ? {} : { data: query } },
    Script: { setWidget(widget) { result.widget = widget; }, complete() { result.completed = true; } }
  });
  // Scriptable は最上位で await が使える。vm では使えないので async 関数で包んで実行する。
  const source = fs.readFileSync(path.join(root, 'widget', 'chronest-widget.scriptable.js'), 'utf8');
  await vm.runInContext(`(async () => {\n${source}\n})()`, context, { filename: 'chronest-widget.scriptable.js' });
  return { ...result, alerts, saved: files.get(filePath) };
}

const payload = (items, extra = {}) => ({ v: 1, at: '2026-12-21T01:00:00.000Z', open: items.length, items, ...extra });

test('Scriptable: 届いたタスクを iPhone 内に保存して知らせる', async () => {
  const sent = payload([{ t: '資料作成', d: '2026-12-21', p: 'h' }], { open: 5 });
  const run = await runScriptable({ query: JSON.stringify(sent) });
  assert.deepEqual(JSON.parse(run.saved), sent);
  assert.equal(run.alerts[0].title, 'ウィジェットに保存しました');
  assert.match(run.alerts[0].message, /未完了 5件のうち、上位 1件/);
  assert.equal(run.completed, true);
});

test('Scriptable: 形の違うデータは保存せず、前のタスクを残す', async () => {
  const old = payload([{ t: '前のタスク', d: '', p: 'm' }]);
  for (const bad of ['{壊れたJSON', JSON.stringify({ v: 2, items: [] }), JSON.stringify(payload([{ t: 1, d: '', p: 'm' }]))]) {
    const run = await runScriptable({ query: bad, saved: old });
    assert.deepEqual(JSON.parse(run.saved), old);
    assert.equal(run.alerts[0].title, 'タスクを読み込めませんでした');
  }
});

test('Scriptable: ウィジェットでは期限をその日の日付で判定して表示する', async () => {
  const saved = payload([
    { t: '期限切れのタスク', d: '2026-12-20', p: 'h' },
    { t: '今日のタスク', d: '2026-12-21', p: 'm' },
    { t: '来年のタスク', d: '2027-01-05', p: 'l' },
    { t: '年内のタスク', d: '2026-12-30', p: 'm' },
    { t: '期限なし', d: '', p: 'm' }
  ], { open: 12 });
  const run = await runScriptable({ runsInWidget: true, family: 'large', saved });
  const lines = run.widget.texts();
  assert.equal(lines[0], 'Chronest タスク 未完了 12件');
  assert.ok(lines.includes('● 期限切れのタスク 期限切れ'));
  assert.ok(lines.includes('● 今日のタスク 今日まで'));
  assert.ok(lines.includes('● 来年のタスク 2027/1/5'));
  assert.ok(lines.includes('● 年内のタスク 12/30'));
  assert.ok(lines.includes('● 期限なし'));
  assert.equal(lines.at(-1), 'ほか 7件 · 12/21 10:00 更新');

  // 送った翌日にウィジェットが描き直されると、「今日まで」だったタスクは期限切れになる。
  const nextDay = await runScriptable({ runsInWidget: true, saved, now: '2026-12-22T08:00:00+09:00' });
  assert.ok(nextDay.widget.texts().includes('● 今日のタスク 期限切れ'));
});

test('Scriptable: 大きさに合わせて件数を変え、まだ送っていないときは使い方を出す', async () => {
  const saved = payload(Array.from({ length: 8 }, (_, index) => ({ t: 'タスク' + index, d: '', p: 'm' })));
  const rows = run => run.widget.texts().filter(line => line.startsWith('● ')).length;
  assert.equal(rows(await runScriptable({ runsInWidget: true, family: 'small', saved })), 3);
  assert.equal(rows(await runScriptable({ runsInWidget: true, family: 'medium', saved })), 4);
  assert.equal(rows(await runScriptable({ runsInWidget: true, family: 'large', saved })), 8);
  assert.deepEqual((await runScriptable({ runsInWidget: true, family: 'accessoryInline', saved })).widget.texts(), ['✓ 8']);

  const empty = await runScriptable({ runsInWidget: true, family: 'medium' });
  assert.match(empty.widget.texts().join('\n'), /「ウィジェットに送る」を押すと/);
  const broken = await runScriptable({ runsInWidget: true, saved: '{壊れた' });
  assert.match(broken.widget.texts().join('\n'), /「ウィジェットに送る」を押すと/, '壊れた保存データでも止まらない');

  const preview = await runScriptable({ saved });
  assert.ok(preview.presented, 'アプリ内で直接実行すると見た目を確認できる');
});
