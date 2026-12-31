# Notes in this config

This config is also the computer half of a notes set-up: one markdown vault at
`~/notes`, shared with Obsidian on the phone. Two pieces here make that work.

- **obsidian.nvim** (`lua/custom/plugins/obsidian.lua`): Obsidian's mechanics in
  Neovim. Links, backlinks, daily notes, templates, notes named after their title.
- **mdenc.nvim** (`plugins/mdenc.nvim/`, loaded by `lua/custom/plugins/mdenc.lua`):
  a local plugin for *locked notes*, the encrypted `.mdenc` files of the Obsidian
  plugin Meld Encrypt. It has its own [README](plugins/mdenc.nvim/README.md).

The vault's own README says how the whole thing fits together, phone included.

## Set-up

1. Link this config: `./install.sh nvim` in the dotfiles repo.
2. Install what the locked notes need: `./install-notes-tools.sh` in the dotfiles
   repo (Node.js 20 or later, and the `mdenc` command).
3. Have the vault at `~/notes`. Both plugins point there.
4. Run `:checkhealth mdenc`.

## Keys

`<leader>` is space. All note keys start with `<leader>n`.

| key | does |
|---|---|
| `<leader>nf` | find a note by title |
| `<leader>ng` | search inside notes |
| `<leader>nn` | new note, named from the title you give |
| `<leader>nt` | today's daily note |
| `<leader>nb` | backlinks to the current note |
| `<leader>ni` | insert a template from `~/notes/templates` |
| `<leader>nL` | new locked note in `~/notes/locked` |
| `<leader>nx` | forget the passphrase and close locked notes |
| `[[` | complete a link to another note |

Useful from the rest of the config: `<leader>sf` finds any file by name (this is
how to reach a locked note, see below) and `<leader>sg` greps. `:MarkdownPreview`
shows the current note in the browser.

## How to

**Find something.** `<leader>nf` if you know the title, `<leader>ng` if you know
a phrase. Notes in `archive/` are hidden from both by the vault's `.ignore`;
`rg --no-ignore 'words' archive/` reaches them.

**Write something.** `<leader>nn`, type a title. The file is named from it
(`meeting-with-chirplight.md`) and the title is stored as an alias, which is what
`<leader>nf` searches. Add one `[[link]]` so the note is connected.

**Open a locked note.** `<leader>sf`, type part of its name, Enter. Neovim asks
for the passphrase once per session. Edit it like any note; `:w` locks it again.

**Make a locked note.** `<leader>nL`, type a title. The passphrase is settled at
the first `:w`: the session one if it opens a note already in the folder,
otherwise you are asked.

**Step away.** `<leader>nx` forgets the passphrase and closes locked notes.

## Features

- Notes named after their title, not a timestamp.
- `[[` completion, backlinks, daily notes and templates on the same
  files Obsidian uses.
- Locked notes open, edit and save in place, in the format the phone reads.
- A locked note never reaches the disk as plain text from Neovim: no swap file,
  no undo file, modelines off, and only whole-note saves to its own file.
- Every save is decrypted again and compared before it replaces the note; the
  bytes on disk are read back before the rename.
- A note that changed on disk while it was open (a sync) is not overwritten
  without `:w!`.
- A note that fails to open stays empty and read-only.
- One passphrase per folder, checked when a new note is saved.
- `:checkhealth mdenc`.

## To-do

- `<leader>nf` lists markdown notes only, so locked notes are reached through the
  file finder. A picker for `locked/` would be nicer.
- The passphrase stays in memory until Neovim exits or `<leader>nx`. An idle
  timeout, like the phone's 30 minutes, is not there yet.
- Saving a locked note that was opened through a symbolic link replaces the link
  with a regular file.
- A crash in the middle of a save can leave a `.tmp-<pid>` file beside the note.
- More, on the command-line side, in the plugin's README.

## Not supported, on purpose

- **Saving a locked note under another name**, or part of it, or appending it to
  a file. Each would put plain text on disk or leave a stale copy. Copy the file
  instead; `mdenc unlock` exports plain text.
- **Searching inside locked notes.** Only the file name is searchable.
- **Keeping yanked text out of registers.** Text yanked or deleted in a locked
  note goes where all yanked text goes: registers, the ShaDa file, and the system
  clipboard when `clipboard=unnamedplus` is set.
- **Part-locked notes.** Meld Encrypt can encrypt a selection inside a normal
  note. This plugin handles whole `.mdenc` notes only.
- **Vaults elsewhere.** The paths `~/notes` and `~/notes/locked` are written into
  the two loader files.
