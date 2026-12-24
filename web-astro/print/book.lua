-- Resolve references after Pandoc has parsed the whole book.
function Pandoc(doc)
  local labels, pages, titles = {}, {}, {}
  local figures, missing, unresolved = 0, 0, 0
  doc:walk {
    Header = function(h)
      labels[h.identifier] = h.content
      titles[h.identifier] = pandoc.utils.stringify(h.content):lower():gsub("[^%w]+", "-"):gsub("-$", "")
      if h.level <= 2 then pages[h.identifier] = true end
    end,
    Figure = function(f)
      figures = figures + 1
      if f.identifier ~= "" then labels[f.identifier] = {pandoc.Str("Figure " .. figures)} end
    end,
    Image = function(i)
      if not i.src:match("^%w+://") then
        local file = io.open(i.src, "rb")
        if file then file:close() else
          missing = missing + 1
          io.stderr:write("Missing image: ", i.src, "\n")
        end
      end
    end
  }
  doc = doc:walk {
    Link = function(link)
      local id = link.target:match("^#(.+)$")
      local route, anchor = link.target:match("^/([%w/_-]+)/?#?([%w_-]*)$")
      if route then
        route = route:gsub("/$", ""):gsub("/", "--")
        id = anchor == "" and route or route .. "--" .. anchor
        -- The converter omits the RST label on the page title.
        if not labels[id] and pages[route] and
            (anchor == route:match("([^-][%w-]*)$") or anchor == titles[route]
             or anchor == ("--" .. route):match(".*%-%-(.+)$")) then id = route end
      end
      if not id then return end
      if not labels[id] then
        unresolved = unresolved + 1
        io.stderr:write("Unresolved link: ", link.target, "\n")
        if #link.content == 0 then return pandoc.Str(link.target) end
        return link.content
      end
      if #link.content == 0 then link.content = labels[id] end
      link.target = "#" .. id
      return link
    end
  }
  io.stderr:write(string.format("Print audit: %d figures, %d missing image occurrences, %d unresolved link occurrences\n",
    figures, missing, unresolved))
  return doc
end
