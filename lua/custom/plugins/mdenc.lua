-- [[ mdenc.nvim ]]
-- Locked notes: Meld Encrypt `.mdenc` files, the same ones Obsidian opens on the
-- phone. Opening one asks for the passphrase, `:w` locks it again. The plugin
-- lives in this repo under plugins/mdenc.nvim; see its README.
--
-- This file is reached through a stowed symlink, so the plugin directory is
-- found from the real location of this file rather than from stdpath('config').
local this_file = vim.uv.fs_realpath(debug.getinfo(1, 'S').source:sub(2))
local repo = vim.fs.dirname(vim.fs.dirname(vim.fs.dirname(vim.fs.dirname(this_file))))
vim.opt.runtimepath:prepend(vim.fs.joinpath(repo, 'plugins', 'mdenc.nvim'))

require('mdenc').setup {
  -- Locked notes of the ~/notes vault live in one folder.
  new_note_dir = '~/notes/locked',
}

vim.keymap.set('n', '<leader>nL', '<cmd>MdencNew<cr>', { desc = 'note: new locked' })
vim.keymap.set('n', '<leader>nx', '<cmd>MdencLock<cr>', { desc = 'note: forget passphrase' })

-- vim: ts=2 sts=2 sw=2 et
