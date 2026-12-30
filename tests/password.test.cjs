const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

// password.js を単体で読み込み、画面に依存しない生成処理だけを確かめる。
const context = vm.createContext({ crypto: webcrypto });
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'password.js'), 'utf8'), context, { filename: 'password.js' });
const lib = new Proxy({}, { get: (_, name) => vm.runInContext(name, context) });
const options = changes => ({ ...lib.PASSWORD_DEFAULTS, ...changes });
// 乱数を使うため、1回だけでなく何度も生成して条件が必ず守られることを確かめる。
function many(changes, check, times = 200) {
  for (let i = 0; i < times; i++) check(lib.passwordCreate(options(changes)));
}
const count = (text, pattern) => (text.match(pattern) || []).length;
const only = type => ({ upper: false, lower: false, digit: false, symbol: false, [type]: true });

test('長さと、種類ごとの最低文字数を守る', () => {
  for (const length of [4, 16, 128]) many({ length }, text => assert.equal(text.length, length), 30);
  many({ length: 12, upperMin: 2, lowerMin: 3, digitMin: 4, symbolMin: 3 }, text => {
    assert.equal(count(text, /[A-Z]/g), 2);
    assert.equal(count(text, /[a-z]/g), 3);
    assert.equal(count(text, /[0-9]/g), 4);
    assert.equal(count(text, /[^A-Za-z0-9]/g), 3);
  });
});

test('選んだ種類と記号だけを使い、除外した文字は出さない', () => {
  many(only('digit'), text => assert.match(text, /^[2-9]{16}$/));
  many({ ...only('symbol'), symbols: '@@#あA ' }, text => assert.match(text, /^[@#]{16}$/));
  many({ length: 60 }, text => assert.doesNotMatch(text, /[Il1|O0o]/));
  many({ length: 60, exclude: 'abc9#' }, text => assert.doesNotMatch(text, /[abc9#]/));
});

test('重複・連続・連番・先頭と末尾の条件を同時に守る', () => {
  many({ length: 30, noDuplicate: true, noRepeat: true, noSequence: true, start: 'letter', end: 'alnum' }, text => {
    assert.equal(new Set(text).size, 30);
    assert.match(text, /^[A-Za-z].*[A-Za-z0-9]$/);
    for (let i = 2; i < text.length; i++) assert.equal(lib.passwordIsSequence(text[i - 2], text[i - 1], text[i]), false);
  });
  many({ ...only('digit'), length: 40, noRepeat: true }, text => assert.doesNotMatch(text, /(.)\1/));
});

test('連番は英字と数字の昇順・降順を見つけ、離れた並びは対象にしない', () => {
  for (const text of ['abc', 'aBc', '321', '789']) assert.equal(lib.passwordIsSequence(...text), true, text);
  for (const text of ['abd', '135', 'aaa', '890', '()*', 'aba']) assert.equal(lib.passwordIsSequence(...text), false, text);
});

test('使える文字を使い切る長さでも、重複なしで作れる', () => {
  many({ ...only('digit'), length: 10, noAmbiguous: false, noDuplicate: true, noSequence: true }, text => assert.equal(new Set(text).size, 10));
});

test('区切り文字は長さに含めず、指定した文字数ごとに入れる', () => {
  many({ ...only('lower'), length: 10, group: 4 }, text => assert.match(text, /^[a-z]{4}-[a-z]{4}-[a-z]{2}$/));
  many({ ...only('lower'), length: 8, group: 4, separator: '_' }, text => assert.match(text, /^[a-z]{4}_[a-z]{4}$/));
});

test('矛盾する条件は、条件を破って作らずに理由を知らせる', () => {
  const cases = [
    [{ upper: false, lower: false, digit: false, symbol: false }, /種類/],
    [{ symbols: 'abc' }, /記号に使える文字/],
    [{ ...only('digit'), exclude: '0123456789' }, /数字に使える文字/],
    [{ length: 4, digitMin: 5 }, /合計/],
    [{ ...only('digit'), length: 9, noDuplicate: true }, /最大8文字/],
    [{ ...only('digit'), start: 'letter' }, /英字/],
    [{ ...only('symbol'), end: 'alnum' }, /英数字/],
    [{ ...only('symbol'), symbols: '!', noRepeat: true }, /見つかりません/],
    [{ length: 4, upper: false, lower: false, symbolMin: 3, digitMin: 1, start: 'alnum', end: 'alnum' }, /見つかりません/]
  ];
  for (const [changes, message] of cases) assert.throws(() => lib.passwordCreate(options(changes)), error => message.test(error.message));
});

test('乱数は範囲内に偏りなく散らばり、端数の範囲の値は引き直す', () => {
  const seen = Array(10).fill(0);
  for (let i = 0; i < 20000; i++) seen[lib.passwordRandomInt(10)]++;
  assert.ok(seen.every(value => value > 1700 && value < 2300), String(seen));
  const values = [0xffffffff, 7];
  const fake = vm.createContext({ crypto: { getRandomValues(buffer) { buffer[0] = values.shift(); } } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'password.js'), 'utf8'), fake);
  assert.equal(vm.runInContext('passwordRandomInt(10)', fake), 7);
  assert.equal(values.length, 0);
});

test('強さの目安は、最低文字数と重複なしの条件を反映する', () => {
  const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} ≒ ${expected}`);
  close(lib.passwordEntropy(options({ ...only('digit'), length: 4, noAmbiguous: false })), Math.log2(10 ** 4));
  close(lib.passwordEntropy(options({ ...only('digit'), length: 4, noAmbiguous: false, noDuplicate: true })), Math.log2(5040));
  // 英小文字と数字を各1文字以上：全体から「片方だけ」を引いた数と一致する。
  close(lib.passwordEntropy(options({ upper: false, symbol: false, length: 6, noAmbiguous: false })), Math.log2(36 ** 6 - 26 ** 6 - 10 ** 6));
  assert.ok(Number.isFinite(lib.passwordEntropy(options({ length: 128, symbols: lib.PASSWORD_SYMBOLS, noAmbiguous: false }))));
  assert.equal(lib.passwordStrength(20)[1], '弱い');
  assert.equal(lib.passwordStrength(120)[1], 'とても強い');
});

test('password.js が無い古い画面でも tools.js は読み込め、パスワード生成だけが再読み込みを案内する', () => {
  const page = vm.createContext({
    TextEncoder, URL, data: {}, page: 'home', save() {}, render() {}, bind() {}, esc: String,
    document: { querySelector: () => null, querySelectorAll: () => [] }
  });
  page.window = page;
  // 本番コードへテスト専用の公開口を追加せず、VM内だけで表示するツールを切り替える。
  const source = fs.readFileSync(path.join(__dirname, '..', 'tools.js'), 'utf8').replace(/\}\)\(\);\s*$/, 'globalThis.openTool=name=>{activeTool=name;return toolbox();};})();');
  vm.runInContext(source, page, { filename: 'tools.js' });
  for (const [tool, id] of [['bookmarks', 'bookmarkForm'], ['calculator', 'calculatorForm'], ['qr', 'qrCanvas'], ['diff', 'diffResult']]) {
    assert.ok(page.openTool(tool).includes('id="' + id + '"'), tool);
  }
  assert.match(page.openTool('password'), /読み込めませんでした.*id="reloadForPassword"/);
  // password.js がそろえば、通常の画面を表示する。
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'password.js'), 'utf8'), page);
  assert.match(page.openTool('password'), /id="passwordForm"/);
});
