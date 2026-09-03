local function gh(repo)
  return 'https://github.com/' .. repo
end

-- [[ obsidian.nvim ]]
-- Obsidian's mechanics against the vault at ~/notes, without leaving nvim:
-- `[[` completion, jump to the note under the cursor, backlinks, templates and
-- daily notes. Reads and writes the same files Obsidian does, so both stay
-- usable on the same vault.
--
-- NB this is the community fork. The original `epwalsh/obsidian.nvim` is
-- archived; the fork collapsed every command into `:Obsidian <subcommand>`.
vim.pack.add { gh 'obsidian-nvim/obsidian.nvim' }

require('obsidian').setup {
  workspaces = {
    { name = 'notes', path = '~/notes' },
  },
  -- `templates/` already holds journal-entry.md and GitJournal.md.
  templates = { folder = 'templates' },
  -- `[[` completion arrives through the plugin's built-in `obsidian-ls` LSP
  -- server, so blink needs no wiring here; the old `completion.blink` option is
  -- deprecated and warns on startup.
  legacy_commands = false,
  -- 187 notes in the vault are named `2026-08-24-13-50-17.md`, which no title
  -- search can reach. New notes get a slug from their title instead; the
  -- timestamp is only a fallback for a note created without one.
  note_id_func = function(title)
    if title then
      return title:gsub('[^%w%s-]', ''):gsub('%s+', '-'):lower()
    end
    return tostring(os.time())
  end,
}

-- Obsidian's UI (hiding the `[[ ]]` around a link, rendering checkboxes) needs
-- conceallevel set, and it warns on every markdown buffer until it is. Scoped to
-- markdown so it does not affect anything else.
vim.api.nvim_create_autocmd('FileType', {
  group = vim.api.nvim_create_augroup('custom-obsidian-conceal', { clear = true }),
  pattern = 'markdown',
  callback = function()
    vim.opt_local.conceallevel = 2
  end,
})

-- Deliberately not under <leader>n* alone: `n` is free, but these are grouped so
-- which-key shows them together.
local map = function(lhs, rhs, desc)
  vim.keymap.set('n', lhs, rhs, { desc = desc })
end
map('<leader>nn', '<cmd>Obsidian new<cr>', 'note: new')
map('<leader>nf', '<cmd>Obsidian quick_switch<cr>', 'note: find by title')
map('<leader>nb', '<cmd>Obsidian backlinks<cr>', 'note: backlinks')
map('<leader>nt', '<cmd>Obsidian today<cr>', 'note: today')
map('<leader>ng', '<cmd>Obsidian search<cr>', 'note: grep')
map('<leader>ni', '<cmd>Obsidian template<cr>', 'note: insert template')

-- vim: ts=2 sts=2 sw=2 et
