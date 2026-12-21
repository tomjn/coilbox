-- Shared scaffolding for the save widget's tests.
--
-- This directory is not installed. Only luaui/ is copied into the content root.

local M = {}

M.failures = 0

function M.check(name, ok, detail)
	if ok then
		print("ok   " .. name)
	else
		M.failures = M.failures + 1
		print("FAIL " .. name .. (detail and (": " .. detail) or ""))
	end
end

function M.report()
	if M.failures > 0 then
		print(M.failures .. " failed")
		os.exit(1)
	end
	print("all passed")
end

--- lua/save-widget, derived from the test file's own path.
function M.root()
	local dir = arg[0]:match("^(.*)/[^/]+$") or "."
	return dir .. "/.."
end

--- Load a module the way the widget does with VFS.Include.
function M.module(path)
	local chunk = assert(loadfile(M.root() .. "/luaui/coilbox_save/" .. path))
	return chunk()
end

return M
