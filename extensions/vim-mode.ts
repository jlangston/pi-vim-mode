/**
 * Modal Editor - vim-like modal editing example
 *
 * Usage: pi --extension ./examples/extensions/modal-editor.ts
 *
 * - Escape: insert → normal mode (in normal mode, aborts agent)
 * - i: normal → insert mode
 * - hjkl: navigation in normal mode
 * - ctrl+c, ctrl+d, etc. work in both modes
 */

import { CustomEditor, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

// Normal mode key mappings: key -> escape sequence (or null for mode switch)
const NORMAL_KEYS: Record<string, string | null> = {
	h: "\x1b[D", // left
	j: "\x1b[B", // down
	k: "\x1b[A", // up
	l: "\x1b[C", // right
	"0": "\x01", // line start
	"$": "\x05", // line end
	x: "\x1b[3~", // delete char
	i: null, // insert mode
	a: null, // append (insert + right)
	w: "\x1bf", // next word
	b: "\x1bb", // prev word
	e: "\x1be", // end of word
	C: "\x1b[2K\x01", // clear line and move to start
	I: "\x01", // insert at line start
	A: "\x05", // append at line end
	d: null, // for dd sequence
};

class ModalEditor extends CustomEditor {
	private mode: "normal" | "insert" = "insert";
	private pendingKeys: string[] = [];
	private timer: ReturnType<typeof setTimeout> | null = null;

	private clearTimer(): void {
		if (this.timer) {
			clearTimeout(this.timer);
			this.timer = null;
		}
	}

	private resetBuffer(): void {
		this.pendingKeys = [];
		this.clearTimer();
	}

	handleInput(data: string): void {
		// Escape toggles to normal mode, or passes through for app handling
		if (matchesKey(data, "escape")) {
			if (this.mode === "insert") {
				this.mode = "normal";
				this.resetBuffer();
			} else {
				this.resetBuffer();
				super.handleInput(data); // abort agent, etc.
			}
			return;
		}

		// Insert mode: pass everything through
		if (this.mode === "insert") {
			super.handleInput(data);
			return;
		}

		// Normal mode: check mapped keys
		this.pendingKeys.push(data);
		const buffer = this.pendingKeys.join("");

		// 1. Check multi-key sequences
		if (buffer === "dd") {
			this.resetBuffer();
			super.handleInput("\x01\x1b[2K"); // start of line, clear line
			return;
		} else if (buffer === "gg") {
			this.resetBuffer();
			super.handleInput("\x1b[H"); // top of file
			return;
		}

		// 2. Check single key mappings
		if (data in NORMAL_KEYS) {
			const seq = NORMAL_KEYS[data];
			
			if (data === "d") {
				// Wait for next key
				this.clearTimer();
				this.timer = setTimeout(() => this.resetBuffer(), 500);
				return;
			}

			if (data === "i") {
				this.resetBuffer();
				this.mode = "insert";
			} else if (data === "a") {
				this.resetBuffer();
				this.mode = "insert";
				super.handleInput("\x1b[C"); // move right first
			} else if (data === "I") {
				this.resetBuffer();
				this.mode = "insert";
				super.handleInput("\x01"); // move to start
			} else if (data === "A") {
				this.resetBuffer();
				this.mode = "insert";
				super.handleInput("\x05"); // move to end
			} else if (data === "C") {
				this.resetBuffer();
				this.mode = "insert";
				super.handleInput("\x1b[2K\x01"); // clear line and move to start
			} else if (seq) {
				this.resetBuffer();
				super.handleInput(seq);
			} else {
				this.resetBuffer();
			}
			return;
		}

		// 3. If no match, wait for timeout
		this.clearTimer();
		this.timer = setTimeout(() => this.resetBuffer(), 500);

		// Pass control sequences (ctrl+c, etc.) to super, ignore printable chars
		if (data.length === 1 && data.charCodeAt(0) >= 32) return;
		super.handleInput(data);
	}

	render(width: number): string[] {
		const lines = super.render(width);
		if (lines.length === 0) return lines;

		// Add mode indicator to bottom border
		const label = this.mode === "normal" ? " NORMAL " : " INSERT ";
		const last = lines.length - 1;
		if (visibleWidth(lines[last]!) >= label.length) {
			lines[last] = truncateToWidth(lines[last]!, width - label.length, "") + label;
		}
		return lines;
	}
}

export default function (pi: ExtensionAPI) {
	pi.on("session_start", (_event, ctx) => {
		ctx.ui.setEditorComponent((tui, theme, kb) => new ModalEditor(tui, theme, kb));
	});
}
