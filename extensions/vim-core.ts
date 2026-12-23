// Pure normal- and visual-mode logic for pi-vim-mode: parse a key sequence, apply it to a text buffer.
// No Pi imports, so it can be unit tested on its own.

export interface Buf { lines: string[]; line: number; col: number }
export interface Register { text: string; linewise: boolean }
/** `arg` is the character after f/t/F/T/r, or the object after i/a (`w`, `"`, `(` ...). */
export interface Cmd { count: number | undefined; op: "d" | "c" | "y" | undefined; key: string; arg?: string }
export type Parsed = { status: "incomplete" } | { status: "invalid" } | { status: "ok"; cmd: Cmd };
export interface Find { key: string; ch: string }
/** The fixed end of a visual selection; the cursor is the other end. */
export interface Visual { kind: "char" | "line"; line: number; col: number }
export interface Ctx { find?: Find; visual?: Visual }
export interface Outcome {
  buf: Buf;
  reg: Register;
  /** Enter insert mode after this command. */
  insert: boolean;
  changed: boolean;
  /** Number of undo steps asked for (the buffer is left alone). */
  undo: number;
  /** True when text was yanked, so the caller can copy `reg` to the system clipboard. */
  yank: boolean;
  find?: Find;
  visual?: Visual;
}
/** A change that `.` can repeat: the command and the text typed in insert mode after it. */
export interface Change { cmd: Cmd; text: string }

const MOTIONS = new Set(["h", "l", "j", "k", "w", "b", "e", "W", "B", "E", "0", "^", "$", "G", "gg", ";", ",", "%"]);
const CHAR_MOTIONS = new Set(["f", "t", "F", "T"]);
const SIMPLE = new Set(["x", "X", "D", "C", "s", "S", "Y", "p", "P", "o", "O", "i", "a", "I", "A", "u", "J", "~", "v", "V", "."]);
const VISUAL_KEYS = new Set(["d", "x", "X", "D", "c", "s", "S", "C", "y", "Y", "p", "P", "~", "u", "U", "J", "o", "v", "V"]);
const PAIRS: Record<string, [string, string]> = {
  "(": ["(", ")"], ")": ["(", ")"], b: ["(", ")"],
  "[": ["[", "]"], "]": ["[", "]"],
  "{": ["{", "}"], "}": ["{", "}"], B: ["{", "}"],
  "<": ["<", ">"], ">": ["<", ">"],
};
const QUOTES = new Set(['"', "'", "`"]);
const isObject = (ch: string) => ch === "w" || ch === "W" || QUOTES.has(ch) || ch in PAIRS;

/**
 * Normal mode: [count] [operator [count]] (motion | operator | text object | simple key).
 * Visual mode: [count] (motion | text object | visual key).
 * A count never starts with 0: that is a motion.
 */
export function parse(keys: string, visual = false): Parsed {
  const m = (visual ? /^([1-9]\d*)?()()(.*)$/s : /^([1-9]\d*)?([dcy])?([1-9]\d*)?(.*)$/s).exec(keys);
  if (!m) return { status: "invalid" };
  const c1 = m[1] || undefined;
  const op = (m[2] || undefined) as Cmd["op"];
  const c3 = m[3] || undefined;
  const rest = [...m[4]!];
  if (rest.length === 0) return { status: "incomplete" };
  const count = c1 || c3 ? Number(c1 ?? 1) * Number(c3 ?? 1) : undefined;
  const key = rest[0]!;
  const ok = (k: string, arg?: string): Parsed => ({ status: "ok", cmd: arg === undefined ? { count, op, key: k } : { count, op, key: k, arg } });

  const takesChar = CHAR_MOTIONS.has(key) || (key === "r" && !op);
  const takesObject = (key === "i" || key === "a") && (op !== undefined || visual);
  if (takesChar || takesObject) {
    if (rest.length === 1) return { status: "incomplete" };
    if (rest.length > 2 || (takesObject && !isObject(rest[1]!))) return { status: "invalid" };
    return ok(key, rest[1]);
  }
  const s = rest.join("");
  if (s === "g") return { status: "incomplete" };
  if (MOTIONS.has(s)) return ok(s);
  if (visual) return VISUAL_KEYS.has(s) ? ok(s) : { status: "invalid" };
  if (op) return s === op ? ok(s) : { status: "invalid" };
  return SIMPLE.has(s) ? ok(s) : { status: "invalid" };
}

// 0 = blank (and line breaks), 1 = word character, 2 = punctuation. A WORD (big) is anything non-blank.
function cls(ch: string | undefined, big = false): 0 | 1 | 2 {
  if (ch === undefined || /\s/.test(ch)) return 0;
  return big || /[\p{L}\p{N}_]/u.test(ch) ? 1 : 2;
}

function firstNonBlank(s: string): number {
  const i = s.search(/\S/);
  return i < 0 ? s.length : i;
}

function toOffset(lines: string[], line: number, col: number): number {
  let o = 0;
  for (let i = 0; i < line; i++) o += lines[i]!.length + 1;
  return o + col;
}

function fromOffset(lines: string[], offset: number): { line: number; col: number } {
  let o = Math.max(0, offset);
  for (let i = 0; i < lines.length; i++) {
    if (o <= lines[i]!.length) return { line: i, col: o };
    o -= lines[i]!.length + 1;
  }
  const last = lines.length - 1;
  return { line: last, col: lines[last]!.length };
}

function wordForward(t: string, start: number, big: boolean): number {
  let o = start;
  const n = t.length;
  if (o >= n) return n;
  const c = cls(t[o], big);
  if (c !== 0) while (o < n && cls(t[o], big) === c) o++;
  while (o < n && cls(t[o], big) === 0) {
    // an empty line is a stop of its own
    if (t[o] === "\n" && t[o + 1] === "\n") return o + 1;
    o++;
  }
  return o;
}

function wordBackward(t: string, start: number, big: boolean): number {
  let o = start;
  if (o <= 0) return 0;
  o--;
  while (o > 0 && cls(t[o], big) === 0) o--;
  const c = cls(t[o], big);
  if (c === 0) return 0;
  while (o > 0 && cls(t[o - 1], big) === c) o--;
  return o;
}

function wordEnd(t: string, start: number, big: boolean): number {
  const n = t.length;
  let o = start + 1;
  while (o < n && cls(t[o], big) === 0) o++;
  if (o >= n) return Math.max(n - 1, 0);
  const c = cls(t[o], big);
  while (o + 1 < n && cls(t[o + 1], big) === c) o++;
  return o;
}

/** Offset of the bracket matching the one at `at`, or -1. */
function matchBracket(t: string, at: number): number {
  const ch = t[at]!;
  const opens = "([{<";
  const closes = ")]}>";
  const forward = opens.includes(ch);
  const other = forward ? closes[opens.indexOf(ch)]! : opens[closes.indexOf(ch)]!;
  let depth = 0;
  for (let i = at + (forward ? 1 : -1); i >= 0 && i < t.length; i += forward ? 1 : -1) {
    if (t[i] === ch) depth++;
    else if (t[i] === other) {
      if (depth === 0) return i;
      depth--;
    }
  }
  return -1;
}

/** The n-th `ch` on the line after (or before) `col`, or -1. */
function findChar(line: string, col: number, ch: string, n: number, forward: boolean): number {
  let i = col;
  for (let k = 0; k < n; k++) {
    i = forward ? line.indexOf(ch, i + 1) : i <= 0 ? -1 : line.lastIndexOf(ch, i - 1);
    if (i < 0) return -1;
  }
  return i;
}

interface Target { line: number; col: number; linewise: boolean; inclusive: boolean }

function motion(buf: Buf, cmd: Cmd, ctx: Ctx): Target | null {
  const { lines } = buf;
  const { key, count } = cmd;
  const last = lines.length - 1;
  const n = count ?? 1;
  const cur = lines[buf.line] ?? "";
  const at = (line: number, col: number, linewise = false, inclusive = false): Target => ({ line, col, linewise, inclusive });
  const viaOffset = (fn: (t: string, o: number, big: boolean) => number, big: boolean, inclusive = false): Target => {
    const t = lines.join("\n");
    let o = toOffset(lines, buf.line, buf.col);
    for (let i = 0; i < n; i++) o = fn(t, o, big);
    const p = fromOffset(lines, o);
    return at(p.line, p.col, false, inclusive);
  };
  // f/t/F/T, and their repeats. A repeated t or T steps over the character it is already next to.
  const find = (k: string, ch: string, repeat: boolean): Target | null => {
    const forward = k === "f" || k === "t";
    const till = k === "t" || k === "T";
    const from = repeat && till ? buf.col + (forward ? 1 : -1) : buf.col;
    const i = findChar(cur, from, ch, n, forward);
    if (i < 0) return null;
    return at(buf.line, till ? i + (forward ? -1 : 1) : i, false, forward);
  };
  switch (key) {
    case "h": return at(buf.line, Math.max(0, buf.col - n));
    case "l": return at(buf.line, Math.min(cur.length, buf.col + n));
    case "0": return at(buf.line, 0);
    case "^": return at(buf.line, firstNonBlank(cur));
    case "$": {
      const line = Math.min(last, buf.line + n - 1);
      return at(line, lines[line]!.length);
    }
    case "j": {
      const line = Math.min(last, buf.line + n);
      return at(line, Math.min(buf.col, lines[line]!.length), true);
    }
    case "k": {
      const line = Math.max(0, buf.line - n);
      return at(line, Math.min(buf.col, lines[line]!.length), true);
    }
    case "G": {
      const line = count === undefined ? last : Math.min(last, count - 1);
      return at(line, firstNonBlank(lines[line]!), true);
    }
    case "gg": {
      const line = count === undefined ? 0 : Math.min(last, count - 1);
      return at(line, firstNonBlank(lines[line]!), true);
    }
    case "w": return viaOffset(wordForward, false);
    case "b": return viaOffset(wordBackward, false);
    case "e": return viaOffset(wordEnd, false, true);
    case "W": return viaOffset(wordForward, true);
    case "B": return viaOffset(wordBackward, true);
    case "E": return viaOffset(wordEnd, true, true);
    case "f": case "t": case "F": case "T":
      return cmd.arg === undefined ? null : find(key, cmd.arg, false);
    case ";":
      return ctx.find ? find(ctx.find.key, ctx.find.ch, true) : null;
    case ",": {
      if (!ctx.find) return null;
      const k = ctx.find.key;
      const flipped = k === k.toLowerCase() ? k.toUpperCase() : k.toLowerCase();
      return find(flipped, ctx.find.ch, true);
    }
    case "%": {
      let i = buf.col;
      while (i < cur.length && !"()[]{}".includes(cur[i]!)) i++;
      if (i >= cur.length) return null;
      const t = lines.join("\n");
      const o = matchBracket(t, toOffset(lines, buf.line, i));
      if (o < 0) return null;
      const p = fromOffset(lines, o);
      return at(p.line, p.col, false, true);
    }
  }
  return null;
}

/** Offsets [from, to) of a text object around the cursor, or null when there is none. */
function textObject(buf: Buf, kind: string, ch: string): { from: number; to: number } | null {
  const { lines } = buf;
  const cur = lines[buf.line] ?? "";
  const base = toOffset(lines, buf.line, 0);
  const inner = kind === "i";

  if (ch === "w" || ch === "W") {
    if (cur.length === 0) return null;
    const big = ch === "W";
    const col = Math.min(buf.col, cur.length - 1);
    const c = cls(cur[col], big);
    let s = col;
    let e = col + 1;
    while (s > 0 && cls(cur[s - 1], big) === c) s--;
    while (e < cur.length && cls(cur[e], big) === c) e++;
    if (!inner) {
      if (c === 0) {
        // on blanks: the blanks and the word after them
        const c2 = cls(cur[e], big);
        while (e < cur.length && cls(cur[e], big) === c2) e++;
      } else {
        // the word and the blanks after it, or before it when none follow
        const e0 = e;
        while (e < cur.length && cls(cur[e], big) === 0) e++;
        if (e === e0) while (s > 0 && cls(cur[s - 1], big) === 0) s--;
      }
    }
    return { from: base + s, to: base + e };
  }

  if (QUOTES.has(ch)) {
    const idx: number[] = [];
    for (let i = 0; i < cur.length; i++) if (cur[i] === ch && cur[i - 1] !== "\\") idx.push(i);
    // Quotes pair up from the start of the line; take the pair the cursor is in, or the next one.
    for (let i = 0; i + 1 < idx.length; i += 2) {
      const s = idx[i]!;
      const e = idx[i + 1]!;
      if (buf.col > e) continue;
      if (inner) return { from: base + s + 1, to: base + e };
      let from = s;
      let to = e + 1;
      while (to < cur.length && /\s/.test(cur[to]!)) to++;
      if (to === e + 1) while (from > 0 && /\s/.test(cur[from - 1]!)) from--;
      return { from: base + from, to: base + to };
    }
    return null;
  }

  const pair = PAIRS[ch];
  if (!pair) return null;
  const [open, close] = pair;
  const t = lines.join("\n");
  const here = toOffset(lines, buf.line, buf.col);
  let s = -1;
  if (t[here] === open) s = here;
  else {
    let depth = 0;
    for (let i = here - 1; i >= 0; i--) {
      if (t[i] === close) depth++;
      else if (t[i] === open) {
        if (depth === 0) { s = i; break; }
        depth--;
      }
    }
  }
  if (s < 0) return null;
  let e = -1;
  let depth = 0;
  for (let i = s + 1; i < t.length; i++) {
    if (t[i] === open) depth++;
    else if (t[i] === close) {
      if (depth === 0) { e = i; break; }
      depth--;
    }
  }
  if (e < 0) return null;
  return inner ? { from: s + 1, to: e } : { from: s, to: e + 1 };
}

const toggleCase = (s: string) => [...s].map((ch) => (ch === ch.toUpperCase() ? ch.toLowerCase() : ch.toUpperCase())).join("");

/** Join `times` following lines onto line `l1`, vim style: one space between, leading blanks dropped. */
function joinLines(lines: string[], l1: number, times: number): { lines: string[]; col: number; changed: boolean } {
  const next = lines.slice();
  let col = 0;
  let changed = false;
  for (let i = 0; i < times && l1 + 1 < next.length; i++) {
    const a = next[l1]!;
    const b = next[l1 + 1]!.replace(/^\s+/, "");
    const sep = a === "" || /\s$/.test(a) || b === "" || b.startsWith(")") ? "" : " ";
    col = a.length;
    next.splice(l1, 2, a + sep + b);
    changed = true;
  }
  return { lines: next, col, changed };
}

/**
 * Apply one parsed command. With `ctx.visual` set the command is read as a visual-mode command
 * over the selection between `ctx.visual` and the cursor. Never mutates its inputs.
 */
export function exec(buf: Buf, reg: Register, cmd: Cmd, ctx: Ctx = {}): Outcome {
  const out = run(buf, reg, cmd, ctx);
  if (out.insert) return out;
  // Outside insert mode the cursor sits on a character, never after the last one.
  const b = out.buf;
  const line = Math.max(0, Math.min(b.line, b.lines.length - 1));
  const col = Math.max(0, Math.min(b.col, (b.lines[line] ?? "").length - 1));
  return line === b.line && col === b.col ? out : { ...out, buf: { lines: b.lines, line, col } };
}

function run(buf: Buf, reg: Register, cmd: Cmd, ctx: Ctx): Outcome {
  const lines = buf.lines;
  const last = lines.length - 1;
  const cur = lines[buf.line] ?? "";
  const n = cmd.count ?? 1;
  const find: Find | undefined = CHAR_MOTIONS.has(cmd.key) && cmd.arg !== undefined ? { key: cmd.key, ch: cmd.arg } : ctx.find;
  const base = { reg, insert: false, changed: false, undo: 0, yank: false, find, visual: undefined as Visual | undefined };
  const same = (b: Partial<Buf> = {}, extra: Partial<Outcome> = {}): Outcome => ({ ...base, buf: { lines, line: buf.line, col: buf.col, ...b }, ...extra });
  const withLines = (next: string[], line: number, col: number, extra: Partial<Outcome> = {}): Outcome => ({ ...base, buf: { lines: next, line, col }, changed: true, ...extra });
  const withText = (t: string, offset: number, extra: Partial<Outcome> = {}): Outcome => {
    const next = t.split("\n");
    const p = fromOffset(next, offset);
    return withLines(next, p.line, p.col, extra);
  };

  // Characterwise delete/change/yank of [from, to) in the joined text.
  const charwise = (op: "d" | "c" | "y", from: number, to: number): Outcome => {
    const t = lines.join("\n");
    const a = Math.max(0, Math.min(from, to));
    const b = Math.min(t.length, Math.max(from, to));
    const text = t.slice(a, b);
    const r: Register = { text, linewise: false };
    if (op === "y") {
      const p = fromOffset(lines, a);
      return same({ line: p.line, col: p.col }, { reg: r, yank: true });
    }
    if (!text && op === "d") return same();
    return withText(t.slice(0, a) + t.slice(b), a, { reg: r, insert: op === "c", changed: text !== "" });
  };

  const linewise = (op: "d" | "c" | "y", l1: number, l2: number): Outcome => {
    const r: Register = { text: lines.slice(l1, l2 + 1).join("\n"), linewise: true };
    if (op === "y") return same({}, { reg: r, yank: true });
    if (op === "c") {
      const next = [...lines.slice(0, l1), "", ...lines.slice(l2 + 1)];
      return withLines(next, l1, 0, { reg: r, insert: true });
    }
    let next = [...lines.slice(0, l1), ...lines.slice(l2 + 1)];
    if (next.length === 0) next = [""];
    const line = Math.min(l1, next.length - 1);
    return withLines(next, line, firstNonBlank(next[line]!), { reg: r });
  };

  if (ctx.visual) return visual(ctx.visual);

  const operate = (op: "d" | "c" | "y", key: string, count: number | undefined): Outcome => {
    if (key === op) return linewise(op, buf.line, Math.min(last, buf.line + (count ?? 1) - 1));
    if (key === "i" || key === "a") {
      const r = cmd.arg === undefined ? null : textObject(buf, key, cmd.arg);
      return r ? charwise(op, r.from, r.to) : same();
    }
    const here = toOffset(lines, buf.line, buf.col);
    // cw on a word changes to the end of that word, as in vim, leaving the blank after it.
    if ((key === "w" || key === "W") && op === "c" && cls(cur[buf.col]) !== 0) {
      const big = key === "W";
      const t = lines.join("\n");
      const c = cls(t[here], big);
      let o = here;
      while (o + 1 < t.length && cls(t[o + 1], big) === c) o++;
      for (let i = 1; i < (count ?? 1); i++) o = wordEnd(t, o, big);
      return charwise(op, here, o + 1);
    }
    const m = motion(buf, { count, op: undefined, key, arg: cmd.arg }, ctx);
    if (!m) return same();
    if (m.linewise) return linewise(op, Math.min(buf.line, m.line), Math.max(buf.line, m.line));
    // dw never joins lines: it stops at the end of the current one.
    if ((key === "w" || key === "W") && m.line > buf.line) return charwise(op, here, toOffset(lines, buf.line, cur.length));
    const there = toOffset(lines, m.line, m.col);
    return charwise(op, Math.min(here, there), Math.max(here, there) + (m.inclusive ? 1 : 0));
  };

  if (cmd.op) return operate(cmd.op, cmd.key, cmd.count);

  if (MOTIONS.has(cmd.key) || CHAR_MOTIONS.has(cmd.key)) {
    const m = motion(buf, cmd, ctx);
    return m ? same({ line: m.line, col: m.col }) : same();
  }

  switch (cmd.key) {
    case "x": {
      const text = cur.slice(buf.col, buf.col + n);
      if (!text) return same();
      const next = lines.slice();
      next[buf.line] = cur.slice(0, buf.col) + cur.slice(buf.col + n);
      return withLines(next, buf.line, buf.col, { reg: { text, linewise: false } });
    }
    case "X": {
      const from = Math.max(0, buf.col - n);
      const text = cur.slice(from, buf.col);
      if (!text) return same();
      const next = lines.slice();
      next[buf.line] = cur.slice(0, from) + cur.slice(buf.col);
      return withLines(next, buf.line, from, { reg: { text, linewise: false } });
    }
    case "D": return operate("d", "$", cmd.count);
    case "C": return { ...operate("c", "$", cmd.count), insert: true };
    case "s": return { ...operate("c", "l", cmd.count), insert: true };
    case "S": return operate("c", "c", cmd.count);
    case "Y": return operate("y", "y", cmd.count);
    case "p":
    case "P": {
      if (!reg.text) return same();
      if (reg.linewise) {
        const block = reg.text.split("\n");
        const ins: string[] = [];
        for (let i = 0; i < n; i++) ins.push(...block);
        const at = cmd.key === "p" ? buf.line + 1 : buf.line;
        const next = [...lines.slice(0, at), ...ins, ...lines.slice(at)];
        return withLines(next, at, firstNonBlank(next[at]!));
      }
      const s = reg.text.repeat(n);
      const t = lines.join("\n");
      const col = cmd.key === "p" ? Math.min(cur.length, buf.col + 1) : buf.col;
      const o = toOffset(lines, buf.line, col);
      return withText(t.slice(0, o) + s + t.slice(o), Math.max(o, o + s.length - 1));
    }
    case "o": {
      const next = [...lines.slice(0, buf.line + 1), "", ...lines.slice(buf.line + 1)];
      return withLines(next, buf.line + 1, 0, { insert: true });
    }
    case "O": {
      const next = [...lines.slice(0, buf.line), "", ...lines.slice(buf.line)];
      return withLines(next, buf.line, 0, { insert: true });
    }
    case "i": return same({}, { insert: true });
    case "a": return same({ col: Math.min(cur.length, buf.col + 1) }, { insert: true });
    case "I": return same({ col: firstNonBlank(cur) }, { insert: true });
    case "A": return same({ col: cur.length }, { insert: true });
    case "u": return same({}, { undo: n });
    case "r": {
      if (cmd.arg === undefined || buf.col + n > cur.length) return same();
      const next = lines.slice();
      next[buf.line] = cur.slice(0, buf.col) + cmd.arg.repeat(n) + cur.slice(buf.col + n);
      return withLines(next, buf.line, buf.col + n - 1);
    }
    case "~": {
      const text = cur.slice(buf.col, buf.col + n);
      if (!text) return same();
      const next = lines.slice();
      next[buf.line] = cur.slice(0, buf.col) + toggleCase(text) + cur.slice(buf.col + n);
      return withLines(next, buf.line, buf.col + text.length);
    }
    case "J": {
      const j = joinLines(lines, buf.line, Math.max(1, n - 1));
      return j.changed ? withLines(j.lines, buf.line, j.col) : same();
    }
    case "v": return same({}, { visual: { kind: "char", line: buf.line, col: buf.col } });
    case "V": return same({}, { visual: { kind: "line", line: buf.line, col: buf.col } });
  }
  return same();

  function visual(v: Visual): Outcome {
    const anchorLine = Math.max(0, Math.min(v.line, last));
    const anchor = { line: anchorLine, col: Math.max(0, Math.min(v.col, lines[anchorLine]!.length)) };
    const l1 = Math.min(anchor.line, buf.line);
    const l2 = Math.max(anchor.line, buf.line);
    const t = lines.join("\n");
    const oa = toOffset(lines, anchor.line, anchor.col);
    const oc = toOffset(lines, buf.line, buf.col);
    // The selection as offsets [from, to): both ends included, or whole lines.
    const from = v.kind === "line" ? toOffset(lines, l1, 0) : Math.min(oa, oc);
    const to = v.kind === "line" ? toOffset(lines, l2, lines[l2]!.length) : Math.min(t.length, Math.max(oa, oc) + 1);
    const keep = (b: Partial<Buf> = {}, vis: Visual = { kind: v.kind, ...anchor }): Outcome => same(b, { visual: vis });
    const act = (op: "d" | "c" | "y", asLines = v.kind === "line"): Outcome => {
      if (!asLines) return charwise(op, from, to);
      const r = linewise(op, l1, l2);
      return op === "y" ? { ...r, buf: { lines, line: l1, col: 0 } } : r;
    };
    const mapText = (fn: (s: string) => string): Outcome => {
      const s = fn(t.slice(from, to));
      return s === t.slice(from, to) ? same(fromOffset(lines, from)) : withText(t.slice(0, from) + s + t.slice(to), from);
    };

    if (cmd.key === "i" || cmd.key === "a") {
      const r = cmd.arg === undefined ? null : textObject(buf, cmd.key, cmd.arg);
      if (!r || r.to <= r.from) return keep();
      return keep(fromOffset(lines, r.to - 1), { kind: "char", ...fromOffset(lines, r.from) });
    }
    if (MOTIONS.has(cmd.key) || CHAR_MOTIONS.has(cmd.key)) {
      const m = motion(buf, cmd, ctx);
      return m ? keep({ line: m.line, col: m.col }) : keep();
    }
    switch (cmd.key) {
      case "o": return keep(anchor, { kind: v.kind, line: buf.line, col: buf.col });
      case "v": return v.kind === "char" ? same() : keep({}, { kind: "char", ...anchor });
      case "V": return v.kind === "line" ? same() : keep({}, { kind: "line", ...anchor });
      case "d": case "x": return act("d");
      case "X": case "D": return act("d", true);
      case "c": case "s": return act("c");
      case "S": case "C": return act("c", true);
      case "y": return act("y");
      case "Y": return act("y", true);
      case "~": return mapText(toggleCase);
      case "u": return mapText((s) => s.toLowerCase());
      case "U": return mapText((s) => s.toUpperCase());
      case "r": return cmd.arg === undefined ? keep() : mapText((s) => s.replace(/[^\n]/gu, cmd.arg!));
      case "J": {
        const j = joinLines(lines, l1, Math.max(1, l2 - l1));
        return j.changed ? withLines(j.lines, l1, j.col) : same();
      }
      case "p":
      case "P": {
        if (!reg.text) return same();
        const replaced: Register = { text: v.kind === "line" ? lines.slice(l1, l2 + 1).join("\n") : t.slice(from, to), linewise: v.kind === "line" };
        let s = reg.linewise ? Array.from({ length: n }, () => reg.text).join("\n") : reg.text.repeat(n);
        // Whole lines put into the middle of a line go on lines of their own.
        if (reg.linewise && v.kind === "char") s = `\n${s}\n`;
        const at = reg.linewise && v.kind === "char" ? from + 1 : reg.linewise ? from : Math.max(from, from + s.length - 1);
        return withText(t.slice(0, from) + s + t.slice(to), at, { reg: cmd.key === "p" ? replaced : reg });
      }
    }
    return keep();
  }
}

/** `.`: run a recorded change again, typing its inserted text back in. A count replaces the recorded one. */
export function repeat(buf: Buf, reg: Register, change: Change, count: number | undefined, ctx: Ctx = {}): Outcome {
  const cmd = count === undefined ? change.cmd : { ...change.cmd, count };
  const out = exec(buf, reg, cmd, { find: ctx.find });
  if (!out.insert) return out;
  const b = out.buf;
  const t = b.lines.join("\n");
  const o = toOffset(b.lines, b.line, b.col);
  const next = (t.slice(0, o) + change.text + t.slice(o)).split("\n");
  // Leaving insert mode steps the cursor back one, but not off the line.
  const p = fromOffset(next, o + change.text.length);
  return { ...out, buf: { lines: next, line: p.line, col: Math.max(0, p.col - 1) }, insert: false, changed: out.changed || change.text !== "" };
}

/** The text typed during an insert that began at `offset` in `before`, or "" when the edit was not a plain insertion there. */
export function typed(before: string, offset: number, after: string): string {
  const prefix = before.slice(0, offset);
  const suffix = before.slice(offset);
  if (after.length < before.length || !after.startsWith(prefix) || !after.endsWith(suffix)) return "";
  return after.slice(offset, after.length - suffix.length);
}
