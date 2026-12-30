-- Tests for mdenc.nvim. Run with tests/run.sh.
-- Fixtures are real locked notes made with the helper; nothing is mocked except
-- the passphrase prompt, which the plugin takes as the `ask` option.
local root = vim.fn.fnamemodify(debug.getinfo(1, 'S').source:sub(2), ':p:h:h')
vim.opt.runtimepath:prepend(root)

local HELPER = root .. '/helper/mdenc.mjs'
local PASS = 'test-only-123'
local uv = vim.uv

local answers, asked, notes = {}, {}, {}
vim.notify = function(msg, level)
  notes[#notes + 1] = { msg = msg, level = level }
end
local function ask(prompt)
  asked[#asked + 1] = prompt
  return table.remove(answers, 1) or ''
end

local mdenc = require 'mdenc'

-- ---- helpers ---------------------------------------------------------------
local function rpc(request)
  local out = vim.system({ 'node', HELPER, 'rpc' }, { stdin = vim.json.encode(request) }):wait()
  assert(out.code == 0, out.stderr)
  return vim.json.decode(out.stdout)
end

local function read(path)
  local f = assert(io.open(path, 'rb'))
  local data = f:read '*a'
  f:close()
  return data
end

local function write(path, data)
  local f = assert(io.open(path, 'wb'))
  f:write(data)
  f:close()
end

local function locked(dir, name, text, pass, hint)
  local path = dir .. '/' .. name .. '.mdenc'
  write(path, rpc({ op = 'encrypt', password = pass or PASS, hint = hint or '', text = text }).file)
  return path
end

local function show(path, pass)
  local res = rpc { op = 'decrypt', password = pass or PASS, file = read(path) }
  assert(res.ok, 'show: ' .. tostring(res.message))
  return res.text, res.hint
end

local function lines()
  return vim.api.nvim_buf_get_lines(0, 0, -1, false)
end

local function eq(expected, actual, what)
  if not vim.deep_equal(expected, actual) then
    error(string.format('%s: expected %s, got %s', what or 'value', vim.inspect(expected), vim.inspect(actual)), 2)
  end
end

local function errors()
  return vim.tbl_filter(function(n)
    return n.level == vim.log.levels.ERROR
  end, notes)
end

local function last_error()
  local list = errors()
  return list[#list] and list[#list].msg or ''
end

local function save(bang)
  vim.cmd('silent write' .. (bang and '!' or ''))
end

local function edit(path)
  vim.cmd.edit(vim.fn.fnameescape(path))
end

local tests = {}
local function test(name, fn)
  tests[#tests + 1] = { name = name, fn = fn }
end

-- ---- tests -----------------------------------------------------------------
test('opens_fixture', function(dir)
  local path = locked(dir, 'note', 'first line\nδεύτερη γραμμή\n')
  answers = { PASS }
  edit(path)
  eq({ 'first line', 'δεύτερη γραμμή' }, lines(), 'buffer text')
  eq(false, vim.bo.modified, 'modified')
  eq('markdown', vim.bo.filetype, 'filetype')
  eq(1, #asked, 'prompts')
  eq(0, #errors(), 'errors')
end)

test('buffer_options_keep_plaintext_off_disk', function(dir)
  local path = locked(dir, 'note', 'secret\n')
  answers = { PASS }
  edit(path)
  eq(false, vim.bo.swapfile, 'swapfile')
  eq(false, vim.bo.undofile, 'undofile')
  eq('acwrite', vim.bo.buftype, 'buftype')
  vim.api.nvim_buf_set_lines(0, 0, -1, false, { 'changed secret' })
  eq({ 'note.mdenc' }, vim.fn.readdir(dir), 'files beside the note')
end)

test('cached_passphrase_is_reused', function(dir)
  local a = locked(dir, 'a', 'one\n')
  local b = locked(dir, 'b', 'two\n')
  answers = { PASS }
  edit(a)
  edit(b)
  eq({ 'two' }, lines(), 'second note')
  eq(1, #asked, 'prompts')
end)

test('wrong_passphrase', function(dir)
  local path = locked(dir, 'note', 'secret\n')
  local before = read(path)
  answers = { 'not-it' }
  edit(path)
  eq({ '' }, lines(), 'buffer text')
  eq(false, vim.bo.modifiable, 'modifiable')
  assert(last_error():find 'Wrong passphrase', 'no wrong-passphrase message: ' .. last_error())
  vim.cmd 'silent! write'
  vim.cmd 'silent! write!'
  eq(before, read(path), 'file after a refused write')
  -- A wrong passphrase is not remembered: the retry asks again.
  answers = { PASS }
  vim.cmd 'edit'
  eq({ 'secret' }, lines(), 'buffer text after retry')
  eq(true, vim.bo.modifiable, 'modifiable after retry')
  eq(2, #asked, 'prompts')
end)

test('cancelled_prompt_opens_nothing', function(dir)
  local path = locked(dir, 'note', 'secret\n')
  answers = { '' }
  edit(path)
  eq({ '' }, lines(), 'buffer text')
  eq(false, vim.bo.modifiable, 'modifiable')
end)

test('note_with_another_passphrase_asks_for_it', function(dir)
  local a = locked(dir, 'a', 'one\n')
  local other = locked(dir, 'other', 'two\n', 'another-passphrase')
  answers = { PASS, 'another-passphrase' }
  edit(a)
  edit(other)
  eq({ 'two' }, lines(), 'other note')
  vim.api.nvim_buf_set_lines(0, 0, -1, false, { 'two, edited' })
  save()
  eq('two, edited\n', (show(other, 'another-passphrase')), 'saved with its own passphrase')
  -- The session passphrase is still the first one.
  edit(locked(dir, 'c', 'three\n'))
  eq({ 'three' }, lines(), 'third note')
  eq(2, #asked, 'prompts')
end)

test('garbage_file_is_not_opened', function(dir)
  local path = dir .. '/broken.mdenc'
  write(path, 'this is not a locked note')
  answers = { PASS }
  edit(path)
  eq(false, vim.bo.modifiable, 'modifiable')
  assert(#errors() == 1, 'expected one error')
  vim.cmd 'silent! write'
  vim.cmd 'silent! write!'
  eq('this is not a locked note', read(path), 'file')
end)

test('edit_and_save_roundtrip', function(dir)
  local path = locked(dir, 'note', 'old\n', PASS, 'my hint')
  answers = { PASS }
  edit(path)
  vim.api.nvim_buf_set_lines(0, 0, -1, false, { 'new first line', 'Μπαρκλευζ 12-34' })
  eq(true, vim.bo.modified, 'modified before write')
  save()
  eq(0, #errors(), 'errors: ' .. last_error())
  eq(false, vim.bo.modified, 'modified after write')
  local text, hint = show(path)
  eq('new first line\nΜπαρκλευζ 12-34\n', text, 'saved text')
  eq('my hint', hint, 'hint')
  local stored = read(path)
  eq('3.0', vim.json.decode(stored).version, 'format version')
  assert(not stored:find('new first line', 1, true), 'plaintext in the file')
  eq({ 'note.mdenc' }, vim.fn.readdir(dir), 'no temp files left')
end)

test('no_trailing_newline', function(dir)
  local path = locked(dir, 'note', 'a\nb')
  answers = { PASS }
  edit(path)
  eq({ 'a', 'b' }, lines(), 'lines')
  vim.api.nvim_buf_set_lines(0, 0, 1, false, { 'A' })
  save()
  eq('A\nb', (show(path)), 'saved text keeps the missing final newline')
end)

test('write_keeps_file_mode', function(dir)
  local path = locked(dir, 'note', 'x\n')
  uv.fs_chmod(path, tonumber('600', 8))
  answers = { PASS }
  edit(path)
  vim.api.nvim_buf_set_lines(0, 0, -1, false, { 'y' })
  save()
  eq(tonumber('600', 8), uv.fs_stat(path).mode % 512, 'mode')
end)

test('save_failure_keeps_file', function(dir)
  local path = locked(dir, 'note', 'kept\n')
  local before = read(path)
  answers = { PASS }
  edit(path)
  vim.api.nvim_buf_set_lines(0, 0, -1, false, { 'not saved' })
  mdenc.setup { ask = ask, helper = dir .. '/no-such-helper.mjs' }
  save()
  mdenc.setup { ask = ask, helper = HELPER }
  assert(last_error() ~= '', 'no error reported')
  eq(before, read(path), 'file')
  eq(true, vim.bo.modified, 'modified')
  eq({ 'note.mdenc' }, vim.fn.readdir(dir), 'no temp files left')
end)

test('helper_output_is_checked_before_the_file_is_replaced', function(dir)
  local path = locked(dir, 'note', 'kept\n')
  local before = read(path)
  -- A helper that locks something other than what it was given.
  local faulty = dir .. '/faulty-helper.mjs'
  write(faulty, table.concat({
    "import { spawnSync } from 'node:child_process';",
    "let input = ''; for await (const chunk of process.stdin) input += chunk;",
    'const request = JSON.parse(input);',
    "if (request.op === 'encrypt') request.text += ' (mangled)';",
    "const real = spawnSync(process.execPath, [process.env.MDENC_REAL_HELPER, 'rpc'], { input: JSON.stringify(request), encoding: 'utf8' });",
    'process.stdout.write(real.stdout);',
  }, '\n'))
  vim.env.MDENC_REAL_HELPER = HELPER
  answers = { PASS }
  edit(path)
  vim.api.nvim_buf_set_lines(0, 0, -1, false, { 'edited' })
  mdenc.setup { ask = ask, helper = faulty }
  save()
  mdenc.setup { ask = ask, helper = HELPER }
  assert(last_error():find 'does not open back', 'no verification error: ' .. last_error())
  eq(before, read(path), 'file')
  eq(true, vim.bo.modified, 'modified')
end)

test('stale_write_refused', function(dir)
  local path = locked(dir, 'note', 'opened version\n')
  answers = { PASS }
  edit(path)
  -- The phone syncs a newer version while the note is open here.
  locked(dir, 'note', 'newer version from the phone, longer\n')
  vim.api.nvim_buf_set_lines(0, 0, -1, false, { 'edit made here' })
  save()
  assert(last_error():find 'changed on disk', 'no stale message: ' .. last_error())
  eq('newer version from the phone, longer\n', (show(path)), 'file after refused write')
  eq(true, vim.bo.modified, 'modified')
end)

test('bang_overwrites_a_stale_file', function(dir)
  local path = locked(dir, 'note', 'opened version\n')
  answers = { PASS }
  edit(path)
  locked(dir, 'note', 'newer version from the phone, longer\n')
  vim.api.nvim_buf_set_lines(0, 0, -1, false, { 'edit made here' })
  save(true)
  eq('edit made here\n', (show(path)), 'file')
  eq(false, vim.bo.modified, 'modified')
end)

test('new_file_asks_twice_and_saves', function(dir)
  local path = dir .. '/fresh.mdenc'
  edit(path)
  eq(0, #asked, 'prompts on open')
  vim.api.nvim_buf_set_lines(0, 0, -1, false, { 'brand new' })
  answers = { PASS, PASS }
  save()
  eq(0, #errors(), 'errors: ' .. last_error())
  eq('brand new\n', (show(path)), 'saved text')
  eq(2, #asked, 'prompts on first save')
end)

test('new_file_passphrase_mismatch_saves_nothing', function(dir)
  local path = dir .. '/fresh.mdenc'
  edit(path)
  vim.api.nvim_buf_set_lines(0, 0, -1, false, { 'brand new' })
  answers = { PASS, 'typo' }
  save()
  assert(last_error():find 'do not match', last_error())
  eq(nil, uv.fs_stat(path), 'file')
  eq(true, vim.bo.modified, 'modified')
end)

test('new_file_passphrase_must_open_the_folder', function(dir)
  locked(dir, 'existing', 'x\n')
  local path = dir .. '/fresh.mdenc'
  edit(path)
  vim.api.nvim_buf_set_lines(0, 0, -1, false, { 'brand new' })
  answers = { 'a-typo', 'a-typo' }
  save()
  assert(last_error():find 'does not open', last_error())
  eq(nil, uv.fs_stat(path), 'file')
  answers = { PASS, PASS }
  save()
  eq('brand new\n', (show(path)), 'saved text')
end)

test('blank_file_from_obsidian_opens_empty', function(dir)
  local path = dir .. '/blank.mdenc'
  write(path, '')
  edit(path)
  eq({ '' }, lines(), 'lines')
  eq(true, vim.bo.modifiable, 'modifiable')
  eq(0, #asked, 'prompts')
end)

test('mdenc_new_creates_a_note_in_the_configured_folder', function(dir)
  locked(dir, 'existing', 'x\n')
  mdenc.setup { ask = ask, helper = HELPER, new_note_dir = dir }
  answers = { PASS }
  edit(dir .. '/existing.mdenc')
  vim.cmd 'MdencNew Bank details'
  eq(dir .. '/Bank details.mdenc', vim.api.nvim_buf_get_name(0), 'buffer name')
  vim.api.nvim_buf_set_lines(0, 0, -1, false, { 'iban' })
  save()
  eq('iban\n', (show(dir .. '/Bank details.mdenc')), 'saved text')
  eq(1, #asked, 'prompts')
end)

test('mdenc_new_refuses_an_existing_note_and_bad_titles', function(dir)
  locked(dir, 'existing', 'x\n')
  mdenc.setup { ask = ask, helper = HELPER, new_note_dir = dir }
  local before = vim.api.nvim_buf_get_name(0)
  vim.cmd 'MdencNew existing'
  assert(last_error():find 'already exists', last_error())
  vim.cmd 'MdencNew ../escape'
  assert(last_error():find 'title', last_error())
  eq(before, vim.api.nvim_buf_get_name(0), 'current buffer')
end)

test('lock_forgets_the_passphrase_and_closes_notes', function(dir)
  local a = locked(dir, 'a', 'one\n')
  local b = locked(dir, 'b', 'two\n')
  answers = { PASS }
  edit(a)
  local buf_a = vim.api.nvim_get_current_buf()
  edit(b)
  local buf_b = vim.api.nvim_get_current_buf()
  vim.api.nvim_buf_set_lines(buf_b, 0, -1, false, { 'unsaved edit' })
  vim.cmd 'MdencLock'
  eq(false, vim.api.nvim_buf_is_valid(buf_a), 'unmodified note still open')
  eq(true, vim.api.nvim_buf_is_valid(buf_b), 'modified note kept')
  answers = { PASS }
  edit(a)
  eq(2, #asked, 'prompts')
end)

test('checkhealth_reports_ok', function()
  vim.cmd 'silent checkhealth mdenc'
  local report = table.concat(vim.api.nvim_buf_get_lines(0, 0, -1, false), '\n')
  assert(report:find 'mdenc', report)
  assert(not report:find 'ERROR', report)
  assert(report:find '3%.1%.1', report)
  vim.cmd 'bwipeout!'
end)

-- ---- runner ----------------------------------------------------------------
local failed = 0
for _, t in ipairs(tests) do
  answers, asked, notes = {}, {}, {}
  mdenc.setup { ask = ask, helper = HELPER }
  mdenc.forget()
  vim.cmd 'silent! %bwipeout!'
  local dir = vim.fn.tempname()
  vim.fn.mkdir(dir, 'p')
  local ok, err = xpcall(t.fn, debug.traceback, dir)
  vim.fn.delete(dir, 'rf')
  if ok then
    io.stdout:write('ok   ' .. t.name .. '\n')
  else
    failed = failed + 1
    io.stdout:write('FAIL ' .. t.name .. '\n' .. tostring(err) .. '\n')
  end
end
io.stdout:write(string.format('%d tests, %d failed\n', #tests, failed))
os.exit(failed == 0 and 0 or 1)
