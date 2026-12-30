-- :checkhealth mdenc
local M = {}

function M.check()
  local helper = require 'mdenc.helper'
  local health = vim.health
  health.start 'mdenc'

  if vim.fn.executable(helper.node) ~= 1 then
    health.error('`' .. helper.node .. '` is not on PATH', { 'Install Node.js 20 or later (dotfiles: install-notes-tools.sh).' })
    return
  end
  local version = vim.trim(vim.system({ helper.node, '--version' }):wait().stdout or '')
  local major = tonumber(version:match '^v(%d+)')
  if not major or major < 20 then
    health.error('Node.js ' .. version .. ' is too old', { 'The helper needs Node.js 20 or later.' })
    return
  end
  health.ok('Node.js ' .. version)

  local answer = helper.call { op = 'version' }
  if not answer.ok then
    health.error(answer.message, { 'Expected the helper at ' .. helper.helper_path })
    return
  end
  health.ok(string.format('helper %s, Meld Encrypt %s file format', answer.helper, answer.upstream))

  local text = 'health check ✓'
  local locked = helper.call { op = 'encrypt', password = 'health-check', hint = '', text = text }
  local opened = locked.ok and helper.call { op = 'decrypt', password = 'health-check', file = locked.file } or locked
  if opened.ok and opened.text == text then
    health.ok 'a test note locks and opens again'
  else
    health.error('a test note did not survive locking: ' .. tostring(opened.message))
  end
end

return M
