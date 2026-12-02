// Exact evaluator for make.fun's tiny spreadsheet subset (SPEC v1).
const ERRORS = ['#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#N/A', '#NUM!', '#CIRC!'];
const E = Object.fromEntries(ERRORS.map((c) => [c, { e: c }]));
const isErr = (v) => v !== null && typeof v === 'object' && typeof v.e === 'string';
const fail = (c) => E[c];
const fl = Math.floor;

const TOKEN_RE = /\s*(?:(\d+(?:\.\d+)?)|("(?:[^"]|"")*")|(\$?[A-Z]\$?[1-9]\d{0,2}(?::\$?[A-Z]\$?[1-9]\d{0,2})?)(?![A-Za-z0-9_.(])|([A-Za-z_][A-Za-z0-9_.]*)|(<>|<=|>=|[-+*/^&=<>%(),]))/y;
const at = (s) => [s.charCodeAt(0) - 64, Number(s.slice(1))];

function parse(src) {
  const ts = [];
  let m;
  let i = 0;
  TOKEN_RE.lastIndex = 0;
  while (TOKEN_RE.lastIndex < src.length && (m = TOKEN_RE.exec(src))) ts.push(m);
  const op = (v) => ts[i] !== undefined && ts[i][5] === v;
  const bin = (next, ops) => () => {
    let a = next();
    while (ts[i] !== undefined && ops.includes(ts[i][5])) a = ['b', ts[i++][5], a, next()];
    return a;
  };
  const prim = () => {
    const t = ts[i++];
    if (t === undefined) throw new SyntaxError('unexpected end');
    if (t[1] !== undefined) return ['l', Number(t[1])];
    if (t[2] !== undefined) return ['l', t[2].slice(1, -1).replaceAll('""', '"')];
    if (t[3] !== undefined) {
      const [p, q = p] = t[3].replaceAll('$', '').split(':').map(at);
      if (q === undefined) return ['r', p[0], p[1]];
      return ['g', Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])];
    }
    if (t[4] !== undefined) {
      const w = t[4].toUpperCase();
      if (!op('(')) {
        if (w === 'TRUE') return ['l', true];
        if (w === 'FALSE') return ['l', false];
        return ['n', w];
      }
      i++;
      const args = [];
      if (!op(')')) {
        args.push(cmp());
        while (op(',')) { i++; args.push(cmp()); }
      }
      i++;
      return ['f', w, args];
    }
    if (t[5] === '(') {
      const e = cmp();
      i++;
      return e;
    }
    throw new SyntaxError('unexpected token');
  };
  const un = () => (op('-') || op('+') ? ['u', ts[i++][5], un()] : prim());
  const pct = () => {
    let a = un();
    while (op('%')) { i++; a = ['p', a]; }
    return a;
  };
  const cmp = bin(bin(bin(bin(bin(pct, ['^']), ['*', '/']), ['+', '-']), ['&']), ['=', '<>', '<', '>', '<=', '>=']);
  const tree = cmp();
  if (ts[i] !== undefined) throw new SyntaxError('trailing token');
  return tree;
}

const daysFromCivil = (y, m, d) => {
  y -= m <= 2 ? 1 : 0;
  const era = fl(y / 400);
  const yoe = y - era * 400;
  const doy = fl((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + fl(yoe / 4) - fl(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
};
const civilFromDays = (z) => {
  z += 719468;
  const era = fl(z / 146097);
  const doe = z - era * 146097;
  const yoe = fl((doe - fl(doe / 1460) + fl(doe / 36524) - fl(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + fl(yoe / 4) - fl(yoe / 100));
  const mp = fl((5 * doy + 2) / 153);
  const d = doy - fl((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return [yoe + era * 400 + (m <= 2 ? 1 : 0), m, d];
};
const EPOCH = daysFromCivil(1899, 12, 30);
const SERIAL_MIN = 61;
const SERIAL_MAX = 2958465;

const constantOf = (s) => s.startsWith("'") ? s.slice(1) : s === 'TRUE' ? true : s === 'FALSE' ? false : /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : s;

export function evaluateWorkbook(text) {
  const cells = [];
  const atMap = new Map();
  const keyOf = (c, r) => r * 32 + c;
  for (const line of text.split('\n')) {
    if (line === '') continue;
    const tab = line.indexOf('\t');
    const ref = line.slice(0, tab);
    const content = line.slice(tab + 1);
    const c = ref.charCodeAt(0) - 64;
    const r = Number(ref.slice(1));
    const formula = content.startsWith('=');
    const x = { ref, c, r, content, formula, ast: formula ? parse(content.slice(1)) : null, value: formula ? undefined : constantOf(content) };
    cells.push(x);
    atMap.set(keyOf(c, r), x);
  }

  const formulas = cells.filter((x) => x.formula);
  const deps = new Map();
  const namesOf = (n, singles, rects) => {
    switch (n[0]) {
      case 'r': singles.push([n[1], n[2]]); break;
      case 'g': rects.push([n[1], n[2], n[3], n[4]]); break;
      case 'b': namesOf(n[2], singles, rects); namesOf(n[3], singles, rects); break;
      case 'u': case 'p': namesOf(n[2], singles, rects); break;
      case 'f': for (const a of n[2]) namesOf(a, singles, rects); break;
    }
  };
  for (const f of formulas) {
    const singles = [], rects = [];
    namesOf(f.ast, singles, rects);
    const out = new Set();
    for (const [c, r] of singles) {
      const g = atMap.get(keyOf(c, r));
      if (g !== undefined && g.formula) out.add(g);
    }
    for (const [c1, r1, c2, r2] of rects) {
      for (const g of formulas) if (g.c >= c1 && g.c <= c2 && g.r >= r1 && g.r <= r2) out.add(g);
    }
    deps.set(f, [...out]);
  }
  const circular = new Set();
  {
    let n = 0;
    const index = new Map(), low = new Map(), stack = [], on = new Set();
    const visit = (v) => {
      index.set(v, n); low.set(v, n); n++; stack.push(v); on.add(v);
      for (const w of deps.get(v)) {
        if (!index.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); }
        else if (on.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
      }
      if (low.get(v) === index.get(v)) {
        const comp = [];
        let w;
        do { w = stack.pop(); on.delete(w); comp.push(w); } while (w !== v);
        if (comp.length > 1 || deps.get(v).includes(v)) for (const x of comp) circular.add(x);
      }
    };
    for (const f of formulas) if (!index.has(f)) visit(f);
  }

  const fin = (x) => Number.isFinite(x) ? x : fail('#NUM!');
  const cellValue = (c, r) => {
    const x = atMap.get(keyOf(c, r));
    if (x === undefined) return null;
    if (!x.formula) return x.value;
    if (circular.has(x)) return fail('#CIRC!');
    if (x.value === undefined) x.value = result(ev(x.ast));
    return x.value;
  };
  const result = (v) => v === null ? 0 : v === undefined ? fail('#VALUE!') : v;

  const NUM_TEXT_RE = /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(%?)\s*$/;
  const toNum = (v) => {
    if (typeof v === 'number') return v;
    if (v === null) return 0;
    if (isErr(v)) return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    const m = NUM_TEXT_RE.exec(v);
    if (m === null) return fail('#VALUE!');
    return m[2] === '%' ? Number(m[1]) / 100 : Number(m[1]);
  };
  const numText = (n) => {
    if (n === 0) return '0';
    return String(Number(n.toPrecision(15)));
  };
  const toText = (v) => {
    if (typeof v === 'string') return v;
    if (v === null) return '';
    if (isErr(v)) return v;
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    return numText(v);
  };
  const toBool = (v) => {
    if (typeof v === 'boolean') return v;
    if (isErr(v)) return v;
    if (v === null) return false;
    if (typeof v === 'number') return v !== 0;
    const u = v.toUpperCase();
    if (u === 'TRUE') return true;
    if (u === 'FALSE') return false;
    return fail('#VALUE!');
  };
  const rank = (v) => typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2;
  // Spreadsheet comparisons order numbers before text before booleans.
  const order = (a, b) => {
    if (a === null || b === null) {
      if (a === null && b === null) return 0;
      if (a === null) a = typeof b === 'number' ? 0 : typeof b === 'string' ? '' : false;
      else b = typeof a === 'number' ? 0 : typeof a === 'string' ? '' : false;
    }
    const ra = rank(a), rb = rank(b);
    if (ra !== rb) return ra < rb ? -1 : 1;
    if (ra === 1) {
      const la = a.toLowerCase(), lb = b.toLowerCase();
      return la < lb ? -1 : la > lb ? 1 : 0;
    }
    const x = Number(a), y = Number(b);
    return x < y ? -1 : x > y ? 1 : 0;
  };
  const sameType = (a, b) => a !== null && b !== null && !isErr(a) && !isErr(b) && rank(a) === rank(b);
  const rectOf = (n) => n[0] === 'g' ? n : n[0] === 'r' ? [n[1], n[2], n[1], n[2]] : null;
  const cellsOf = (q) => {
    const out = [];
    for (let r = q[1]; r <= q[3]; r++) for (let c = q[0]; c <= q[2]; c++) out.push(cellValue(c, r));
    return out;
  };
  const numbers = (args) => {
    const out = [];
    for (const a of args) {
      const q = rectOf(a);
      if (q !== null) {
        for (const v of cellsOf(q)) {
          if (isErr(v)) return v;
          if (typeof v === 'number') out.push(v);
        }
      } else {
        const v = toNum(ev(a));
        if (isErr(v)) return v;
        out.push(v);
      }
    }
    return out;
  };
  const lookup = (v, list, t) => {
    let found = -1;
    for (let k = 0; k < list.length; k++) {
      const x = list[k];
      if (!sameType(x, v)) continue;
      const o = order(x, v);
      if (t === 0) { if (o === 0) return k; }
      else if (t === 1 ? o <= 0 : o >= 0) found = k;
      else break;
    }
    return found;
  };
  const whole = (v) => isErr(v) ? v : Math.trunc(v);
  const count = (args, lo, hi) => args.length >= lo && args.length <= hi;

  const FUNCTIONS = {
    SUM: (args) => {
      const xs = numbers(args);
      if (isErr(xs)) return xs;
      let s = 0;
      for (const x of xs) s += x;
      return fin(s);
    },
    AVERAGE: (args) => {
      const xs = numbers(args);
      if (isErr(xs)) return xs;
      if (xs.length === 0) return fail('#DIV/0!');
      let s = 0;
      for (const x of xs) s += x;
      return fin(s / xs.length);
    },
    MIN: (args) => {
      const xs = numbers(args);
      if (isErr(xs)) return xs;
      let m = xs.length === 0 ? 0 : xs[0];
      for (const x of xs) if (x < m) m = x;
      return m;
    },
    MAX: (args) => {
      const xs = numbers(args);
      if (isErr(xs)) return xs;
      let m = xs.length === 0 ? 0 : xs[0];
      for (const x of xs) if (x > m) m = x;
      return m;
    },
    COUNT: (args) => {
      let n = 0;
      for (const a of args) {
        const q = rectOf(a);
        if (q !== null) {
          for (const v of cellsOf(q)) if (typeof v === 'number') n++;
          continue;
        }
        const v = ev(a);
        if (typeof v === 'number') n++;
        else if (typeof v === 'boolean' || (typeof v === 'string' && !isErr(toNum(v)))) n++;
      }
      return n;
    },
    IF: (args) => {
      if (!count(args, 2, 3)) return fail('#VALUE!');
      const c = toBool(ev(args[0]));
      if (isErr(c)) return c;
      if (c) return ev(args[1]);
      return args.length === 3 ? ev(args[2]) : false;
    },
    VLOOKUP: (args) => {
      if (!count(args, 3, 4)) return fail('#VALUE!');
      const v = ev(args[0]);
      if (isErr(v)) return v;
      if (v === null) return fail('#N/A');
      const q = rectOf(args[1]);
      if (q === null) return fail('#VALUE!');
      const col = whole(toNum(ev(args[2])));
      if (isErr(col)) return col;
      const approx = args.length === 4 ? toBool(ev(args[3])) : true;
      if (isErr(approx)) return approx;
      if (col < 1) return fail('#VALUE!');
      if (col > q[2] - q[0] + 1) return fail('#REF!');
      const keys = cellsOf([q[0], q[1], q[0], q[3]]);
      const k = lookup(v, keys, approx ? 1 : 0);
      if (k < 0) return fail('#N/A');
      return cellValue(q[0] + col - 1, q[1] + k);
    },
    INDEX: (args) => {
      if (!count(args, 2, 3)) return fail('#VALUE!');
      const q = rectOf(args[0]);
      if (q === null) return fail('#VALUE!');
      let row = whole(toNum(ev(args[1])));
      if (isErr(row)) return row;
      let col = 1;
      if (args.length === 3) {
        col = whole(toNum(ev(args[2])));
        if (isErr(col)) return col;
      } else if (q[1] === q[3] && q[2] > q[0]) {
        col = row;
        row = 1;
      }
      if (row < 1 || col < 1) return fail('#VALUE!');
      if (row > q[3] - q[1] + 1 || col > q[2] - q[0] + 1) return fail('#REF!');
      return cellValue(q[0] + col - 1, q[1] + row - 1);
    },
    MATCH: (args) => {
      if (!count(args, 2, 3)) return fail('#VALUE!');
      const v = ev(args[0]);
      if (isErr(v)) return v;
      if (v === null) return fail('#N/A');
      const q = rectOf(args[1]);
      if (q === null) return fail('#VALUE!');
      let t = 1;
      if (args.length === 3) {
        t = whole(toNum(ev(args[2])));
        if (isErr(t)) return t;
        t = Math.sign(t);
      }
      if (q[1] !== q[3] && q[0] !== q[2]) return fail('#N/A');
      const k = lookup(v, cellsOf(q), t);
      return k < 0 ? fail('#N/A') : k + 1;
    },
    CONCAT: (args) => {
      let s = '';
      for (const a of args) {
        const q = rectOf(a);
        for (const v of q !== null ? cellsOf(q) : [ev(a)]) {
          const t = toText(v);
          if (isErr(t)) return t;
          s += t;
        }
      }
      return s;
    },
    LEFT: (args) => side(args, true),
    RIGHT: (args) => side(args, false),
    LEN: (args) => {
      if (!count(args, 1, 1)) return fail('#VALUE!');
      const t = toText(ev(args[0]));
      return isErr(t) ? t : t.length;
    },
    DATE: (args) => {
      if (!count(args, 3, 3)) return fail('#VALUE!');
      const p = [];
      for (const a of args) {
        const x = whole(toNum(ev(a)));
        if (isErr(x)) return x;
        p.push(x);
      }
      const [y, m, d] = p;
      if (y < 1900 || y > 9999) return fail('#NUM!');
      const months = y * 12 + (m - 1);
      const yy = fl(months / 12);
      const serial = daysFromCivil(yy, months - yy * 12 + 1, 1) + (d - 1) - EPOCH;
      if (serial < SERIAL_MIN || serial > SERIAL_MAX) return fail('#NUM!');
      return serial;
    },
    YEAR: (args) => part(args, 0),
    MONTH: (args) => part(args, 1),
    DAY: (args) => part(args, 2),
  };
  function side(args, left) {
    if (!count(args, 1, 2)) return fail('#VALUE!');
    const t = toText(ev(args[0]));
    if (isErr(t)) return t;
    const n = args.length === 2 ? whole(toNum(ev(args[1]))) : 1;
    if (isErr(n)) return n;
    if (n < 0) return fail('#VALUE!');
    return left ? t.slice(0, n) : n === 0 ? '' : t.slice(-n);
  }
  function part(args, k) {
    if (!count(args, 1, 1)) return fail('#VALUE!');
    let n = toNum(ev(args[0]));
    if (isErr(n)) return n;
    n = Math.floor(n);
    if (n < SERIAL_MIN || n > SERIAL_MAX) return fail('#NUM!');
    return civilFromDays(n + EPOCH)[k];
  }

  function ev(n) {
    switch (n[0]) {
      case 'l': return n[1];
      case 'r': return cellValue(n[1], n[2]);
      case 'g': return fail('#VALUE!');
      case 'n': return fail('#NAME?');
      case 'u': {
        const v = ev(n[2]);
        if (n[1] === '+') return v;
        const x = toNum(v);
        return isErr(x) ? x : x === 0 ? 0 : -x;
      }
      case 'p': {
        const x = toNum(ev(n[1]));
        return isErr(x) ? x : x / 100;
      }
      case 'f': {
        const f = FUNCTIONS[n[1]];
        return f === undefined || !Object.hasOwn(FUNCTIONS, n[1]) ? fail('#NAME?') : f(n[2]);
      }
      case 'b': return binary(n[1], ev(n[2]), ev(n[3]));
    }
    throw new Error('no node');
  }
  function binary(op, a, b) {
    if (op === '&') {
      const s = toText(a);
      if (isErr(s)) return s;
      const t = toText(b);
      return isErr(t) ? t : s + t;
    }
    if (op === '=' || op === '<>' || op === '<' || op === '>' || op === '<=' || op === '>=') {
      if (isErr(a)) return a;
      if (isErr(b)) return b;
      const o = order(a, b);
      return op === '=' ? o === 0 : op === '<>' ? o !== 0 : op === '<' ? o < 0 : op === '>' ? o > 0 : op === '<=' ? o <= 0 : o >= 0;
    }
    const x = toNum(a);
    if (isErr(x)) return x;
    const y = toNum(b);
    if (isErr(y)) return y;
    if (op === '+') return fin(x + y);
    if (op === '-') return fin(x - y);
    if (op === '*') return fin(x * y);
    if (op === '/') return y === 0 ? fail('#DIV/0!') : fin(x / y);
    if (x === 0 && y === 0) return fail('#NUM!');
    if (x === 0 && y < 0) return fail('#DIV/0!');
    const p = Math.pow(x, y);
    return Number.isNaN(p) ? fail('#NUM!') : fin(p);
  }

  // A value as values.txt writes it.
  // A value as values.txt writes it: a number in JavaScript's shortest form.
  const fmt = (v) => isErr(v) ? v.e : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : typeof v === 'string' ? JSON.stringify(v) : v === null ? '0' : String(v === 0 ? 0 : v);
  return cells.filter((x) => x.formula).map((x) => `${x.ref}\t${fmt(cellValue(x.c, x.r))}\n`).join('');
}