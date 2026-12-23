# pi-vim-mode

Vim-style modal editing for the [pi](https://pi.dev) coding agent's input editor.

## Install

```bash
pi install git:github.com/jlangston/pi-vim-mode
```

Try it without installing: `pi -e git:github.com/jlangston/pi-vim-mode`

## Keys

Starts in insert mode. `Esc` goes to normal mode. In normal mode, `Esc` leaves visual mode or clears a half-typed command; with neither it aborts the agent.

### Moving

| Key | Action |
|---|---|
| `h` `j` `k` `l` | move |
| `w` `b` `e` | next word, previous word, end of word |
| `W` `B` `E` | the same over blank-separated words |
| `0` `^` `$` | line start, first non-blank, line end |
| `gg` `G` | first line, last line (`3G` goes to line 3) |
| `f` `t` `F` `T` + character | to / before the next or previous character on the line |
| `;` `,` | repeat the last `f` `t` `F` `T`, same or opposite direction |
| `%` | matching bracket |

### Editing

| Key | Action |
|---|---|
| `i` `a` `I` `A` | insert, append, insert at first non-blank, append at line end |
| `o` `O` | open a line below / above |
| `d` `c` `y` + motion | delete, change, yank: `dw` `cw` `de` `d$` `dt,` `cf)` `dG` `yw` ... |
| `d` `c` `y` + text object | `iw` `aw` `iW` `aW`, quotes `i"` `a"` `i'` `` i` ``, brackets `i(` `a(` `i[` `i{` `i<` (also `)` `]` `}` `>` `b` `B`): `ciw`, `ci"`, `da(` |
| `dd` `cc` `yy` | the same on whole lines |
| `D` `C` `Y` | delete / change to the end of the line, yank the line |
| `x` `X` | delete the character under / before the cursor |
| `s` `S` | change the character / the line |
| `r` + character | replace the character under the cursor |
| `~` | switch case and move on |
| `J` | join the next line onto this one |
| `p` `P` | put after / before the cursor (below / above for whole lines) |
| `u` | undo |
| `.` | repeat the last change, including the text typed in it |

Counts work throughout: `3w`, `d2w`, `2dd`, `5j`, `3p`, `2f,`, `3rx`, `3.`.

### Visual mode

`v` selects characters, `V` whole lines; the selection is highlighted and the border shows `VISUAL` or `V-LINE`. Extend it with any motion or text object (`viw`, `vi"`, `va(`), swap ends with `o`.

| Key | Action |
|---|---|
| `d` `x` / `c` `s` / `y` | delete, change, yank the selection |
| `D` `X` / `C` `S` / `Y` | the same on the whole lines it touches |
| `p` `P` | replace it with the register (`P` keeps the register) |
| `~` `u` `U` | switch case, lower case, upper case |
| `r` + character | replace every character |
| `J` | join the selected lines |
| `v` `V` `Esc` | switch kind, or leave visual mode |

### Clipboard

Yanks (`y`, `yy`, `Y`, visual `y`) are also copied to the system clipboard. `p` puts from the editor's own register, which deletes fill too; to paste the system clipboard, use the terminal's paste.

The half-typed command shows next to the mode on the editor's bottom border. `ctrl+c`, `ctrl+d`, arrows and `Enter` work in both modes.

Changed in 0.2.0: `C` now changes to the end of the line (it cleared the whole line before; use `cc`), `I` goes to the first non-blank character, and in normal mode the cursor rests on a character, as in vim: `Esc` steps it back one and `$` lands on the last character.

## Limits

One unnamed register. No search, macros, named registers, marks, `:` commands or block visual mode. `.` does not repeat visual-mode changes. Counts are ignored on text objects. `j` and `k` move by logical line, not by wrapped screen line.

Editing reaches into the editor's internal state (pi 1.10). If a later pi changes it, normal mode falls back to plain cursor movement and `i`/`a`/`I`/`A`.

## Development

```bash
bun test
```

## Credits

Based on pi's `modal-editor.ts` example extension, with operators, text objects, counts, a register, repeat and visual mode added in `vim-core.ts`.
