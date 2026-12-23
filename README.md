# pi-vim-mode

Vim-style modal editing for the [pi](https://pi.dev) coding agent's input editor.

## Install

```bash
pi install git:github.com/<your-github-user>/pi-vim-mode
```

Try it without installing: `pi -e git:github.com/<your-github-user>/pi-vim-mode`

## Keys

Starts in insert mode. `Esc` goes to normal mode (in normal mode, `Esc` aborts the agent).

| Key | Action |
|---|---|
| `i` / `a` | insert / append |
| `I` / `A` | insert at line start / append at line end |
| `h` `j` `k` `l` | move |
| `w` `b` `e` | next word / previous word / end of word |
| `0` `$` | line start / end |
| `gg` | top |
| `x` | delete char |
| `dd` | delete line |
| `C` | clear line |

`ctrl+c`, `ctrl+d` etc. work in both modes.

## Credits

Based on pi's `modal-editor.ts` example extension, with added word motions, `dd`/`gg` sequences and `I`/`A`/`C`.
