/**
 * pi-vim-mode: vim-style modal editing for pi's input editor.
 *
 * Starts in insert mode. Escape goes to normal mode; in normal mode Escape leaves visual
 * mode or clears a half-typed command, or with neither passes through (aborts the agent).
 * Normal- and visual-mode commands are parsed and applied by vim-core.ts.
 */

import { copyToClipboard, CustomEditor, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { exec, parse, repeat, typed, type Change, type Find, type Outcome, type Register, type Visual } from "./vim-core.ts";

interface LayoutLine { text: string; hasCursor: boolean; cursorPos?: number }

// The editor's text state, undo and line layout are not part of its public API. These are
// the members this extension reaches for; if a pi release renames them, normal mode falls
// back to moving the cursor with key sequences (see LEGACY_KEYS) and the visual selection
// is not highlighted.
interface EditorInternals {
	state: { lines: string[]; cursorLine: number; cursorCol: number };
	setCursorCol?: (col: number) => void;
	pushUndoSnapshot?: () => void;
	undo?: () => void;
	lastAction?: unknown;
	layoutText?: (width: number) => LayoutLine[];
}

const LEGACY_KEYS: Record<string, string> = {
	h: "\x1b[D",
	j: "\x1b[B",
	k: "\x1b[A",
	l: "\x1b[C",
	"0": "\x01",
	$: "\x05",
	x: "\x1b[3~",
	w: "\x1bf",
	b: "\x1bb",
};

const BG_OFF = "\x1b[49m";
const FALLBACK_BG = "\x1b[100m";

class ModalEditor extends CustomEditor {
	private mode: "normal" | "insert" = "insert";
	private pending = "";
	private register: Register = { text: "", linewise: false };
	private find: Find | undefined;
	private visual: Visual | undefined;
	/** The change `.` repeats. */
	private last: Change | undefined;
	/** The insert in progress: where it began, and the change its text belongs to, if `.` can repeat it. */
	private typing: { change: Change | undefined; before: string; offset: number } | undefined;
	private painting = false;
	/** ANSI code that starts the selection background. */
	selectionBg: () => string = () => FALLBACK_BG;

	constructor(...args: ConstructorParameters<typeof CustomEditor>) {
		super(...args);
		// Highlight the visual selection by colouring the laid-out lines while rendering.
		const self = this as unknown as EditorInternals;
		const layout = self.layoutText;
		if (typeof layout === "function") {
			self.layoutText = (width: number) => {
				const lines = layout.call(this, width);
				if (!this.painting || !this.visual) return lines;
				try {
					return this.paint(lines, width);
				} catch {
					return lines;
				}
			};
		}
	}

	private internals(): EditorInternals | undefined {
		const self = this as unknown as EditorInternals;
		const s = self.state;
		return s && Array.isArray(s.lines) && typeof s.cursorLine === "number" && typeof s.cursorCol === "number" ? self : undefined;
	}

	handleInput(data: string): void {
		if (matchesKey(data, "escape")) {
			if (this.mode === "insert") this.leaveInsert();
			else if (this.visual) this.visual = undefined;
			else if (!this.pending) {
				super.handleInput(data); // abort the agent, close menus
				return;
			}
			this.pending = "";
			this.tui.requestRender();
			return;
		}

		if (this.mode === "insert") {
			super.handleInput(data);
			return;
		}

		// Normal mode. Control keys, arrows, enter and pastes keep their usual meaning.
		const printable = !data.startsWith("\x1b") && data.length > 0 && data.charCodeAt(0) >= 32 && data.charCodeAt(0) !== 127;
		if (!printable) {
			this.pending = "";
			const text = this.visual ? this.getText() : "";
			super.handleInput(data);
			// A selection survives cursor keys, not edits.
			if (this.visual && this.getText() !== text) this.visual = undefined;
			return;
		}
		// One typed character at a time; anything longer is not a command.
		if ([...data].length !== 1) return;

		const ed = this.internals();
		if (!ed) {
			this.legacy(data);
			return;
		}

		this.pending += data;
		const parsed = parse(this.pending, this.visual !== undefined);
		if (parsed.status === "incomplete") {
			this.tui.requestRender();
			return;
		}
		this.pending = "";
		if (parsed.status === "invalid") {
			this.tui.requestRender();
			return;
		}

		const cmd = parsed.cmd;
		const before = { lines: ed.state.lines.slice(), line: ed.state.cursorLine, col: ed.state.cursorCol };
		const ctx = { find: this.find, visual: this.visual };
		const wasVisual = this.visual !== undefined;
		let out: Outcome;
		if (cmd.key === "." && !wasVisual) {
			if (!this.last) return;
			out = repeat(before, this.register, this.last, cmd.count, ctx);
		} else {
			out = exec(before, this.register, cmd, ctx);
		}
		this.register = out.reg;
		this.find = out.find;
		this.visual = out.visual;
		if (out.yank) void copyToClipboard(out.reg.linewise ? `${out.reg.text}\n` : out.reg.text).catch(() => {});

		if (out.undo > 0) {
			for (let i = 0; i < out.undo; i++) ed.undo?.call(this);
		} else {
			if (out.changed) {
				ed.pushUndoSnapshot?.call(this);
				ed.state.lines = out.buf.lines.slice();
			}
			this.moveTo(ed, out.buf.line, out.buf.col);
			if (out.changed) {
				ed.lastAction = null;
				this.onChange?.(this.getText());
			}
		}

		// Remember changes for `.`: the command now, and the text typed after it when insert mode ends.
		const repeatable = cmd.key !== "." && !wasVisual && out.undo === 0 && (out.changed || out.insert);
		const change: Change | undefined = repeatable ? { cmd, text: "" } : undefined;
		if (change) this.last = change;
		if (out.insert) {
			this.mode = "insert";
			const s = ed.state;
			let offset = s.cursorCol;
			for (let i = 0; i < s.cursorLine; i++) offset += s.lines[i]!.length + 1;
			this.typing = { change, before: s.lines.join("\n"), offset };
		}
		this.tui.requestRender();
	}

	private moveTo(ed: EditorInternals, line: number, col: number): void {
		ed.state.cursorLine = line;
		if (ed.setCursorCol) ed.setCursorCol.call(this, col);
		else ed.state.cursorCol = col;
	}

	private leaveInsert(): void {
		this.mode = "normal";
		const ed = this.internals();
		if (!ed) return;
		const t = this.typing;
		this.typing = undefined;
		if (t?.change) t.change.text = typed(t.before, t.offset, ed.state.lines.join("\n"));
		// As in vim, the cursor steps back onto the last character typed.
		if (ed.state.cursorCol > 0) this.moveTo(ed, ed.state.cursorLine, ed.state.cursorCol - 1);
	}

	/** Cursor movement by key sequence, for a pi whose editor internals this extension does not recognise. */
	private legacy(key: string): void {
		if (key === "i" || key === "a" || key === "I" || key === "A") {
			this.mode = "insert";
			if (key === "a") super.handleInput("\x1b[C");
			if (key === "I") super.handleInput("\x01");
			if (key === "A") super.handleInput("\x05");
			this.tui.requestRender();
			return;
		}
		const seq = LEGACY_KEYS[key];
		if (seq) super.handleInput(seq);
	}

	/** Colour the selected part of each laid-out line. Returns the lines untouched if they do not map back onto the text. */
	private paint(layout: LayoutLine[], width: number): LayoutLine[] {
		const ed = this.internals();
		const v = this.visual;
		if (!ed || !v) return layout;
		const { lines, cursorLine, cursorCol } = ed.state;
		if (lines.length === 0 || (lines.length === 1 && lines[0] === "")) return layout;

		const aLine = Math.max(0, Math.min(v.line, lines.length - 1));
		const anchor = { line: aLine, col: Math.max(0, Math.min(v.col, lines[aLine]!.length)) };
		const cursor = { line: cursorLine, col: cursorCol };
		const anchorFirst = anchor.line < cursor.line || (anchor.line === cursor.line && anchor.col <= cursor.col);
		const [start, end] = anchorFirst ? [anchor, cursor] : [cursor, anchor];
		// Selected columns [from, to) of logical line i.
		const range = (i: number): [number, number] | undefined => {
			if (i < start.line || i > end.line) return undefined;
			const len = lines[i]!.length;
			if (v.kind === "line") return [0, len];
			return [i === start.line ? start.col : 0, i === end.line ? Math.min(len, end.col + 1) : len];
		};

		const on = this.selectionBg();
		const out: LayoutLine[] = [];
		let k = 0;
		for (let i = 0; i < lines.length; i++) {
			const line = lines[i] ?? "";
			const r = range(i);
			const single = visibleWidth(line) <= width;
			let pos = 0;
			do {
				const ll = layout[k++];
				if (!ll) return layout;
				// A wrapped line arrives as chunks, each a slice of it, in order.
				const at = single ? 0 : line.indexOf(ll.text, pos);
				if (at < 0) return layout;
				pos = at + ll.text.length;
				out.push(r ? paintLine(ll, r[0] - at, r[1] - at, on) : ll);
			} while (!single && line.slice(pos).trim() !== "");
		}
		return k === layout.length ? out : layout;
	}

	render(width: number): string[] {
		this.painting = true;
		let lines: string[];
		try {
			lines = super.render(width);
		} finally {
			this.painting = false;
		}
		if (lines.length === 0) return lines;

		// Mode, and any half-typed command, on the bottom border.
		const name = this.mode === "insert" ? "INSERT" : this.visual ? (this.visual.kind === "line" ? "V-LINE" : "VISUAL") : "NORMAL";
		const label = this.mode !== "insert" && this.pending ? ` ${name} ${this.pending} ` : ` ${name} `;
		const last = lines.length - 1;
		if (visibleWidth(lines[last]!) >= label.length) {
			lines[last] = truncateToWidth(lines[last]!, width - label.length, "") + label;
		}
		return lines;
	}
}

/**
 * Wrap columns [from, to) of a laid-out line in the selection background. The character under
 * the cursor is left bare, because the editor draws the cursor by slicing the text at cursorPos.
 */
function paintLine(ll: LayoutLine, from: number, to: number, on: string): LayoutLine {
	const t = ll.text;
	const s = Math.max(0, from);
	const e = Math.min(t.length, to);
	if (e <= s) return ll;
	const wrap = (x: string) => (x ? on + x + BG_OFF : "");
	const c = ll.hasCursor ? ll.cursorPos : undefined;
	if (c === undefined || c < s) return { ...ll, text: t.slice(0, s) + wrap(t.slice(s, e)) + t.slice(e) };
	if (c >= e) return { ...ll, text: t.slice(0, s) + wrap(t.slice(s, e)) + t.slice(e), cursorPos: c + on.length + BG_OFF.length };
	const cursorEnd = c + ([...t.slice(c)][0]?.length ?? 0);
	const head = wrap(t.slice(s, c));
	const text = t.slice(0, s) + head + t.slice(c, cursorEnd) + wrap(t.slice(cursorEnd, e)) + t.slice(e);
	return { ...ll, text, cursorPos: s + head.length };
}

export default function (pi: ExtensionAPI) {
	pi.on("session_start", (_event, ctx) => {
		ctx.ui.setEditorComponent((tui, theme, kb) => {
			const editor = new ModalEditor(tui, theme, kb);
			editor.selectionBg = () => {
				try {
					return ctx.ui.theme.getBgAnsi("selectedBg");
				} catch {
					return FALLBACK_BG;
				}
			};
			return editor;
		});
	});
}
