# mdenc.nvim

Edit [Meld Encrypt](https://github.com/meld-cp/obsidian-encrypt) notes (`.mdenc`)
in Neovim. The same files open in Obsidian on the phone, so a locked note can be
read and changed on either side.

## Use

| | |
|---|---|
| `:e note.mdenc` | asks for the passphrase once per session and shows the note as markdown |
| `:w` | locks the buffer again and replaces the file |
| `:MdencNew {title}` | new locked note in `new_note_dir` (`<leader>nL`) |
| `:MdencLock` | forgets the passphrase and closes locked notes without unsaved changes |
| `:checkhealth mdenc` | checks Node.js and the helper |

A note that cannot be opened (wrong passphrase, damaged file) stays empty and
read-only, so nothing can be saved over the real note. `:e` retries.

A locked note is saved whole and in place. `:w other-name`, `:saveas`, a range
such as `:1,5w file` and `:w >> file` are refused, because each would either put
plain text on disk or leave a copy the buffer no longer matches. To copy a note,
copy the file; to export one as plain text, use `mdenc unlock`.

If the file changed on disk while it was open, for instance after a sync from
the phone, `:w` refuses. `:e!` loads the new version, `:w!` overwrites it. The
check compares content, not timestamps.

One passphrase per folder. A new note (or the blank file Obsidian creates) is
locked with the session passphrase only if that passphrase opens a note already
in the folder; otherwise it is asked for, and must open one. The first note in a
folder has its passphrase typed twice.

## Command line

`helper/mdenc.mjs` is also a command, linked as `mdenc` by the dotfiles'
`install-notes-tools.sh`. It asks for the passphrase on the terminal.

```sh
mdenc lock notes/bank.md              # bank.md becomes bank.mdenc
mdenc lock --map list.tsv             # lines of "source<TAB>destination.mdenc"
mdenc show locked/bank.mdenc
mdenc unlock locked/bank.mdenc        # back to bank.md, for another editor
```

## Setup

`lua/custom/plugins/mdenc.lua` in this config adds the plugin to the
runtimepath and calls:

```lua
require('mdenc').setup {
  new_note_dir = '~/notes/locked', -- where :MdencNew creates notes; default: current directory
}
```

It needs Node.js 20 or later and nothing else: the helper is committed pre-built.

## What stays off the disk, and what does not

- Locked buffers have no swap file and no undo file, and modelines are off for
  them so a note cannot switch those back on.
- Only encrypted text is written: to a temporary file beside the note, which is
  read back, compared, and then renamed over the note.
- Before that, the encrypted copy is decrypted again and compared with the
  buffer.
- The passphrase is kept in memory until Neovim exits or `:MdencLock`. There is
  no idle timeout. It is passed to the helper on stdin, never on a command line.
- **Gap:** text yanked or deleted in a locked note goes into registers like any
  other text. Neovim saves registers and search patterns in its ShaDa file, and
  with `clipboard=unnamedplus` they also go to the system clipboard.
- File pickers and previewers show the encrypted file, not the note. The content
  of a locked note is not searchable; its file name is.

## How it works

All cryptography is Meld Encrypt's own code. `helper/src/main.ts` imports the
plugin's `FileDataHelper` and is bundled with it into `helper/mdenc.mjs`; the
release it was built from is pinned in `helper/UPSTREAM`. Neovim sends the
helper one JSON request per operation (`mdenc.mjs rpc`).

To move to a new Meld Encrypt release: change `tag` and `commit` in
`helper/UPSTREAM`, then

```sh
helper/build.sh
node --test helper/test/helper.test.mjs   # includes the official tool reading our files
tests/run.sh
```

The plugin keeps reading older formats, so notes do not need converting.

## Layout

```
lua/mdenc/init.lua      open, save, :MdencNew, :MdencLock
lua/mdenc/helper.lua    the call to the Node helper
lua/mdenc/health.lua    :checkhealth mdenc
helper/src/main.ts      helper source (rpc and command line)
helper/mdenc.mjs        built helper, committed
helper/build.sh         rebuild from the pinned upstream release
helper/test/            helper tests (node --test)
tests/                  plugin tests (headless Neovim)
```
