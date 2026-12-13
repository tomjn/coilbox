-- Read a game's definitions with every faction in its side data turned on
-- (#5597). Beyond All Reason lists Legion in gamedata/sidedata.lua but loads
-- units/legion/ only when the experimentallegionfaction mod option is on, so a
-- read with the default options holds a faction with no units.
--
-- The option is found from what the game says about itself: a bool mod option
-- that defaults to off and whose key holds both a side's name and "faction".
-- A game with no such option is read as before.
--
-- A read for one match must give the list that match's engine built, so it sets
-- __cb_one_match ahead of this and nothing here runs. An option a read already
-- answers is left as it is.
if not __cb_one_match and type(Spring) == 'table'
  and type(Spring.GetModOptions) == 'function'
  and type(VFS) == 'table' and type(VFS.Include) == 'function' then
  local function include(path)
    local ok, value = pcall(VFS.Include, path)
    if ok and type(value) == 'table' then return value end
    return {}
  end

  local sides = {}
  for _, side in pairs(include('gamedata/sidedata.lua')) do
    if type(side) == 'table' and type(side.name) == 'string' and side.name ~= '' then
      sides[#sides + 1] = string.lower(side.name)
    end
  end

  local forced = {}
  for _, option in pairs(include('modoptions.lua')) do
    if type(option) == 'table' and type(option.key) == 'string' and option.type == 'bool'
      and (not option.def or option.def == 0) then
      local key = string.lower(option.key)
      for _, side in ipairs(sides) do
        if string.find(key, 'faction', 1, true) and string.find(key, side, 1, true) then
          forced[key] = '1'
        end
      end
    end
  end

  if next(forced) then
    local answered = Spring.GetModOptions
    Spring.GetModOptions = function()
      local options = answered() or {}
      for key, value in pairs(forced) do
        if options[key] == nil then options[key] = value end
      end
      return options
    end
  end
end
