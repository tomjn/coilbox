-- An example for game developers. Copy it to LuaRules/Gadgets/ in your game.
--
-- Reads the point overlays of the map, mapconfig/overlays/<key>.lua, and stands
-- the features of their points on the ground when the match starts.
-- https://coilbox.org/reference/point-overlays

function gadget:GetInfo()
	return {
		name = "Point overlays",
		desc = "Reads the map's point overlays and places their features",
		author = "coilbox",
		license = "MIT or GNU GPL, v2 or later",
		layer = 0,
		enabled = true,
	}
end

if not gadgetHandler:IsSyncedCode() then
	return false
end

local FOLDER = "mapconfig/overlays/"

-- The overlays, sorted by key.
local overlays = {}

-- A map can come from anyone, so a field of the wrong type counts as missing.
local function text(value)
	return type(value) == "string" and value or nil
end

local function number(value)
	local finite = type(value) == "number" and value > -math.huge and value < math.huge
	return finite and value or nil
end

-- The keys of all the map's overlays. VFS.MAP leaves out the game's own files.
local function overlayKeys()
	local keys = {}
	for _, path in ipairs(VFS.DirList(FOLDER, "*.lua", VFS.MAP)) do
		keys[#keys + 1] = path:match("([^/]+)%.lua$")
	end
	return keys
end

-- One overlay, or nil if the map does not have it or its file is broken.
local function loadOverlay(key)
	local path = FOLDER .. key .. ".lua"
	if not VFS.FileExists(path, VFS.MAP) then
		return nil
	end
	-- The empty table keeps the file away from this gadget's globals.
	local ran, file = pcall(VFS.Include, path, {}, VFS.MAP)
	if not ran or type(file) ~= "table" then
		Spring.Echo("Point overlays: could not read " .. path .. ": " .. tostring(file))
		return nil
	end

	local points = {}
	for _, point in ipairs(type(file.points) == "table" and file.points or {}) do
		if type(point) == "table" and number(point.x) and number(point.z) then
			points[#points + 1] = {
				x = point.x,
				z = point.z,
				value = number(point.value),
				feature = text(point.feature),
				heading = number(point.heading),
			}
		end
	end
	return {
		key = key,
		name = text(file.name),
		description = text(file.description),
		valueName = text(file.valueName),
		points = points,
	}
end

function gadget:Initialize()
	for _, key in ipairs(overlayKeys()) do
		overlays[#overlays + 1] = loadOverlay(key)
	end

	-- YOUR GAME'S OWN WORK GOES HERE. For example, to let derricks be built on
	-- the points of the "oil" overlay:
	--
	--   local oil = loadOverlay("oil")
	--   for _, point in ipairs(oil and oil.points or {}) do
	--       allowDerrick(point.x, point.z, point.value or 1)
	--   end
end

function gadget:GameStart()
	-- Later than frame 0 the features are there already.
	if Spring.GetGameFrame() > 0 then
		return
	end

	local reported = {}
	for _, overlay in ipairs(overlays) do
		for _, point in ipairs(overlay.points) do
			local name = point.feature
			if name and FeatureDefNames[name:lower()] then
				local y = Spring.GetGroundHeight(point.x, point.z)
				Spring.CreateFeature(name, point.x, y, point.z, point.heading)
			elseif name and not reported[name] then
				reported[name] = true
				Spring.Echo("Point overlays: this game has no feature named " .. name)
			end
		end
	end
end
