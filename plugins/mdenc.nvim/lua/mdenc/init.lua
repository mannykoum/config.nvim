-- mdenc.nvim: edit Meld Encrypt notes (.mdenc) in Neovim.
--
-- Opening a locked note asks for the passphrase and shows the note as markdown.
-- Writing encrypts the buffer, checks that the result decrypts back to the same
-- text, and only then replaces the file. Plain text never reaches the disk: the
-- buffer has no swap or undo file and only ciphertext is written.
local helper = require 'mdenc.helper'
local uv = vim.uv

local M = {}

local config = {
  ask = function(prompt)
    return vim.fn.inputsecret(prompt)
  end,
  new_note_dir = nil, -- where :MdencNew puts notes; nil means the current directory
}

-- The session passphrase. Only ever set to a passphrase that has just opened a
-- note or was typed twice for a new one.
local session_passphrase = nil

-- Per open note: { passphrase, hint, signature, failed }.
local notes = {}

local function report(message)
  vim.notify('mdenc: ' .. message, vim.log.levels.ERROR)
end

-- Size and modification time, to notice a file that changed behind the buffer.
local function signature(path)
  local stat = uv.fs_stat(path)
  return stat and string.format('%d:%d:%d', stat.size, stat.mtime.sec, stat.mtime.nsec) or nil
end

local function read_file(path)
  local file, err = io.open(path, 'rb')
  if not file then
    return nil, err
  end
  local data = file:read '*a'
  file:close()
  return data
end

-- Writes beside the target and renames over it, so a failure part-way leaves
-- the old note intact. Only ciphertext passes through here.
local function replace_file(path, data)
  local stat = uv.fs_stat(path)
  local mode = stat and stat.mode % 512 or tonumber('644', 8)
  local temp = string.format('%s.tmp-%d', path, uv.os_getpid())
  local fd, err = uv.fs_open(temp, 'wx', mode)
  if not fd then
    return nil, err
  end
  local ok, write_err = uv.fs_write(fd, data)
  ok = ok and uv.fs_fsync(fd)
  uv.fs_close(fd)
  if ok then
    uv.fs_chmod(temp, mode)
    ok, write_err = uv.fs_rename(temp, path)
  end
  if not ok then
    uv.fs_unlink(temp)
    return nil, write_err
  end
  return true
end

local function buffer_text(buf)
  local lines = vim.api.nvim_buf_get_lines(buf, 0, -1, false)
  if #lines == 1 and lines[1] == '' then
    return ''
  end
  return table.concat(lines, '\n') .. (vim.bo[buf].endofline and '\n' or '')
end

local function fill_buffer(buf, text)
  local ends_with_newline = text:sub(-1) == '\n'
  local lines = vim.split(ends_with_newline and text:sub(1, -2) or text, '\n', { plain = true })
  vim.bo[buf].modifiable = true
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, lines)
  vim.bo[buf].endofline = ends_with_newline or text == ''
  vim.bo[buf].fixendofline = false
  vim.bo[buf].modified = false
end

-- A note that could not be opened stays empty and read-only, so that nothing
-- typed into it can be saved over the real note.
local function refuse_open(buf, message)
  notes[buf] = { failed = true }
  vim.bo[buf].modifiable = true
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, {})
  vim.bo[buf].modified = false
  vim.bo[buf].modifiable = false
  report(message .. ' :e to retry.')
end

local function prepare_buffer(buf)
  vim.bo[buf].swapfile = false
  vim.bo[buf].undofile = false
  vim.bo[buf].buftype = 'acwrite'
end

local function open(buf, path)
  prepare_buffer(buf)
  notes[buf] = nil

  local stat = uv.fs_stat(path)
  if not stat or stat.size == 0 then
    -- A new note, or the blank file Obsidian leaves before the first save.
    fill_buffer(buf, '')
    notes[buf] = { hint = '', signature = signature(path) }
  else
    local file_text, err = read_file(path)
    if not file_text then
      return refuse_open(buf, 'cannot read ' .. path .. ': ' .. tostring(err) .. '.')
    end
    local name = vim.fs.basename(path)
    local passphrase = session_passphrase
    local answer = passphrase and helper.call { op = 'decrypt', password = passphrase, file = file_text }
    if not answer or answer.error == 'wrong-password' then
      -- No session passphrase yet, or this note was locked with another one.
      local prompt = answer and ('Passphrase for ' .. name .. ' (not the session one): ') or ('Passphrase for ' .. name .. ': ')
      passphrase = config.ask(prompt)
      if not passphrase or passphrase == '' then
        return refuse_open(buf, 'no passphrase given.')
      end
      answer = helper.call { op = 'decrypt', password = passphrase, file = file_text }
    end
    if not answer.ok then
      return refuse_open(buf, (answer.message or 'could not open the note') .. '.')
    end
    session_passphrase = session_passphrase or passphrase
    fill_buffer(buf, answer.text)
    notes[buf] = { passphrase = passphrase, hint = answer.hint or '', signature = signature(path) }
  end

  vim.bo[buf].filetype = 'markdown'
end

-- The first locked note in a folder decides its passphrase. A typo here would
-- leave a note that the passphrase for its neighbours cannot open.
local function opens_a_neighbour(path, passphrase)
  local dir = vim.fs.dirname(path)
  local names = {}
  for name, kind in vim.fs.dir(dir) do
    if kind == 'file' and name:sub(-6) == '.mdenc' and vim.fs.joinpath(dir, name) ~= path then
      names[#names + 1] = name
    end
  end
  table.sort(names)
  for _, name in ipairs(names) do
    local file_text = read_file(vim.fs.joinpath(dir, name))
    if file_text and file_text ~= '' then
      local answer = helper.call { op = 'decrypt', password = passphrase, file = file_text }
      if answer.ok then
        return true
      end
      return false, string.format('this passphrase does not open %s in the same folder. Open that note first if you mean to use its passphrase.', name)
    end
  end
  return true
end

local function new_passphrase(path)
  local first = config.ask 'New passphrase: '
  if not first or first == '' then
    return nil, 'no passphrase given.'
  end
  if config.ask 'Repeat passphrase: ' ~= first then
    return nil, 'the passphrases do not match.'
  end
  local ok, why = opens_a_neighbour(path, first)
  if not ok then
    return nil, why
  end
  return first
end

local function write(buf, path, bang)
  local note = notes[buf]
  if not note or note.failed then
    return report 'this note was not opened, so there is nothing to save. :e to retry.'
  end
  if not bang and signature(path) ~= note.signature then
    return report(vim.fs.basename(path) .. ' changed on disk since it was opened (a sync?). :e! loads the new version, :w! overwrites it.')
  end

  local passphrase = note.passphrase or session_passphrase
  if not passphrase then
    local why
    passphrase, why = new_passphrase(path)
    if not passphrase then
      return report(why .. ' Nothing was saved.')
    end
  end

  local text = buffer_text(buf)
  local locked = helper.call { op = 'encrypt', password = passphrase, hint = note.hint or '', text = text }
  if not locked.ok then
    return report((locked.message or 'could not lock the note') .. ' Nothing was saved.')
  end
  local check = helper.call { op = 'decrypt', password = passphrase, file = locked.file }
  if not check.ok or check.text ~= text then
    return report 'the locked copy does not open back to the same text. Nothing was saved.'
  end
  local ok, err = replace_file(path, locked.file)
  if not ok then
    return report('cannot write ' .. path .. ': ' .. tostring(err) .. '. Nothing was saved.')
  end

  note.passphrase = passphrase
  note.signature = signature(path)
  session_passphrase = session_passphrase or passphrase
  vim.bo[buf].modified = false
  vim.api.nvim_echo({ { string.format('"%s" locked and written', vim.fn.fnamemodify(path, ':~:.')) } }, false, {})
end

local function new_note(title)
  title = vim.trim(title or '')
  if title == '' then
    title = vim.trim(vim.fn.input 'Title of the locked note: ')
  end
  if title == '' then
    return
  end
  if title:find '[/\\]' or title:sub(1, 1) == '.' then
    return report 'a title cannot contain a slash or start with a dot.'
  end
  local dir = vim.fs.normalize(config.new_note_dir or uv.cwd())
  local path = vim.fs.joinpath(dir, title .. '.mdenc')
  if uv.fs_stat(path) then
    return report(path .. ' already exists. Open it with :e.')
  end
  vim.fn.mkdir(dir, 'p')
  vim.cmd.edit(vim.fn.fnameescape(path))
end

--- Forget the passphrase and close locked notes that have no unsaved changes.
function M.forget()
  session_passphrase = nil
  local kept = {}
  for buf in pairs(notes) do
    if vim.api.nvim_buf_is_valid(buf) and vim.bo[buf].modified then
      kept[#kept + 1] = vim.fs.basename(vim.api.nvim_buf_get_name(buf))
    else
      notes[buf] = nil
      if vim.api.nvim_buf_is_valid(buf) then
        vim.api.nvim_buf_delete(buf, { force = true })
      end
    end
  end
  if #kept > 0 then
    vim.notify('mdenc: kept open, with unsaved changes: ' .. table.concat(kept, ', '), vim.log.levels.WARN)
  end
end

---@param opts? { ask?: fun(prompt: string): string, new_note_dir?: string, helper?: string, node?: string }
function M.setup(opts)
  opts = opts or {}
  config.ask = opts.ask or config.ask
  config.new_note_dir = opts.new_note_dir or config.new_note_dir
  helper.helper_path = opts.helper or helper.default_path
  helper.node = opts.node or helper.node

  local group = vim.api.nvim_create_augroup('mdenc', { clear = true })
  vim.api.nvim_create_autocmd('BufReadCmd', {
    group = group,
    pattern = '*.mdenc',
    callback = function(args)
      open(args.buf, vim.fn.fnamemodify(args.match, ':p'))
    end,
  })
  vim.api.nvim_create_autocmd('BufWriteCmd', {
    group = group,
    pattern = '*.mdenc',
    callback = function(args)
      write(args.buf, vim.fn.fnamemodify(args.match, ':p'), vim.v.cmdbang == 1)
    end,
  })
  vim.api.nvim_create_autocmd({ 'BufUnload', 'BufWipeout' }, {
    group = group,
    pattern = '*.mdenc',
    callback = function(args)
      notes[args.buf] = nil
    end,
  })

  vim.api.nvim_create_user_command('MdencNew', function(command)
    new_note(command.args)
  end, { nargs = '*', desc = 'Create a locked note' })
  vim.api.nvim_create_user_command('MdencLock', M.forget, { desc = 'Forget the passphrase and close locked notes' })
end

return M
