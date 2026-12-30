-- mdenc.nvim: edit Meld Encrypt notes (.mdenc) in Neovim.
--
-- Opening a locked note asks for the passphrase and shows the note as markdown.
-- Writing encrypts the buffer, checks that the result decrypts back to the same
-- text, and only then replaces the file. Plain text never reaches the disk: the
-- buffer has no swap or undo file, only ciphertext is written, and a locked
-- buffer can only be saved whole, to its own file.
local helper = require 'mdenc.helper'
local uv = vim.uv

local M = {}

local config = {
  ask = function(prompt)
    return vim.fn.inputsecret(prompt)
  end,
  new_note_dir = nil, -- where :MdencNew puts notes; nil means the current directory
}

-- The session passphrase: the first one that opened a note, or was chosen for a
-- new one, since Neovim started or :MdencLock ran.
local session_passphrase = nil

-- Per open note: { path, passphrase, hint, hash, opened_empty, failed }.
local notes = {}

local function report(message)
  vim.notify('mdenc: ' .. message, vim.log.levels.ERROR)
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

-- What is on disk now, as a hash: nil when there is no file. Compared with the
-- hash taken when the note was read, this notices a note that changed behind
-- the buffer (a sync from the phone) whatever the timestamps say.
local function disk_hash(path)
  local data = read_file(path)
  return data and vim.fn.sha256(data) or nil
end

-- Writes beside the target and renames over it, so a failure part-way leaves
-- the old note intact. The temporary file is read back and compared before the
-- rename: a disk that took only part of the data must not replace the note.
-- Only ciphertext passes through here.
local function replace_file(path, data)
  local stat = uv.fs_stat(path)
  local mode = stat and stat.mode % 512 or tonumber('644', 8)
  local temp = string.format('%s.tmp-%d', path, uv.os_getpid())
  uv.fs_unlink(temp) -- a leftover from an earlier crash of this same process id
  local fd, err = uv.fs_open(temp, 'wx', mode)
  if not fd then
    return nil, err
  end
  local written, write_err = uv.fs_write(fd, data)
  local synced = written and uv.fs_fsync(fd)
  uv.fs_close(fd)
  -- What counts is what is on disk, whatever the write call reported.
  if not synced or read_file(temp) ~= data then
    uv.fs_unlink(temp)
    return nil, write_err or 'the disk did not take the whole file'
  end
  uv.fs_chmod(temp, mode)
  local renamed, rename_err = uv.fs_rename(temp, path)
  if not renamed then
    uv.fs_unlink(temp)
    return nil, rename_err
  end
  return true
end

local function buffer_text(buf, note)
  local lines = vim.api.nvim_buf_get_lines(buf, 0, -1, false)
  if #lines == 1 and lines[1] == '' and note.opened_empty then
    return '' -- an empty note stays empty rather than gaining a newline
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
local function refuse_open(buf, path, message)
  notes[buf] = { path = path, failed = true }
  vim.bo[buf].modifiable = true
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, {})
  vim.bo[buf].modified = false
  vim.bo[buf].modifiable = false
  report(message .. ' :e to retry.')
end

-- Which passphrase a note without one of its own (a new note, or the blank file
-- Obsidian creates) is locked with. One passphrase per folder: it must open a
-- locked note already there, and the first note in a folder has it typed twice.
-- The session passphrase is used without asking only when it passes that test.
local function choose_passphrase(path)
  local folder, name = vim.fs.dirname(path), vim.fs.basename(path)
  local function check(passphrase)
    local answer = helper.call { op = 'check-folder', password = passphrase, folder = folder, exclude = name }
    if not answer.ok then
      return nil, answer.message or 'could not check the folder'
    end
    return answer
  end

  if session_passphrase then
    local found, why = check(session_passphrase)
    if not found then
      return nil, why .. '.'
    end
    if found.total > 0 and found.opened then
      return session_passphrase
    end
  end

  local typed = config.ask('Passphrase for locked notes in ' .. vim.fs.basename(folder) .. '/: ')
  if not typed or typed == '' then
    return nil, 'no passphrase given.'
  end
  local found, why = check(typed)
  if not found then
    return nil, why .. '.'
  end
  if found.total > 0 then
    if not found.opened then
      return nil, 'this passphrase does not open the locked notes already in this folder.'
    end
  elseif config.ask 'First locked note in this folder. Repeat the passphrase: ' ~= typed then
    return nil, 'the passphrases do not match.'
  end
  return typed, nil, true
end

local function write(buf)
  local note = notes[buf]
  if not note or note.failed then
    return report 'this note was not opened, so there is nothing to save. :e to retry.'
  end
  local path = note.path
  local bang = vim.v.cmdbang == 1
  local function unchanged_on_disk()
    return bang or disk_hash(path) == note.hash
  end
  local stale = vim.fs.basename(path) .. ' changed on disk since it was opened (a sync?). :e! loads the new version, :w! overwrites it.'
  if not unchanged_on_disk() then
    return report(stale)
  end

  local passphrase, just_typed = note.passphrase, false
  if not passphrase then
    local why
    passphrase, why, just_typed = choose_passphrase(path)
    if not passphrase then
      return report(why .. ' Nothing was saved.')
    end
  end

  local text = buffer_text(buf, note)
  local locked = helper.call { op = 'encrypt', password = passphrase, hint = note.hint or '', text = text }
  if not locked.ok then
    return report((locked.message or 'could not lock the note') .. ' Nothing was saved.')
  end
  local check = helper.call { op = 'decrypt', password = passphrase, file = locked.file }
  if not check.ok or check.text ~= text then
    return report 'the locked copy does not open back to the same text. Nothing was saved.'
  end
  if not unchanged_on_disk() then -- again: locking took a moment, a prompt longer
    return report(stale)
  end
  local ok, err = replace_file(path, locked.file)
  if not ok then
    return report('cannot write ' .. path .. ': ' .. tostring(err) .. '. Nothing was saved.')
  end

  note.passphrase = passphrase
  note.hash = vim.fn.sha256(locked.file)
  note.opened_empty = false
  if just_typed then
    session_passphrase = session_passphrase or passphrase
  end
  vim.bo[buf].modified = false
  vim.api.nvim_echo({ { string.format('"%s" locked and written', vim.fn.fnamemodify(path, ':~:.')) } }, false, {})
end

-- Every way of writing a locked buffer comes through here: :w, :w name,
-- :saveas, a range (:1,5w), an append (:w >>). Only a whole-note save to the
-- note's own file is carried out. Anything else would put plain text on disk
-- or leave a second copy that the buffer no longer matches.
local function on_write(event, args)
  local buf = args.buf
  local note = notes[buf]
  local target = vim.fn.fnamemodify(args.file, ':p')
  if note and vim.api.nvim_buf_get_name(buf) ~= note.path then
    -- :saveas renames the buffer before it writes. Take the name back.
    vim.api.nvim_buf_set_name(buf, note.path)
  end
  if event ~= 'BufWriteCmd' then
    return report 'a locked note is saved whole. Writing part of it, or appending it to a file, is not supported.'
  end
  if note and target ~= note.path then
    return report 'a locked note is saved in place. To copy it, copy the file; to export it as plain text, run `mdenc unlock` in a terminal.'
  end
  write(buf)
end

local function open(buf, path)
  -- Before any text is in the buffer: nothing that writes it to disk.
  vim.bo[buf].swapfile = false
  vim.bo[buf].undofile = false
  vim.bo[buf].modeline = false -- a modeline in a note could switch those back on
  vim.bo[buf].buftype = 'acwrite'
  notes[buf] = nil

  local group = vim.api.nvim_create_augroup('mdenc_buffer_' .. buf, { clear = true })
  for _, event in ipairs { 'BufWriteCmd', 'FileWriteCmd', 'FileAppendCmd' } do
    vim.api.nvim_create_autocmd(event, {
      group = group,
      buffer = buf,
      callback = function(args)
        on_write(event, args)
      end,
    })
  end

  -- The text and the hash come from one read, taken before any prompt, so a
  -- note that is replaced while the prompt is up is noticed at the next save.
  local file_text = read_file(path)
  if not file_text or file_text == '' then
    -- A new note, or the blank file Obsidian leaves before the first save.
    fill_buffer(buf, '')
    notes[buf] = { path = path, hint = '', hash = file_text and vim.fn.sha256(file_text) or nil, opened_empty = true }
  else
    local name = vim.fs.basename(path)
    local passphrase = session_passphrase
    local answer = passphrase and helper.call { op = 'decrypt', password = passphrase, file = file_text }
    if not answer or answer.error == 'wrong-password' then
      -- No session passphrase yet, or this note was locked with another one.
      local prompt = answer and ('Passphrase for ' .. name .. ' (not the session one): ') or ('Passphrase for ' .. name .. ': ')
      passphrase = config.ask(prompt)
      if not passphrase or passphrase == '' then
        return refuse_open(buf, path, 'no passphrase given.')
      end
      answer = helper.call { op = 'decrypt', password = passphrase, file = file_text }
    end
    if not answer.ok then
      return refuse_open(buf, path, (answer.message or 'could not open the note') .. '.')
    end
    session_passphrase = session_passphrase or passphrase
    fill_buffer(buf, answer.text)
    notes[buf] = {
      path = path,
      passphrase = passphrase,
      hint = answer.hint or '',
      hash = vim.fn.sha256(file_text),
      opened_empty = answer.text == '',
    }
  end

  vim.bo[buf].filetype = 'markdown'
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

--- Forget the session passphrase and close locked notes that have no unsaved
--- changes. A note with unsaved changes stays open and can still be saved, but
--- saving it does not bring the session passphrase back.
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
  -- A buffer that is not a locked note must not be written to a .mdenc name:
  -- the file would be plain text wearing the extension of a locked one.
  vim.api.nvim_create_autocmd({ 'BufWriteCmd', 'FileWriteCmd', 'FileAppendCmd' }, {
    group = group,
    pattern = '*.mdenc',
    callback = function(args)
      if not notes[args.buf] then
        report 'only a locked note can be written to a .mdenc file. Use :MdencNew, or `mdenc lock` in a terminal.'
      end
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
