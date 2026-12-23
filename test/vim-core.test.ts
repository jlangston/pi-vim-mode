import { test, expect, describe } from "bun:test";
import { parse, exec, repeat, typed, type Buf, type Ctx, type Register } from "../extensions/vim-core";

const B = (text: string, line = 0, col = 0): Buf => ({ lines: text.split("\n"), line, col });
const NOREG: Register = { text: "", linewise: false };
function run(buf: Buf, keys: string, reg: Register = NOREG, ctx: Ctx = {}) {
  const p = parse(keys, ctx.visual !== undefined);
  if (p.status !== "ok") throw new Error(`${keys}: ${p.status}`);
  const r = exec(buf, reg, p.cmd, ctx);
  return { text: r.buf.lines.join("\n"), line: r.buf.line, col: r.buf.col, reg: r.reg, insert: r.insert, changed: r.changed, undo: r.undo, yank: r.yank, find: r.find, visual: r.visual };
}
/** Type several commands in a row, carrying the buffer, register, last find and visual state along. */
function type(buf: Buf, cmds: string[], reg: Register = NOREG) {
  let r = { text: buf.lines.join("\n"), line: buf.line, col: buf.col, reg, insert: false, changed: false, undo: 0, yank: false, find: undefined, visual: undefined } as ReturnType<typeof run>;
  for (const c of cmds) r = run({ lines: r.text.split("\n"), line: r.line, col: r.col }, c, r.reg, { find: r.find, visual: r.visual });
  return r;
}

describe("parse", () => {
  test("incomplete sequences wait", () => {
    for (const k of ["d", "c", "y", "g", "3", "12", "d2", "dg", "2d3"]) expect(parse(k).status).toBe("incomplete");
  });
  test("invalid sequences are rejected", () => {
    for (const k of ["z", "dz", "gx", "dgx", "yp", "Q"]) expect(parse(k).status).toBe("invalid");
  });
  test("0 is a motion, not a count", () => {
    expect(parse("0")).toEqual({ status: "ok", cmd: { count: undefined, op: undefined, key: "0" } });
    expect(parse("10j")).toEqual({ status: "ok", cmd: { count: 10, op: undefined, key: "j" } });
    expect(parse("d0")).toEqual({ status: "ok", cmd: { count: undefined, op: "d", key: "0" } });
  });
  test("counts before and after the operator multiply", () => {
    expect(parse("2d3w")).toEqual({ status: "ok", cmd: { count: 6, op: "d", key: "w" } });
    expect(parse("3dd")).toEqual({ status: "ok", cmd: { count: 3, op: "d", key: "d" } });
  });
});

describe("motions", () => {
  test("h l stay on the line", () => {
    expect(run(B("abc", 0, 1), "h").col).toBe(0);
    expect(run(B("abc", 0, 0), "5h").col).toBe(0);
    expect(run(B("abc", 0, 1), "5l").col).toBe(2);
  });
  test("j k keep the column where they can", () => {
    expect(run(B("abcdef\nab\nabcdef", 0, 4), "j")).toMatchObject({ line: 1, col: 1 });
    expect(run(B("a\nb\nc\nd", 0, 0), "2j").line).toBe(2);
    expect(run(B("a\nb\nc\nd", 3, 0), "9k").line).toBe(0);
  });
  test("0 ^ $", () => {
    expect(run(B("  abc", 0, 4), "0").col).toBe(0);
    expect(run(B("  abc", 0, 4), "^").col).toBe(2);
    expect(run(B("  abc", 0, 0), "$").col).toBe(4);
  });
  test("gg G and counted G", () => {
    expect(run(B("a\nb\nc", 2, 0), "gg").line).toBe(0);
    expect(run(B("a\nb\nc", 0, 0), "G").line).toBe(2);
    expect(run(B("a\nb\nc", 0, 0), "2G").line).toBe(1);
    expect(run(B("a\nb\nc", 0, 0), "9G").line).toBe(2);
  });
  test("w b e", () => {
    expect(run(B("foo bar.baz", 0, 0), "w").col).toBe(4);
    expect(run(B("foo bar.baz", 0, 4), "w").col).toBe(7);
    expect(run(B("foo bar.baz", 0, 0), "3w").col).toBe(8);
    expect(run(B("foo\n  bar", 0, 1), "w")).toMatchObject({ line: 1, col: 2 });
    expect(run(B("foo bar", 0, 5), "b").col).toBe(4);
    expect(run(B("foo bar", 0, 4), "b").col).toBe(0);
    expect(run(B("foo\nbar", 1, 0), "b")).toMatchObject({ line: 0, col: 0 });
    expect(run(B("foo bar", 0, 0), "e").col).toBe(2);
    expect(run(B("foo bar", 0, 2), "e").col).toBe(6);
    expect(run(B("foo", 0, 0), "9w").col).toBe(2);
  });
  test("motions do not change text", () => expect(run(B("foo bar"), "w").changed).toBe(false));
});

describe("delete, change, yank", () => {
  test("x and counted x", () => {
    expect(run(B("abcd", 0, 1), "x")).toMatchObject({ text: "acd", col: 1, changed: true, reg: { text: "b", linewise: false } });
    expect(run(B("abcd", 0, 1), "9x").text).toBe("a");
    expect(run(B("abc", 0, 3), "x").changed).toBe(false);
  });
  test("dw stops at the end of the line", () => {
    expect(run(B("foo bar baz", 0, 0), "dw")).toMatchObject({ text: "bar baz", col: 0, reg: { text: "foo ", linewise: false } });
    expect(run(B("foo bar baz", 0, 0), "d2w").text).toBe("baz");
    expect(run(B("foo\nbar", 0, 0), "dw").text).toBe("\nbar");
  });
  test("de db d$ d0 d^ D", () => {
    expect(run(B("foo bar", 0, 0), "de").text).toBe(" bar");
    expect(run(B("foo bar", 0, 4), "db")).toMatchObject({ text: "bar", col: 0 });
    expect(run(B("foo bar", 0, 3), "d$").text).toBe("foo");
    expect(run(B("foo bar", 0, 3), "D")).toMatchObject({ text: "foo", col: 2 });
    expect(run(B("foo bar", 0, 4), "d0")).toMatchObject({ text: "bar", col: 0 });
    expect(run(B("  foo", 0, 4), "d^")).toMatchObject({ text: "  o", col: 2 });
  });
  test("cw changes to the end of the word and enters insert", () => {
    expect(run(B("foo bar", 0, 0), "cw")).toMatchObject({ text: " bar", col: 0, insert: true });
    expect(run(B("foo bar", 0, 3), "cw")).toMatchObject({ text: "foobar", insert: true });
    expect(run(B("a, b", 0, 1), "cw")).toMatchObject({ text: "a b", col: 1, insert: true });
    expect(run(B("foo bar", 0, 2), "cw").text).toBe("fo bar");
    expect(run(B("foo bar baz", 0, 0), "c2w").text).toBe(" baz");
    expect(run(B("foo\nbar", 0, 2), "cw").text).toBe("fo\nbar");
  });
  test("C changes to the end of the line", () => expect(run(B("foo bar", 0, 4), "C")).toMatchObject({ text: "foo ", col: 4, insert: true }));
  test("dd, counted dd, and deleting everything", () => {
    expect(run(B("a\nb\nc", 1, 0), "dd")).toMatchObject({ text: "a\nc", line: 1, reg: { text: "b", linewise: true } });
    expect(run(B("a\nb\nc", 0, 0), "2dd")).toMatchObject({ text: "c", line: 0 });
    expect(run(B("a\nb\nc", 2, 0), "dd")).toMatchObject({ text: "a\nb", line: 1 });
    expect(run(B("only", 0, 2), "dd")).toMatchObject({ text: "", line: 0, col: 0 });
    expect(run(B("a\nb", 0, 0), "9dd").text).toBe("");
  });
  test("cc empties the line and enters insert", () =>
    expect(run(B("a\nfoo\nc", 1, 2), "cc")).toMatchObject({ text: "a\n\nc", line: 1, col: 0, insert: true, reg: { text: "foo", linewise: true } }));
  test("dj dk dG dgg are linewise", () => {
    expect(run(B("a\nb\nc\nd", 1, 0), "dj").text).toBe("a\nd");
    expect(run(B("a\nb\nc\nd", 2, 0), "dk").text).toBe("a\nd");
    expect(run(B("a\nb\nc\nd", 1, 0), "dG").text).toBe("a");
    expect(run(B("a\nb\nc\nd", 2, 0), "dgg").text).toBe("d");
  });
  test("yy and yw leave the text alone", () => {
    expect(run(B("a\nb", 1, 0), "yy")).toMatchObject({ text: "a\nb", changed: false, reg: { text: "b", linewise: true } });
    expect(run(B("a\nb\nc", 0, 0), "2yy").reg).toEqual({ text: "a\nb", linewise: true });
    expect(run(B("foo bar", 0, 0), "yw")).toMatchObject({ text: "foo bar", col: 0, reg: { text: "foo ", linewise: false } });
  });
});

describe("put", () => {
  test("characterwise p goes after the cursor, P before", () => {
    expect(run(B("ac", 0, 0), "p", { text: "b", linewise: false }).text).toBe("abc");
    expect(run(B("ac", 0, 1), "P", { text: "b", linewise: false }).text).toBe("abc");
    expect(run(B("", 0, 0), "p", { text: "x", linewise: false }).text).toBe("x");
    expect(run(B("ab", 0, 1), "3p", { text: "-", linewise: false }).text).toBe("ab---");
  });
  test("linewise p goes below, P above", () => {
    expect(run(B("a\nc", 0, 0), "p", { text: "b", linewise: true })).toMatchObject({ text: "a\nb\nc", line: 1, col: 0 });
    expect(run(B("b\nc", 0, 0), "P", { text: "a", linewise: true })).toMatchObject({ text: "a\nb\nc", line: 0 });
    expect(run(B("a", 0, 0), "2p", { text: "x\ny", linewise: true }).text).toBe("a\nx\ny\nx\ny");
  });
  test("an empty register does nothing", () => expect(run(B("a"), "p").changed).toBe(false));
  test("dd then p moves a line down", () => {
    const d = run(B("a\nb\nc", 0, 0), "dd");
    expect(run({ lines: d.text.split("\n"), line: d.line, col: d.col }, "p", d.reg).text).toBe("b\na\nc");
  });
});

describe("insert entry points", () => {
  test("i a I A", () => {
    expect(run(B("abc", 0, 1), "i")).toMatchObject({ col: 1, insert: true, changed: false });
    expect(run(B("abc", 0, 1), "a")).toMatchObject({ col: 2, insert: true });
    expect(run(B("abc", 0, 3), "a").col).toBe(3);
    expect(run(B("  abc", 0, 4), "I")).toMatchObject({ col: 2, insert: true });
    expect(run(B("abc", 0, 0), "A")).toMatchObject({ col: 3, insert: true });
  });
  test("o and O open a line", () => {
    expect(run(B("a\nb", 0, 1), "o")).toMatchObject({ text: "a\n\nb", line: 1, col: 0, insert: true, changed: true });
    expect(run(B("a\nb", 1, 0), "O")).toMatchObject({ text: "a\n\nb", line: 1, col: 0, insert: true });
  });
});

test("u asks for undo, with a count", () => {
  expect(run(B("a"), "u")).toMatchObject({ undo: 1, changed: false });
  expect(run(B("a"), "3u").undo).toBe(3);
});

test("exec does not mutate its input", () => {
  const b = B("a\nb\nc", 1, 0);
  const lines = b.lines;
  run(b, "dd");
  expect(b.lines).toBe(lines);
  expect(lines).toEqual(["a", "b", "c"]);
});

describe("parse, new forms", () => {
  test("keys that wait for a character", () => {
    for (const k of ["f", "dt", "r", "3r", "di", "ca", "2yi"]) expect(parse(k).status).toBe("incomplete");
    expect(parse("fx")).toEqual({ status: "ok", cmd: { count: undefined, op: undefined, key: "f", arg: "x" } });
    expect(parse("d2t,")).toEqual({ status: "ok", cmd: { count: 2, op: "d", key: "t", arg: "," } });
    expect(parse("r ")).toEqual({ status: "ok", cmd: { count: undefined, op: undefined, key: "r", arg: " " } });
    expect(parse('ci"')).toEqual({ status: "ok", cmd: { count: undefined, op: "c", key: "i", arg: '"' } });
  });
  test("i and a are text objects only after an operator or in visual mode", () => {
    expect(parse("i")).toMatchObject({ status: "ok", cmd: { key: "i" } });
    expect(parse("i", true).status).toBe("incomplete");
    expect(parse("iw", true)).toMatchObject({ status: "ok", cmd: { key: "i", arg: "w" } });
    expect(parse("diz").status).toBe("invalid");
    expect(parse("dr").status).toBe("invalid");
  });
  test("visual mode has its own keys", () => {
    for (const k of ["d", "y", "c", "U", "o", "3j", "gg"]) expect(parse(k, true).status).toBe("ok");
    expect(parse("U").status).toBe("invalid");
    expect(parse("A", true).status).toBe("invalid");
  });
});

describe("the normal-mode cursor stays on a character", () => {
  test("x at the end of the line keeps deleting", () => {
    expect(type(B("abc", 0, 2), ["x", "x"])).toMatchObject({ text: "a", col: 0 });
    expect(run(B("abc", 0, 0), "$").col).toBe(2);
  });
});

describe("W B E", () => {
  test("move over punctuation", () => {
    expect(run(B("foo.bar baz", 0, 0), "W").col).toBe(8);
    expect(run(B("foo.bar baz", 0, 0), "E").col).toBe(6);
    expect(run(B("foo.bar baz", 0, 8), "B").col).toBe(0);
    expect(run(B("foo.bar baz", 0, 0), "dW").text).toBe("baz");
    expect(run(B("foo.bar baz", 0, 0), "cW")).toMatchObject({ text: " baz", insert: true });
  });
});

describe("f t F T ; ,", () => {
  test("move on the line", () => {
    expect(run(B("a,b,c", 0, 0), "f,").col).toBe(1);
    expect(run(B("a,b,c", 0, 0), "2f,").col).toBe(3);
    expect(run(B("a,b,c", 0, 0), "t,").col).toBe(0);
    expect(run(B("abc,d", 0, 0), "t,").col).toBe(2);
    expect(run(B("a,b,c", 0, 4), "F,").col).toBe(3);
    expect(run(B("a,b,c", 0, 4), "T,").col).toBe(4);
    expect(run(B("a,bcd", 0, 4), "T,").col).toBe(2);
    expect(run(B("abc", 0, 0), "fz")).toMatchObject({ col: 0, changed: false });
  });
  test("; repeats and , reverses", () => {
    expect(type(B("a,b,c,d", 0, 0), ["f,", ";"]).col).toBe(3);
    expect(type(B("a,b,c,d", 0, 0), ["f,", ";", ";", ","]).col).toBe(3);
    expect(type(B("ab,cd,ef", 0, 0), ["t,", ";"]).col).toBe(4);
    expect(type(B("ab,cd,ef", 0, 7), ["T,", ";"]).col).toBe(3);
    expect(run(B("a,b", 0, 0), ";").col).toBe(0);
  });
  test("as operator motions", () => {
    expect(run(B("foo(bar)", 0, 0), "df(").text).toBe("bar)");
    expect(run(B("foo, bar", 0, 0), "dt,").text).toBe(", bar");
    expect(run(B("foo, bar", 0, 0), "ct,")).toMatchObject({ text: ", bar", insert: true });
    expect(run(B("foo, bar", 0, 7), "dF,")).toMatchObject({ text: "foor", col: 3 });
    expect(run(B("foo, bar", 0, 7), "dT,")).toMatchObject({ text: "foo,r", col: 4 });
    expect(run(B("foo", 0, 0), "dfz").changed).toBe(false);
    expect(type(B("a,b,c,d", 0, 0), ["f,", "d;"]).text).toBe("ac,d");
  });
});

describe("%", () => {
  test("jumps between brackets", () => {
    expect(run(B("a(b[c]d)e", 0, 1), "%").col).toBe(7);
    expect(run(B("a(b[c]d)e", 0, 7), "%").col).toBe(1);
    expect(run(B("a(b[c]d)e", 0, 0), "%").col).toBe(7);
    expect(run(B("f(\n  x\n)", 0, 1), "%")).toMatchObject({ line: 2, col: 0 });
    expect(run(B("abc", 0, 0), "%").col).toBe(0);
  });
  test("d% takes both brackets, in either direction", () => {
    expect(run(B("a(b)c", 0, 1), "d%").text).toBe("ac");
    expect(run(B("a(b)c", 0, 3), "d%")).toMatchObject({ text: "ac", col: 1 });
  });
});

describe("text objects", () => {
  test("iw and aw", () => {
    expect(run(B("foo bar baz", 0, 5), "diw").text).toBe("foo  baz");
    expect(run(B("foo bar baz", 0, 5), "daw").text).toBe("foo baz");
    expect(run(B("foo bar", 0, 5), "daw").text).toBe("foo");
    expect(run(B("foo bar", 0, 5), "ciw")).toMatchObject({ text: "foo ", col: 4, insert: true });
    expect(run(B("foo.bar baz", 0, 1), "diW").text).toBe(" baz");
    expect(run(B("foo   bar", 0, 4), "diw").text).toBe("foobar");
    expect(run(B("foo bar", 0, 5), "yiw")).toMatchObject({ col: 4, yank: true, reg: { text: "bar", linewise: false } });
    expect(run(B("", 0, 0), "diw").changed).toBe(false);
  });
  test("quotes", () => {
    expect(run(B('say "hi there" now', 0, 7), 'ci"')).toMatchObject({ text: 'say "" now', col: 5, insert: true });
    expect(run(B('say "hi there" now', 0, 7), 'da"').text).toBe("say now");
    expect(run(B('say "hi" now', 0, 0), 'di"').text).toBe('say "" now');
    expect(run(B("it's `code` here", 0, 6), "di`").text).toBe("it's `` here");
    expect(run(B('a "b" c', 0, 6), 'di"').changed).toBe(false);
    expect(run(B('""', 0, 0), 'ci"')).toMatchObject({ text: '""', col: 1, insert: true });
  });
  test("brackets, nested and across lines", () => {
    expect(run(B("f(a, (b), c)", 0, 3), "di(").text).toBe("f()");
    expect(run(B("f(a, (b), c)", 0, 6), "di(").text).toBe("f(a, (), c)");
    expect(run(B("f(a, (b), c)", 0, 6), "da(").text).toBe("f(a, , c)");
    expect(run(B("f(a)", 0, 1), "dib").text).toBe("f()");
    expect(run(B("f(a)", 0, 3), "di)").text).toBe("f()");
    expect(run(B("x = [1, 2]", 0, 6), "ci]")).toMatchObject({ text: "x = []", col: 5, insert: true });
    expect(run(B("{\n  a\n}", 1, 2), "di{").text).toBe("{}");
    expect(run(B("<a b>", 0, 2), "di<").text).toBe("<>");
    expect(run(B("no brackets", 0, 2), "di(").changed).toBe(false);
  });
});

describe("r J ~ s S Y", () => {
  test("r replaces characters", () => {
    expect(run(B("abc", 0, 1), "rx")).toMatchObject({ text: "axc", col: 1, insert: false });
    expect(run(B("abcd", 0, 1), "2rx")).toMatchObject({ text: "axxd", col: 2 });
    expect(run(B("abc", 0, 2), "2rx").changed).toBe(false);
  });
  test("J joins lines with one space", () => {
    expect(run(B("foo\n  bar\nbaz", 0, 0), "J")).toMatchObject({ text: "foo bar\nbaz", col: 3 });
    expect(run(B("a\nb\nc", 0, 0), "3J").text).toBe("a b c");
    expect(run(B("a \nb", 0, 0), "J").text).toBe("a b");
    expect(run(B("a\n\nb", 0, 0), "J").text).toBe("a\nb");
    expect(run(B("a", 0, 0), "J").changed).toBe(false);
  });
  test("~ toggles case and moves on", () => {
    expect(run(B("abC", 0, 0), "~")).toMatchObject({ text: "AbC", col: 1 });
    expect(run(B("abC", 0, 0), "3~")).toMatchObject({ text: "ABc", col: 2 });
  });
  test("s S Y", () => {
    expect(run(B("abc", 0, 1), "s")).toMatchObject({ text: "ac", col: 1, insert: true });
    expect(run(B("", 0, 0), "s")).toMatchObject({ text: "", insert: true });
    expect(run(B("a\nfoo", 1, 1), "S")).toMatchObject({ text: "a\n", insert: true });
    expect(run(B("a\nfoo", 1, 1), "Y")).toMatchObject({ yank: true, reg: { text: "foo", linewise: true } });
  });
});

describe("yank flag", () => {
  test("set for yanks only", () => {
    expect(run(B("foo bar"), "yw").yank).toBe(true);
    expect(run(B("foo bar"), "yy").yank).toBe(true);
    expect(run(B("foo bar"), "dw").yank).toBe(false);
    expect(run(B("foo bar"), "w").yank).toBe(false);
  });
});

describe("visual mode", () => {
  test("v and V start a selection, and leave it", () => {
    expect(run(B("abc", 0, 1), "v").visual).toEqual({ kind: "char", line: 0, col: 1 });
    expect(run(B("abc", 0, 1), "V").visual).toEqual({ kind: "line", line: 0, col: 1 });
    expect(type(B("abc", 0, 1), ["v", "v"]).visual).toBeUndefined();
    expect(type(B("abc", 0, 1), ["v", "V"]).visual).toMatchObject({ kind: "line" });
    expect(type(B("abc", 0, 1), ["V", "V"]).visual).toBeUndefined();
  });
  test("motions extend it, o swaps ends", () => {
    const r = type(B("foo bar baz", 0, 4), ["v", "e"]);
    expect(r).toMatchObject({ col: 6, visual: { kind: "char", line: 0, col: 4 } });
    expect(type(B("foo bar baz", 0, 4), ["v", "e", "o"])).toMatchObject({ col: 4, visual: { col: 6 } });
    expect(type(B("foo bar", 0, 0), ["v", "$"]).col).toBe(6);
  });
  test("d c y on a characterwise selection include both ends", () => {
    expect(type(B("foo bar baz", 0, 4), ["v", "e", "d"])).toMatchObject({ text: "foo  baz", col: 4, visual: undefined, reg: { text: "bar", linewise: false } });
    expect(type(B("foo bar baz", 0, 6), ["v", "b", "x"]).text).toBe("foo  baz");
    expect(type(B("foo bar baz", 0, 4), ["v", "e", "c"])).toMatchObject({ text: "foo  baz", col: 4, insert: true });
    expect(type(B("foo bar baz", 0, 4), ["v", "e", "y"])).toMatchObject({ text: "foo bar baz", col: 4, yank: true, visual: undefined, reg: { text: "bar" } });
    expect(type(B("ab\ncd", 0, 1), ["v", "j", "d"]).text).toBe("a");
  });
  test("linewise selection", () => {
    expect(type(B("a\nb\nc\nd", 1, 0), ["V", "j", "d"])).toMatchObject({ text: "a\nd", line: 1, reg: { text: "b\nc", linewise: true } });
    expect(type(B("a\nb\nc", 2, 0), ["V", "k", "y"])).toMatchObject({ line: 1, yank: true, reg: { text: "b\nc", linewise: true } });
    expect(type(B("a\nb\nc", 1, 0), ["V", "c"])).toMatchObject({ text: "a\n\nc", insert: true });
    expect(type(B("ab\ncd", 0, 1), ["v", "D"]).text).toBe("cd");
    expect(type(B("a\nb\nc", 0, 0), ["V", "G", "d"]).text).toBe("");
  });
  test("text objects select", () => {
    expect(type(B("foo bar baz", 0, 5), ["v", "iw"])).toMatchObject({ col: 6, visual: { kind: "char", col: 4 } });
    expect(type(B('say "hi there"', 0, 6), ["v", 'i"', "d"]).text).toBe('say ""');
    expect(type(B("f(a, b)", 0, 3), ["v", "a(", "d"]).text).toBe("f");
  });
  test("~ u U r J", () => {
    expect(type(B("foo bar", 0, 0), ["v", "e", "U"])).toMatchObject({ text: "FOO bar", col: 0, visual: undefined });
    expect(type(B("FOO bar", 0, 0), ["v", "e", "u"]).text).toBe("foo bar");
    expect(type(B("Foo", 0, 0), ["V", "~"]).text).toBe("fOO");
    expect(type(B("ab\ncd", 0, 1), ["v", "j", "rx"]).text).toBe("ax\nxx");
    expect(type(B("a\nb\nc", 0, 0), ["V", "G", "J"]).text).toBe("a b c");
    expect(type(B("a\nb", 0, 0), ["v", "J"]).text).toBe("a b");
  });
  test("p replaces the selection and keeps what it replaced", () => {
    expect(type(B("foo bar", 0, 4), ["v", "e", "p"], { text: "X", linewise: false })).toMatchObject({ text: "foo X", reg: { text: "bar", linewise: false } });
    expect(type(B("foo bar", 0, 4), ["v", "e", "P"], { text: "X", linewise: false }).reg.text).toBe("X");
    expect(type(B("a\nb\nc", 1, 0), ["V", "p"], { text: "X\nY", linewise: true })).toMatchObject({ text: "a\nX\nY\nc", line: 1 });
    expect(type(B("a b c", 0, 2), ["v", "p"], { text: "X", linewise: true })).toMatchObject({ text: "a \nX\n c", line: 1 });
    expect(type(B("a\nb\nc", 1, 0), ["V", "p"], { text: "X", linewise: false }).text).toBe("a\nX\nc");
  });
  test("a stale anchor is clamped", () => {
    expect(run(B("ab", 0, 0), "d", NOREG, { visual: { kind: "char", line: 9, col: 9 } }).text).toBe("");
  });
});

describe("repeat", () => {
  const cmd = (keys: string) => {
    const p = parse(keys);
    if (p.status !== "ok") throw new Error(keys);
    return p.cmd;
  };
  const rep = (buf: Buf, keys: string, text = "", count?: number) => {
    const r = repeat(buf, NOREG, { cmd: cmd(keys), text }, count);
    return { text: r.buf.lines.join("\n"), line: r.buf.line, col: r.buf.col, insert: r.insert, changed: r.changed };
  };
  test("plain changes run again", () => {
    expect(rep(B("a b c d", 0, 0), "dw").text).toBe("b c d");
    expect(rep(B("abcd", 0, 0), "x").text).toBe("bcd");
    expect(rep(B("a,b,c", 0, 0), "df,").text).toBe("b,c");
  });
  test("a count replaces the recorded one", () => {
    expect(rep(B("a b c d", 0, 0), "dw", "", 3).text).toBe("d");
    expect(rep(B("a b c d", 0, 0), "2dw").text).toBe("c d");
  });
  test("changes that typed text type it again and stay in normal mode", () => {
    expect(rep(B("foo bar", 0, 4), "cw", "qux")).toMatchObject({ text: "foo qux", col: 6, insert: false, changed: true });
    expect(rep(B("a", 0, 0), "A", "!")).toMatchObject({ text: "a!", col: 1 });
    expect(rep(B("a\nb", 0, 0), "o", "x\ny")).toMatchObject({ text: "a\nx\ny\nb", line: 2, col: 0 });
    expect(rep(B("ab", 0, 1), "i", "")).toMatchObject({ text: "ab", col: 0, changed: false });
    expect(rep(B('x = "old"', 0, 6), 'ci"', "new").text).toBe('x = "new"');
  });
});

test("typed finds what an insert added", () => {
  expect(typed("foo bar", 4, "foo new bar")).toBe("new ");
  expect(typed("", 0, "hello")).toBe("hello");
  expect(typed("foo", 3, "foo")).toBe("");
  expect(typed("foo bar", 4, "fo bar")).toBe("");
  expect(typed("foo bar", 4, "something else")).toBe("");
});
