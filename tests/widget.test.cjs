const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// 日付・時刻の表示を日本時間で確かめる（どのPCで実行しても結果をそろえるため）。
process.env.TZ = 'Asia/Tokyo';
const root = path.join(__dirname, '..');

// vm の中で作った配列やオブジェクトは別の Array / Object から生まれているため、
// assert.deepEqual で比べる前に JSON を通してこちら側の値へ詰め替える。
const plain = value => JSON.parse(JSON.stringify(value));

// widget.js（Chronest 側）を読み込み、関数と「送る」ボタンの動きを取り出す。
function widgetModule({ tasks = [], bookmarks = [] } = {}) {
  const location = { href: '' };
  const context = vm.createContext({ data: { tasks, bookmarks }, window: { location }, encodeURIComponent, JSON, Array, Date, URL, String });
  vm.runInContext(fs.readFileSync(path.join(root, 'widget.js'), 'utf8') + '\n;globalThis.widgetPayload = widgetPayload; globalThis.widgetUrl = widgetUrl;', context, { filename: 'widget.js' });
  return { context, location };
}

const task = (title, extra = {}) => ({ title, done: false, priority: 'medium', due: '', ...extra });
const bookmark = (title, url, widget = true) => ({ id: url, title, url, tags: [], created: '2026-12-01T00:00:00.000Z', ...(widget ? { widget: true } : {}) });

test('未完了タスクだけを、重要度の高い順・同じ重要度なら期限の近い順に並べて最大12件にする', () => {
  const { context } = widgetModule();
  const payload = context.widgetPayload([
    task('低・期限切れ', { priority: 'low', due: '2026-12-01' }),
    task('完了済み', { done: true, priority: 'high' }),
    task('中・来週', { due: '2026-12-28' }),
    task('高・期限なし', { priority: 'high' }),
    task('中・明日', { due: '2026-12-22' }),
    task('高・年末', { priority: 'high', due: '2026-12-31' }),
    task('   '),
    ...Array.from({ length: 12 }, (_, index) => task('ほか' + index, { priority: 'low' }))
  ], [], new Date('2026-12-21T09:00:00Z'));
  assert.equal(payload.v, 1);
  assert.equal(payload.at, '2026-12-21T09:00:00.000Z');
  assert.equal(payload.open, 17, '空のタイトルと完了済みは数えない');
  assert.equal(payload.items.length, 12);
  assert.deepEqual(plain(payload.items.slice(0, 5).map(item => item.t)), ['高・年末', '高・期限なし', '中・明日', '中・来週', '低・期限切れ']);
  assert.deepEqual(plain(payload.items[0]), { t: '高・年末', d: '2026-12-31', p: 'h' });
});

test('長いタイトルは絵文字を割らずに40文字で切り、不正な期限は送らない', () => {
  const { context } = widgetModule();
  const long = '😀'.repeat(45);
  const [item] = context.widgetPayload([task(long, { due: '12/25' })]).items;
  assert.equal(Array.from(item.t).length, 40);
  assert.equal(item.t, '😀'.repeat(40));
  assert.equal(item.d, '');
});

test('ブックマークは★を付けたものだけを、画面と同じ並びで最大5件、http/https の短いURLだけ送る', () => {
  const { context } = widgetModule();
  const payload = context.widgetPayload([], [
    bookmark('ニュース', 'https://news.example.com/top'),
    bookmark('★なし', 'https://plain.example.com/', false),
    bookmark('', 'http://example.org/'),
    bookmark('危ないリンク', 'javascript:alert(1)'),
    bookmark('長すぎる', 'https://example.com/' + 'a'.repeat(600)),
    ...Array.from({ length: 6 }, (_, index) => bookmark('ほか' + index, `https://example.com/${index}`))
  ]);
  assert.equal(payload.bn, 8, '★なしと送れないブックマークは数えない');
  assert.equal(payload.b.length, 5);
  assert.deepEqual(plain(payload.b.slice(0, 3)), [
    { t: 'ニュース', u: 'https://news.example.com/top' },
    { t: '', u: 'http://example.org/' },
    { t: 'ほか0', u: 'https://example.com/0' }
  ]);
  assert.deepEqual(plain(context.widgetPayload([], [bookmark('★なし', 'https://plain.example.com/', false)]).b), []);
});

test('「ウィジェットに送る」は Scriptable の Chronest スクリプトをタスクとブックマーク付きで開く', () => {
  const { context, location } = widgetModule({
    tasks: [task('買い物 & 振込', { due: '2026-12-24', priority: 'high' })],
    bookmarks: [bookmark('辞書', 'https://dictionary.example.jp/?q=a&b=c')]
  });
  context.chronestWidget.send();
  const url = new URL(location.href);
  assert.equal(url.protocol, 'scriptable:');
  assert.equal(url.pathname, '/run/Chronest');
  const payload = JSON.parse(url.searchParams.get('data'));
  assert.deepEqual(payload.items, [{ t: '買い物 & 振込', d: '2026-12-24', p: 'h' }]);
  assert.deepEqual(payload.b, [{ t: '辞書', u: 'https://dictionary.example.jp/?q=a&b=c' }]);
});

// Scriptable の機能を最小限まねて、iPhone 用スクリプトをこのPCで動かす。
async function runScriptable({ query, runsInWidget = false, family = 'large', saved, now = '2026-12-21T10:00:00+09:00', brokenColor = false } = {}) {
  const files = new Map();
  const filePath = '/docs/chronest-tasks.json';
  if (saved !== undefined) files.set(filePath, typeof saved === 'string' ? saved : JSON.stringify(saved));
  const alerts = [];
  const result = { widget: null, presented: [], completed: false };
  const clock = new Date(now).getTime();
  class ClockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock])); }
    static now() { return clock; }
  }
  class Color {
    constructor(hex) { this.hex = hex; }
    static dynamic(light, dark) {
      if (brokenColor) throw new Error('Color.dynamic is not a function');
      return { light, dark };
    }
  }
  const Font = { systemFont: size => ({ size }), boldSystemFont: size => ({ size, bold: true }) };
  class Stack {
    constructor() { this.items = []; this.url = null; }
    addText(text) { const item = { type: 'text', text }; this.items.push(item); return item; }
    addStack() { const stack = new Stack(); this.items.push(stack); return stack; }
    addSpacer() { this.items.push({ type: 'spacer' }); }
    centerAlignContent() {}
    setPadding() {}
    texts() { return this.items.flatMap(item => item instanceof Stack ? [item.texts().join(' ')] : item.type === 'text' ? [item.text] : []); }
    // タスクの行（● で始まる行）と、押すとページを開く行（url を持つ行）。
    tasks() { return this.texts().filter(line => line.startsWith('● ')); }
    links() { return this.items.filter(item => item instanceof Stack && item.url).map(item => ({ text: item.texts().join(' '), url: item.url })); }
  }
  class ListWidget extends Stack {
    async presentMedium() { result.presented.push(['medium', this]); }
    async presentLarge() { result.presented.push(['large', this]); }
  }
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
  // Scriptable の JavaScript にはブラウザの URL が無いかもしれないので、わざと渡さずに動くことを確かめる。
  const context = vm.createContext({
    Date: ClockDate, JSON, Number, String, Boolean, Array, Math, Color, Font, ListWidget, Alert, FileManager,
    config: { runsInWidget, widgetFamily: family },
    args: { queryParameters: query === undefined ? {} : { data: query }, widgetParameter: null },
    Script: { setWidget(widget) { result.widget = widget; }, complete() { result.completed = true; } }
  });
  // Scriptable は最上位で await が使える。vm では使えないので async 関数で包んで実行する。
  const source = fs.readFileSync(path.join(root, 'widget', 'chronest-widget.scriptable.js'), 'utf8');
  await vm.runInContext(`(async () => {\n${source}\n})()`, context, { filename: 'chronest-widget.scriptable.js' });
  return { ...result, alerts, saved: files.get(filePath) };
}

const payload = (items, extra = {}) => ({ v: 1, at: '2026-12-21T01:00:00.000Z', open: items.length, items, ...extra });
const tasks = count => Array.from({ length: count }, (_, index) => ({ t: 'タスク' + index, d: '', p: 'm' }));
const links = count => Array.from({ length: count }, (_, index) => ({ t: 'サイト' + index, u: `https://site${index}.example.com/page` }));

test('Scriptable: 届いたタスクとブックマークを iPhone 内に保存して知らせる', async () => {
  const sent = payload([{ t: '資料作成', d: '2026-12-21', p: 'h' }], { open: 5, b: links(2), bn: 2 });
  const run = await runScriptable({ query: JSON.stringify(sent) });
  assert.deepEqual(JSON.parse(run.saved), sent);
  assert.equal(run.alerts[0].title, 'ウィジェットに保存しました');
  assert.match(run.alerts[0].message, /未完了タスク 5件のうち上位 1件、★のブックマーク 2件を保存しました/);
  assert.equal(run.completed, true);

  // ブックマーク対応の前の Chronest から届いたデータ（b なし）も受け付ける。
  const older = await runScriptable({ query: JSON.stringify(payload([])) });
  assert.equal(older.alerts[0].title, 'ウィジェットに保存しました');
});

test('Scriptable: 形の違うデータは保存せず、前のデータを残す', async () => {
  const old = payload([{ t: '前のタスク', d: '', p: 'm' }]);
  for (const bad of [
    '{壊れたJSON',
    JSON.stringify({ v: 2, items: [] }),
    JSON.stringify(payload([{ t: 1, d: '', p: 'm' }])),
    JSON.stringify(payload([], { b: [{ t: '危ない', u: 'javascript:alert(1)' }] }))
  ]) {
    const run = await runScriptable({ query: bad, saved: old });
    assert.deepEqual(JSON.parse(run.saved), old);
    assert.equal(run.alerts[0].title, 'データを読み込めませんでした');
  }
});

test('Scriptable: 上段にタスク、下段に★のブックマークを並べ、期限はその日の日付で判定する', async () => {
  const saved = payload([
    { t: '期限切れのタスク', d: '2026-12-20', p: 'h' },
    { t: '今日のタスク', d: '2026-12-21', p: 'h' },
    { t: '来年のタスク', d: '2027-01-05', p: 'm' },
    { t: '年内のタスク', d: '2026-12-30', p: 'm' },
    { t: '期限なし', d: '', p: 'l' }
  ], { open: 20, b: [{ t: '', u: 'https://www.example.com/path?q=1' }, ...links(2)], bn: 3 });
  const run = await runScriptable({ runsInWidget: true, family: 'large', saved });
  const lines = run.widget.texts();
  assert.equal(lines[0], 'Chronest タスク 未完了 20件');
  assert.deepEqual(run.widget.tasks(), [
    '● 期限切れのタスク 期限切れ', '● 今日のタスク 今日まで', '● 来年のタスク 2027/1/5', '● 年内のタスク 12/30', '● 期限なし'
  ]);
  // タスクの行がすべて終わってから、ブックマークの行が続く。
  const firstLink = lines.findIndex(line => line.startsWith('🔗'));
  assert.ok(firstLink > lines.indexOf('● 期限なし'), 'ブックマークはタスクより下に出す');
  assert.deepEqual(run.widget.links(), [
    { text: '🔗 example.com', url: 'https://www.example.com/path?q=1' },
    { text: '🔗 サイト0 site0.example.com', url: 'https://site0.example.com/page' },
    { text: '🔗 サイト1 site1.example.com', url: 'https://site1.example.com/page' }
  ]);
  assert.equal(run.widget.url, null, '大サイズは行ごとに開く');
  assert.equal(lines.at(-1), 'ほか 15件のタスク · 12/21 10:00 更新');

  // 送った翌日にウィジェットが描き直されると、「今日まで」だったタスクは期限切れになる。
  const nextDay = await runScriptable({ runsInWidget: true, saved, now: '2026-12-22T08:00:00+09:00' });
  assert.ok(nextDay.widget.tasks().includes('● 今日のタスク 期限切れ'));
});

test('Scriptable: 大きさに合わせて、タスクとブックマークの行数を分ける', async () => {
  const full = payload(tasks(12), { open: 30, b: links(5), bn: 5 });
  const count = async (family, data) => {
    const run = await runScriptable({ runsInWidget: true, family, saved: data });
    return [run.widget.tasks().length, run.widget.links().length];
  };
  assert.deepEqual(await count('medium', full), [3, 2], '中: タスク3件＋ブックマーク2件');
  assert.deepEqual(await count('large', full), [7, 5], '大: タスク7件＋ブックマーク5件');
  assert.deepEqual(await count('small', full), [4, 1], '小: タスク4件＋ブックマーク1件');
  assert.deepEqual(await count('accessoryRectangular', full), [2, 0], 'ロック画面はタスクだけ');

  // ★のブックマークが無ければ、全部の行をタスクに使う。
  assert.deepEqual(await count('medium', payload(tasks(12), { b: [], bn: 0 })), [5, 0]);
  assert.deepEqual(await count('large', payload(tasks(12))), [12, 0], 'ブックマーク対応前のデータでもタスクを出す');
  // タスクが少なければ、空いた行をブックマークに回す。
  assert.deepEqual(await count('medium', payload(tasks(1), { b: links(5), bn: 5 })), [1, 4]);

  const small = await runScriptable({ runsInWidget: true, family: 'small', saved: full });
  assert.equal(small.widget.url, 'https://site0.example.com/page', '小サイズはどこを押してもブックマークを開く');
  assert.equal(small.widget.texts()[0], 'タスク 30件');
  assert.equal(small.widget.links()[0].text, '🔗 サイト0', '小サイズはドメイン名を省く');

  assert.deepEqual((await runScriptable({ runsInWidget: true, family: 'accessoryInline', saved: full })).widget.texts(), ['✓ 30']);
});

test('Scriptable: タスクが無いときやまだ送っていないときは、その旨を出す', async () => {
  const none = await runScriptable({ runsInWidget: true, family: 'medium', saved: payload([], { b: links(1), bn: 1 }) });
  assert.ok(none.widget.texts().includes('未完了のタスクはありません'));
  assert.equal(none.widget.links().length, 1);

  const empty = await runScriptable({ runsInWidget: true, family: 'medium' });
  assert.match(empty.widget.texts().join('\n'), /「ウィジェットに送る」を押すと、ここにタスクとブックマーク/);
  const broken = await runScriptable({ runsInWidget: true, saved: '{壊れた' });
  assert.match(broken.widget.texts().join('\n'), /「ウィジェットに送る」を押すと/, '壊れた保存データでも止まらない');
});

test('Scriptable: 途中でエラーが起きたら、何も出ないままにせず内容を表示する', async () => {
  const widget = await runScriptable({ runsInWidget: true, family: 'medium', saved: payload(tasks(1)), brokenColor: true });
  assert.deepEqual(widget.widget.texts(), ['Chronest ウィジェットのエラー', 'Color.dynamic is not a function']);
  assert.equal(widget.completed, true);

  const inApp = await runScriptable({ saved: payload(tasks(1)), brokenColor: true });
  assert.deepEqual(inApp.alerts, [{ title: 'エラーが起きました', message: 'Color.dynamic is not a function' }]);
});

test('Scriptable: アプリ内で直接実行すると、中サイズと大サイズの見た目を続けて確認できる', async () => {
  const run = await runScriptable({ saved: payload(tasks(1), { b: links(1), bn: 1 }) });
  assert.deepEqual(run.presented.map(([size]) => size), ['medium', 'large']);
  assert.equal(run.presented[0][1].texts()[0], 'Chronest タスク 未完了 1件');
});
