-- Talks to the Node helper that does the cryptography (helper/mdenc.mjs).
-- One JSON request goes in on stdin and one JSON answer comes back, so the
-- passphrase never appears on a command line.
local M = {}

M.node = 'node'
M.timeout_ms = 20000

-- helper/ sits beside lua/ in the plugin. Resolved through symlinks, because
-- the nvim config reaches this file through a stowed symlink.
local this_file = vim.uv.fs_realpath(debug.getinfo(1, 'S').source:sub(2))
M.default_path = vim.fs.joinpath(vim.fs.dirname(vim.fs.dirname(vim.fs.dirname(this_file))), 'helper', 'mdenc.mjs')
M.helper_path = M.default_path

local function failed(message)
  return { ok = false, error = 'helper-failed', message = message }
end

---@param request table  e.g. { op = 'decrypt', password = ..., file = ... }
---@return table  the helper's answer, or { ok = false, error = 'helper-failed', message = ... }
function M.call(request)
  if not vim.uv.fs_stat(M.helper_path) then
    return failed('mdenc helper not found at ' .. M.helper_path)
  end
  local started, process = pcall(vim.system, { M.node, M.helper_path, 'rpc' }, { stdin = vim.json.encode(request) })
  if not started then
    return failed('could not start ' .. M.node .. ' (is Node.js installed?): ' .. tostring(process))
  end
  local out = process:wait(M.timeout_ms)
  if out.code ~= 0 then
    local detail = vim.trim(out.stderr or '')
    return failed(detail ~= '' and detail or ('mdenc helper exited with code ' .. out.code))
  end
  local decoded, answer = pcall(vim.json.decode, out.stdout)
  if not decoded or type(answer) ~= 'table' then
    return failed 'mdenc helper gave an answer that is not JSON'
  end
  return answer
end

return M
