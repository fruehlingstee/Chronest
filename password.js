// パスワード生成の計算をまとめたファイル。
// 画面表示や保存には触れない「計算だけ」を置き、tools.js とテストから使う。
// 乱数には Math.random ではなく crypto.getRandomValues を使う。
// Math.random は次の値を予測できる場合があり、パスワードのような秘密の値には向かないため。

const PASSWORD_LIMITS = { minLength: 4, maxLength: 128, maxCount: 50 };
const PASSWORD_TYPES = [
  ['upper', '英大文字', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'],
  ['lower', '英小文字', 'abcdefghijklmnopqrstuvwxyz'],
  ['digit', '数字', '0123456789'],
  ['symbol', '記号', '']
];
const PASSWORD_SYMBOLS = '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~';
const PASSWORD_AMBIGUOUS = 'Il1|O0o';
const PASSWORD_DEFAULTS = {
  length: 16, count: 5,
  upper: true, lower: true, digit: true, symbol: true,
  upperMin: 1, lowerMin: 1, digitMin: 1, symbolMin: 1,
  symbols: '!#$%&*+-=?@_', exclude: '',
  noAmbiguous: true, noDuplicate: false, noRepeat: false, noSequence: false,
  start: 'any', end: 'any', group: 0, separator: '-'
};

// 0以上 max 未満の整数を、どの値も同じ確率で返す。
// 単純に余り（%）を取ると小さい値が少し出やすくなるため、端数の範囲に入った乱数は捨てて引き直す。
function passwordRandomInt(max) {
  const limit = Math.floor(0x100000000 / max) * max;
  const buffer = new Uint32Array(1);
  do { crypto.getRandomValues(buffer); } while (buffer[0] >= limit);
  return buffer[0] % max;
}

function passwordShuffle(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = passwordRandomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

// 選ばれた種類ごとに、除外を済ませた「使える文字」の一覧を作る。
function passwordPools(options) {
  const excluded = new Set(options.exclude + (options.noAmbiguous ? PASSWORD_AMBIGUOUS : ''));
  return PASSWORD_TYPES.filter(([type]) => options[type]).map(([type, label, chars]) => {
    // 記号欄に英数字や全角文字が混ざっても、半角記号だけを1回ずつ使う。
    const source = type === 'symbol' ? [...new Set(options.symbols)].filter(char => PASSWORD_SYMBOLS.includes(char)) : [...chars];
    return { type, label, min: options[type + 'Min'], chars: source.filter(char => !excluded.has(char)) };
  });
}

// 条件どうしが矛盾しているときに、直し方が分かる文章を返す。問題が無ければ空文字。
function passwordOptionsError(options) {
  const pools = passwordPools(options);
  if (!pools.length) return '使う文字の種類を1つ以上選んでください。';
  const empty = pools.find(pool => !pool.chars.length);
  if (empty) return `${empty.label}に使える文字がありません。除外する文字や使う記号を見直してください。`;
  const required = pools.reduce((sum, pool) => sum + pool.min, 0);
  if (required > options.length) return `最低文字数の合計（${required}）が長さ（${options.length}）を超えています。`;
  if (options.noDuplicate) {
    const short = pools.find(pool => pool.min > pool.chars.length);
    if (short) return `同じ文字を使わない設定では、${short.label}は最大${short.chars.length}文字です。`;
    const total = pools.reduce((sum, pool) => sum + pool.chars.length, 0);
    if (options.length > total) return `同じ文字を使わない設定では、長さは最大${total}文字です。`;
  }
  const hasLetter = pools.some(pool => pool.type === 'upper' || pool.type === 'lower');
  const hasAlnum = pools.some(pool => pool.type !== 'symbol');
  if ((options.start === 'letter' || options.end === 'letter') && !hasLetter) return '先頭・末尾を英字にするには、英大文字か英小文字を選んでください。';
  if ((options.start === 'alnum' || options.end === 'alnum') && !hasAlnum) return '先頭・末尾を英数字にするには、英字か数字を選んでください。';
  return '';
}

function passwordEdgeAllows(rule, type) {
  if (rule === 'letter') return type === 'upper' || type === 'lower';
  if (rule === 'alnum') return type !== 'symbol';
  return true;
}

// どの位置にどの種類の文字を置くかを決める。先頭・末尾の条件を満たせない組み合わせなら null。
function passwordPattern(options, pools) {
  const types = pools.flatMap(pool => Array(pool.min).fill(pool.type));
  const left = pools.map(pool => pool.chars.length - (options.noDuplicate ? pool.min : 0));
  while (types.length < options.length) {
    // 残りは「使える文字全体から1文字選ぶ」のと同じ確率になるよう、文字数の比で種類を選ぶ。
    let pick = passwordRandomInt(left.reduce((sum, size) => sum + size, 0));
    const index = left.findIndex(size => (pick -= size) < 0);
    types.push(pools[index].type);
    if (options.noDuplicate) left[index]--;
  }
  const pattern = passwordShuffle(types);
  const place = (target, from, rule) => {
    const candidates = [];
    for (let i = from; i < pattern.length; i++) if (passwordEdgeAllows(rule, pattern[i])) candidates.push(i);
    if (!candidates.length) return false;
    if (rule === 'any') return true;
    const chosen = candidates[passwordRandomInt(candidates.length)];
    [pattern[target], pattern[chosen]] = [pattern[chosen], pattern[target]];
    return true;
  };
  return place(0, 0, options.start) && place(pattern.length - 1, 1, options.end) ? pattern : null;
}

// abc・321 のように、3文字続けて1つずつ増える（減る）並びかどうか。大文字と小文字は区別しない。
function passwordIsSequence(a, b, c) {
  const text = (a + b + c).toLowerCase();
  if (!/^(?:[a-z]{3}|[0-9]{3})$/.test(text)) return false;
  const step = text.charCodeAt(1) - text.charCodeAt(0);
  return Math.abs(step) === 1 && text.charCodeAt(2) - text.charCodeAt(1) === step;
}

// 決めた種類の並びに、条件を守りながら文字を入れる。行き詰まったら1つ前の文字を選び直す。
function passwordFill(options, pools, pattern) {
  const charsOf = Object.fromEntries(pools.map(pool => [pool.type, pool.chars]));
  const result = [];
  let budget = 3000;
  const step = () => {
    const at = result.length;
    if (at === pattern.length) return true;
    const candidates = [...charsOf[pattern[at]]];
    while (candidates.length) {
      const char = candidates.splice(passwordRandomInt(candidates.length), 1)[0];
      if (options.noDuplicate && result.includes(char)) continue;
      if (options.noRepeat && result[at - 1] === char) continue;
      if (options.noSequence && at > 1 && passwordIsSequence(result[at - 2], result[at - 1], char)) continue;
      if (--budget < 0) return false;
      result.push(char);
      if (step()) return true;
      result.pop();
    }
    return false;
  };
  return step() ? result.join('') : null;
}

function passwordCreate(options) {
  const error = passwordOptionsError(options);
  if (error) throw new Error(error);
  const pools = passwordPools(options);
  for (let attempt = 0; attempt < 100; attempt++) {
    const pattern = passwordPattern(options, pools);
    const password = pattern && passwordFill(options, pools, pattern);
    if (!password) continue;
    if (!options.group) return password;
    const parts = [];
    for (let i = 0; i < password.length; i += options.group) parts.push(password.slice(i, i + options.group));
    return parts.join(options.separator);
  }
  throw new Error('条件をすべて満たす組み合わせが見つかりませんでした。条件を少しゆるめてください。');
}

// 強さの目安（ビット）。総当たりで試す必要がある組み合わせの数を、2の何乗かで表す。
// 種類ごとの最低文字数と「同じ文字を使わない」は計算に含める。並び方の条件は影響が小さいので含めない。
function passwordEntropy(options) {
  let ways = [1, ...Array(options.length).fill(0)];
  for (const pool of passwordPools(options)) {
    const next = Array(options.length + 1).fill(0);
    for (let total = pool.min; total <= options.length; total++) {
      let term = 1; // C(total, used) × この種類の文字の選び方
      for (let used = 0; used <= total; used++) {
        if (used) term *= (total - used + 1) / used * (options.noDuplicate ? Math.max(0, pool.chars.length - used + 1) : pool.chars.length);
        if (used >= pool.min) next[total] += term * ways[total - used];
      }
    }
    ways = next;
  }
  return Math.log2(ways[options.length]);
}

function passwordStrength(bits) {
  if (bits < 50) return ['weak', '弱い'];
  if (bits < 72) return ['fair', 'ふつう'];
  if (bits < 100) return ['good', '強い'];
  return ['great', 'とても強い'];
}
