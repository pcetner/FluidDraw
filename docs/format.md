# FluidDraw schematic format, version 1

Save one JavaScript Object Notation (JSON) object as UTF-8 text in a file ending in `.fluid.json`. The table lists the fields in each object. An identifier is permanent. Use 1 to 64 letters, digits, hyphens or underscores. Parts, junctions and lines share an identifier space. States and fluids each have their own space. Preserve unknown fields.

| Object | Fields |
| --- | --- |
| Drawing | format, version, title, style, lastId, fluids, atmosphericPressure, extraMarks, drawingNotes, sections, closeUp, parts, junctions, lines, states, revisions, children, library |
| Last identifiers | part, junction, line, state |
| Fluid | id, name, letter, color |
| Part | id, type, number, name, at, angle, normal, mirrored, tank, connectorName, symbolSize, visibleLength, parentPort, namePosition, size, pressureRating, length, makerModel, ratedFlow, ratedHead, dischargePressure, setPressure, pressureRange, temperatureRange, flowRange, levelRange, conductivityRange, filterRating, bore, largeEndSize, smallEndSize |
| Section | id, name, members, extraMembers, outline, collapsed, box, portNames, bends |
| Close-up offsets | at, size, bends, from, to |
| Note | id, kind, at, width, height, fill, stroke, weight, dashed, noOutline, textPosition, textSize, text, layer |
| Junction | id, at |
| Line | id, from, to, bends, fluid, size, material, pressure, pressureRating, length |
| End alternatives | part, port, junction, point, parentPort, use |
| State | id, name, set, levels, flows |
| Library | types, symbols, naming |
| Naming | style, letters, area |
| Value entry | value, marks |
| Revision | label, date, author, changes, content, snapshot, drawingId |
| Revision snapshot | parts, junctions, lines, states, fluids, children, fields, header |
| Parent port | id, name |
| Child use | kind, id, drawingId, revision, date, check, copy, display, states, layout |
| Child copy | kind, copy, drawing |

Use `"format":"fluiddraw"` and numeric `"version":1`. Give the drawing a title. The symbol style is `custom` (default), `iso1219` or `isa`. The four `lastId` counts record the highest numbers issued, including deleted items. The reader supplies omitted counts. Omit revisions or use an empty list for a drawing without saved revisions. Use an empty list for a drawing without children. The library holds the drawing's own types and any replacement symbols. Naming style is `fluiddraw-3`, `fluiddraw-2`, `fluiddraw`, `isa` or `iso`. Write `fluiddraw-3` in a new file. It gives a water pump the name WP-001, a water valve WV-001, an air valve AV-001 and an air solenoid valve ASV-001. A check valve is CV-001 with every fluid. A water filter or a water wye strainer is WF-001. `fluiddraw-2` is the same, but a water check valve is WCK-001, a water filter is WFL-001, and a water wye strainer is WSTR-001. `fluiddraw` has earlier letters, such as WPU and WBV, and is the style of a file that names no style. When a drawing with one of these two earlier styles gets a new part, its style changes to `fluiddraw-3`, and the parts that it has keep their names as typed names. The letters object maps part types to replacement codes. The area digit is 0 through 9. Omit the part name to get a suggested name from its number, fluid and naming settings. Omit its number to allocate one.

A section groups parts of this drawing. Each member belongs to one section. The optional `outline` is the identifier of a rectangle note. Without it the footprint encloses the member bodies with a 10-unit margin. A group of junctions connected directly by pipes belongs to the section if it reaches at least one member and every branch ends at a member of that same section. If some branches end at a loose end or an outside part, the junctions of the group that lie in the footprint and touch each other belong to the section only when two or more of their pipes go to the section and no more than that number go out of it. A pipe belongs when both ends belong. Notes completely inside the footprint belong too. In overlapping footprints each outline belongs to its own section and other notes belong to the first matching section in file order.

The optional box stores its center `at` and its `width` and `height` in page units. Port names and collapsed pipe bends are keyed by boundary pipe identifier. Ports follow the sides and order in which the drawn pipes leave the footprint, including automatic routes around other parts. Each port serves one existing pipe. Connect new branches to the pipe. A dropped ungrouped part joins the first open rectangle outline that completely contains its body. Moving a box moves its members, internal junctions, pipes and notes together.

The optional `extraMembers` list records members that the rules above would miss or place on the wrong side of a boundary. For example, `"extraMembers":["note1","j5","l15"]` keeps a note, a junction and the loose end of a pipe in the section. Each identifier must refer to an existing note, junction or pipe with a loose end. List each item once in only one section. An outline already belongs to its section. Assign these items before grouping junctions or checking footprints. Omit the list when the drawing needs no exceptions.

The optional `closeUp` object stores how far visible items move when sections collapse. All coordinates in the drawing stay in the open drawing's coordinate system. Add each offset in the collapsed view only. For example, `"closeUp":{"at":{"p3":[-420,0]},"size":{"frame":[-420,0]}}` moves part p3 left by 420 units and makes the rectangle frame 420 units narrower.

Each field maps item identifiers to offsets in multiples of 10 page units. Use `at` for parts, section boxes, junctions and notes, and `size` for changes in rectangle width and height. For a pipe, `bends` lists one offset per fixed bend in order. Use the section's saved bends for a boundary pipe. The `from` and `to` fields move loose ends. Missing offsets are zero. An empty object keeps the current positions.

When the set of collapsed sections changes, calculate new offsets. Omit `closeUp` when all sections are open. Other edits keep the offsets. A new item in the collapsed view takes the offset of the nearest visible item. A drawing with collapsed sections and no `closeUp` gets offsets in memory when it opens. They are saved with the next edit.

Use `make_section` with a name and member part references or an outline identifier. Use `set_section` with a section identifier to change its name, members, collapsed setting or port names. Both operations accept `extraMembers`. Pass an empty list to `set_section` to clear it. Use `remove_section` to keep its parts and remove their grouping. The render command accepts `--sections open` to show the contents of every section at the original positions.

Each fluid has an identifier, display name and a naming prefix of one to three characters. The optional color can be a named theme color, a three- or six-digit hex color starting with #, or `ink` for the drawing line color. Use `set_fluid_color` with `fluid` and `color` to change an existing fluid. An omitted or empty fluid list supplies water and compressed air. Each line uses a fluid identifier. The fluid of a path passes through junctions and inline parts. At an off-page connector, the path continues at a connector of the same name. It stops at tank ports and disconnected couplings.

The optional part position `at` is [x,y] in page units. Omit it to place the part automatically. Reading the file keeps supplied positions and reports how many parts it placed. Right and down are positive. Use up to six decimal places and coordinates from −10000000 to 10000000. The editor grid is 10 units. Angles are clockwise 0, 90, 180 or 270 degrees. Each line end is exactly one of {"part":"p1","port":"out"}, {"junction":"j1"} or {"point":[80,20]}. A point is a loose end. A crossing or coincident point makes no connection. Every junction needs a line. Bends are interior [x,y] points in order. An empty or omitted list selects automatic routing.

Use `{"op":"layout"}` to tidy the current drawing or add `"mode":"arrange"` to place it again. Either command accepts a selection such as `"parts":["Supply","p3"]`. Touching parts, frame contents, and notes on a part keep their relative positions. Touching notes follow the same owner. Loose ends and independent notes stay fixed. Tidy can slide a branch junction along a header to straighten a run. An `add_part` operation with neither `at` nor `from` places the new part in free space.

A point end can have `"use":"supply"` or `"use":"drain"`. A loose end without a mark or parent port is unfinished. Moving the end keeps its mark. Connecting it to a port or junction removes the mark. A parent pipe takes precedence over a child end mark while the pipe is connected there.

Set a mark with `{"op":"set_line","line":"l3","toUse":"supply"}`. Use `fromUse` for the other end and `null` to clear a mark. A `connect` operation accepts a marked point such as `{"point":[0,0],"use":"drain"}`. Copying line data does not change the marks of the ends.

| Part type | Port names | State positions (initial first) |
| --- | --- | --- |
| pump | in, out | running, stopped |
| aodd-pump | in, out, air | running, stopped |
| tank | top, bottom, left, right | none |
| filter | in, out, top | none |
| last-chance-filter | in, out, inlet gauge, outlet gauge | none |
| water-softener | in, out | none |
| reverse-osmosis-unit | RO in, RO out, Reject, Flush | none |
| ball-valve | a, b | open, closed |
| automated-ball-valve | a, b | open, closed |
| three-way-ball-valve | a, b, common | a, b |
| solenoid-valve | in, out | closed, open |
| check-valve | in, out | none |
| relief-valve | in, out | closed, open |
| pressure-reducing-valve | in, out | none |
| pressure-gauge | process | none |
| temperature-gauge | process | none |
| flow-meter | in, out | none |
| flow-sensor | in, out | none |
| conductivity-sensor | process | none |
| level-transmitter | process | none |
| pressure-transducer | process | none |
| differential-pressure-sensor | low, high | none |
| flexible-hose | in, out | connected, disconnected |
| hose-reel | in, out | none |
| pipe-cap | in | none |
| reducer | in, out | none |
| off-page-connector | port | none |
| qd-coupling | in, out | connected, disconnected |
| orifice | in, out | none |
| muffler | in | none |

### Water system parts and notes

The pressure reducing valve (`PRV`, or `PCV` in ISA naming) regulates pressure at `out`. Fluid enters at `in`. The valve adjusts itself and has no selectable position.

The wye strainer (`last-chance-filter`) fits in a pipe through `in` and `out`. All four ports share one fluid path. Either gauge port can stay open.

The air-operated double diaphragm (AODD) pump keeps its air inlet separate from its liquid inlet and outlet. The three-way ball valve connects common to the selected leg. All three ports share one fluid. The orifice restricts flow. The muffler vents to the room and ends the path.

The automated ball valve has the same symbol sizes and positions as the ball valve. Set `normal` to `open` for normally open (NO) or `closed` for normally closed (NC).

The reverse osmosis unit fits in a pipe through `RO in` and `RO out`. Point at the unit to see Feed, Product, Reject and Flush beside their ports. All four ports share one fluid setting. Connect or cap `Reject` and `Flush` to clear their open-port warnings.

Set the optional boolean `mirrored` to reflect a part across its local vertical axis before rotation. Text stays readable. The page flips a part left to right or top to bottom with `mirrored` and `angle` together.

The optional part field `visibleLength` sets the length of a `flexible-hose` on the drawing, as an even number of grid steps from 2 to 200. Without the field it is 4. It does not change the value `length`. The hose reel has an inlet at the hub and an outlet on its border.

The optional part field `tank` contains `width` and `height` in whole grid steps (2 through 1000). At zero rotation the left and top edges are minus half the corresponding dimension, rounded toward zero in grid steps. Choose a `shape` from `box` (closed box), `vertical` (low dome), `dished` (domed top and bottom), `cone` (cone bottom), `basin` (open basin), `horizontal` (slightly rounded ends), and `flat-ends` (horizontal with flat ends). Set `doubleWall` to true for an inner wall in the FluidDraw style. If the drawing replaces the tank symbol in its library, choosing a look for one tank sets `useLook` to true. Older tanks keep the library symbol until a look is chosen. Set `holdsLiquid` to false for a vessel that drains at once, such as a wash chamber or a sink. Its ports then share no liquid. Without the field, the tank holds liquid. Every tank ends a fluid path. An earlier file can have `use` in its place: `washed` is read as `holdsLiquid` false, and `holds-water` as true. Each entry in `ports` has a unique `name`, a `side` (top, bottom, left, or right), and a signed integer `place` in grid steps from the part origin along that side. Positive offsets go right or down before rotation. A tank without this object keeps its original symbol and ports.

The optional `capacity` is a volume such as `"5,000 gal"`, `"950 L"`, or `"8 m³"`. A bare number in a file or tool call uses US gallons. Set `showCapacity` to true to show the value in its saved unit. Omit `capacity` in the replacement tank object to clear it. The rendering tool accepts `units` (`as typed`, `metric`, or `US`), or `--units` on the command line.

Use `configure_part` with a part identifier and the new tank object. Resizing keeps the left and bottom edges in place on the drawing. The default side ports of a configurable tank are in the middle. Shrinking the tank moves ports to the new border and reports displaced ports. Stacked tanks can share a border. When two tanks dock, the connecting line is one grid step long. To preserve connections when renaming a port, include `renamedPorts` with the old name as key and the new name as value. Each surviving port needs a distinct name. Removing a port leaves the attached ends at its old coordinates.

The optional part field `namePosition` sets the side of the part for its name: `above`, `below`, `left`, or `right`. The side refers to the page and does not turn with the part. The name stays on that side, and other names go around it. It can slide along the side to clear a pipe. Without this field FluidDraw finds a clear side. The field works with `add_part` and `configure_part`. Use `automatic` in `configure_part` to remove it.

The optional `connectorName` joins off-page connectors with exactly the same nonempty name. This name is separate from the part tag. The optional part field `symbolSize` accepts `normal`, `small`, or `smallest` for either ball valve and `normal` or `small` for a pressure gauge. The small gauge is 60 percent of its normal size. The ports stay in place when the size changes. Both fields work with `add_part` and `configure_part`. A flexible hose accepts the same length values as a pipe through `set_part`. A reducer can join different pipe sizes. A disconnected quick-disconnect coupling or flexible hose stops flow. FluidDraw shows a disconnected hose as a dashed line. A hose without a position in the file is connected. A pressure transducer reads gauge pressure relative to the surrounding air.

Each item in `drawingNotes` has its own identifier in the same space as parts and lines. Choose `text`, `rectangle`, `ellipse`, or `line` for the kind. The point `at` is the top left corner or the start of a line. Width and height are page units. For lines they are signed offsets to the end. Fill and stroke accept fixed hex colors and named theme colors. Use `none` for an empty fill or `ink` for the drawing line color. The theme names start with `tint-` for backgrounds or `line-` for strokes, followed by `gray`, `blue`, `teal`, `green`, `amber`, `red`, or `purple`. For example, `tint-blue` changes with the theme in the editor and in exported images. Weight and text size are positive page units. Set `dashed` to true for a dashed outline. Set `noOutline` to true to hide the outline of a text box, rectangle, or ellipse. To position text in a box, set `textPosition` to a vertical position (`top`, `middle`, or `bottom`) and a horizontal position (`left`, `middle`, or `right`), joined by a hyphen. For example, `bottom-right` places the last row near the lower right corner. Files without this field keep their original text layout. The default layer is `front` for text and `back` for rectangles, ellipses, and lines. Later notes in a layer draw over earlier ones. The edit operation `put_note` takes a note with id, kind, at and optional properties. It creates or updates that identifier. An explicit layer also sends the note to the back or front. Revisions store notes with the drawing fields.

### Drawing symbols

Each object in `library.types` defines an own type. Give a new type an unused permanent `id` and display `name`. In an older drawing, an own type takes precedence over a built-in with the same identifier. The library adds “ (own)” to a tile when its name matches a built-in name. Set `group` to `pumps-tanks`, `valves`, `instruments`, `treatment`, `fittings` or `own` (Own symbols). Set `letters` to the default naming code, such as `HX`. Each naming style can use the drawing's naming table to override that code. The optional `basedOn` identifier records where a design came from. The copy can change independently.

Use `bounds` with numeric fields `x0`, `y0`, `x1` and `y1` in increasing order on each axis. Give each port a distinct `name`, an `at` point on the 10-unit grid on the border, and a `direction` such as `[-1,0]` pointing straight out. List the port names that share fluid in each entry of `paths`. For example, `[["water-in","water-out"],["glycol-in","glycol-out"]]` keeps both fluids separate. An omitted list connects all ports. An empty list isolates them. A port omitted from the list is isolated. Set `endsPath` to true for a part where a pump can discharge, such as a tank.

Each optional position in `positions` has an `id`, a `name` and a color `role` of `go`, `stop` or `none`. Its optional `normal` text labels a hardware normal position. The first position is the initial position. Optional position `paths` list the groups of ports open to each other. Each port can appear in at most one group per position. A port outside all groups is closed. Without position paths, a stopped valve or coupling blocks flow and other parts use their fluid paths.

The `shapes` array draws in order at zero rotation. An own type uses it in every style. For a changed built-in symbol, add one object to `library.symbols` with `type`, `style` and `shapes`. A type and style pair can appear only once. Both forms use the same shape fields.

- A `polyline` has at least two `points`. A line, polygon, circle, or path can have `"dash":true` for the standard dashed outline. To set the dash and gap lengths in drawing units, supply two positive numbers, such as `"dash":[5,4.5]`.
- A `polygon` has at least three `points` and a `fill`.
- A `circle` has a `centre` point, positive `radius` and `fill`.
- A `path` has a `start` point, `fill` and one or more `steps`. A straight step is an end point. An arc has `to`, positive `radius` and boolean `clockwise`. Use `"closed":true` to close the path.
- A `text` shape has an `at` point, positive `size` and plain `text` of up to 120 characters. It stays horizontal when the part turns.

Use `none`, `ink`, `panel`, `body`, `go` or `stop` for a fill. The `go` and `stop` fills use the theme's open and closed colors in every position. The body fill takes the position color. An optional `fillIn` object selects fills by position identifier. Any shape can use `in` to list the positions in which it appears. Omit it to show the shape in all positions.

A drawing can have 256 own types. Each type can have 64 ports and 64 positions. Each symbol needs 1 to 256 shapes inside its bounds. Each point or step list has at most 256 entries, with 4096 points in total per symbol. Symbol coordinates range from -10000 to 10000. Unknown fields stay in the file. Earlier reserved entries with a type and a list of port names stay as data without adding a usable type.

Supply a drawing path to `list_part_types` or run `fluiddraw types drawing.fluid.json` to list that drawing's types.

Programs send `add_type` or `change_type` with a complete definition in `type`. To delete an unused type, send `delete_type` with its identifier in `type`. Use `set_symbol` with `type`, `style` and `shapes`, or `restore_symbol` with `type` and `style`. Moving a port moves its line ends. Removing a port leaves loose ends at its previous location. Parts in a removed position take the first remaining position in each state. The [heat exchanger example](../examples/heat-exchanger.fluid.json) contains a complete definition and two independent fluid circuits.

For `change_type`, the optional `renamedPorts` object maps old port names to new names. For example, `"renamedPorts":{"A":"B","B":"A"}` swaps the names and keeps the lines attached to their original ports. Each new name can have only one original port. Other ports keep their lines if their names still match and are free. The operation refuses a change that joins different fluids. If only one joined circuit has a fluid, its fluid fills the joined path.

Use `delete` with `id` to remove a note, part, line, or junction. When a part in a pipe is deleted, the pipe closes again if both sides carry the same fluid. The first line keeps its values, and a message names the values that were removed.

Deleting a reducer between different pipe sizes leaves both ends loose.

This edit adds a pump and connects its outlet to a tank.

```json
[
  {"op":"add_part","type":"pump","at":[0,0]},
  {"op":"add_part","type":"tank","at":{"right_of":"P-001","gap":80}},
  {"op":"connect","from":{"part":"P-001","port":"out"},"to":{"part":"TK-001","port":"left"},"fluid":"water"}
]
```

### States and values

A state can store `flows` by line identifier, for example `"flows":{"l1":"20 gpm"}`. Each value is a positive number with a pump flow unit, such as gpm, L/min or m³/h. A missing entry follows the default state. A split keeps the rate on the piece with the original identifier. Deleting a pipe removes its entries.

Use `{"op":"set_flow_rate","state":"Wash","line":"l1","rate":"20 gpm"}` to set the rate or supply `null` to clear it. The drawing labels entered rates on flowing pipes. Where one flowing pipe at a junction or open path has an unknown rate, FluidDraw calculates it from the other rates. Calculated rates affect animation and stay out of the file.

A state can store `levels` by tank identifier. A number from 0 to 100 measures the percentage of the inside height. For example, `"levels":{"reject":{"from":90,"to":10,"seconds":10}}` drains the Reject tank for ten seconds and holds it at 10%. Seconds must be greater than zero. A missing entry follows the default state. When neither state sets a level, the tank keeps its usual symbol. Washed tanks also accept a level. The tint uses the most frequent connected liquid, or the water color if no liquid is set. Air and nitrogen do not count as liquids. Tank levels do not affect flow.

Programs can use `{"op":"set_level","state":"Nominal","part":"Product","level":100}`. Supply a timed object to animate the level or `null` to clear the entry. SVG export shows the final level. Open the [product and reject tank example](../examples/tank-levels.fluid.json) to see the three states.

`fluiddraw describe` lists flow for each state. `fluiddraw flow drawing.fluid.json --state Run` returns JSON for one state. Omit the state to use the default. In the Model Context Protocol (MCP) server, call `describe_schematic` with `flow` set to a state name or identifier, or to `true` for the default.

The `lines` object reports `forward` (from the stored start to the end), `backward`, `none`, or `uncertain`. The `parts` object reports `in`, `out`, `none`, or `uncertain` by port. Child identifiers include their use path, such as `p5/l3`. Directions come from the pumps, valves, tanks and supplies in the selected state. A line is uncertain when the direction or presence of flow depends on the assumed resistances and heads, or the one-way valves do not settle. The result gives no flow amounts.

The first state is the default. Its set object maps **part identifiers** to positions. A missing default entry uses the first position of the type. Later states inherit missing entries from the default. A ball or solenoid valve can have a hardware normal position of open or closed. A check valve passes flow from in to out.

Values keep their typed text and unit. Supply one string, an object such as `{"value":"15 psig","marks":["design"]}`, or an ordered array of entries. Omit empty fields. The standard marks are design, measured and approximate. Declare other marks in extraMarks. Material and makerModel are text.

- **Length and size** accept µm, mm, cm, dm, m, km, in, ft, yd, and mi. Size also accepts nominal diameter (`DN 25`) and nominal pipe size (`NPS 1`).
- **Tank capacity** accepts µL, mL, cL, dL, L, hL, kL, ML, gal, imp gal, qt, pt, fl oz, cup, bbl, and acre-ft. Each length unit also has a cubic form, from µm³ to mi³.
- **Pressure and pressure rating** accept psi, ksi, psf, Pa, hPa, kPa, MPa, mbar, bar, atm, torr, mmHg, inHg, mmH2O, cmH2O, inH2O, ftH2O, mH2O, and kgf/cm².

Write the number and unit together as text. Fractions and mixed numbers such as `1 1/2 in` work. Length also accepts feet and inches together, such as `5' 6"`. Capacity accepts US thousands separators. The other dimensions accept an unambiguous decimal comma. Size, length, and capacity must be zero or more.

Unit names and plurals work, including `US gallons`, `cups`, `cubic inches`, and `inches of water`. For example, `in^3`, `in3`, `cu in`, and `in³` denote the same unit. Case matters for prefixes. Use `mL` for milliliters and `ML` for megaliters. FluidDraw refuses ambiguous `Ml` and unsupported millipascals (`mPa`).

Liquid measures are US measures except `imp gal`, the imperial gallon. One oil barrel is 42 US gallons. One acre-foot is 43,560 international cubic feet. Water and mercury columns use conventional densities of 1,000 and 13,595.1 kilograms per cubic meter and standard gravity of 9.80665 meters per second squared. [NIST Guide to the SI, appendix B](https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication811e2008.pdf)

Append `g` for gauge, `a` for absolute, or `d` for a pressure difference. For example, `bar(g)`, `barg`, and `bar gauge` all mean `bar g`. A bare pressure unit leaves the reference unspecified. The editor offers conversions between gauge and absolute readings using `atmosphericPressure`, which defaults to 14.696 psia. A pressure difference can convert to another difference. An unspecified reference has no conversion button.

Absolute pressure must be zero or more. Gauge pressure can reach a full vacuum. If the typed number equals the vacuum limit rounded to the last place typed, it represents zero absolute pressure. At the default atmosphere, `-14.7 psig` and `-1.01 bar g` both convert to `0 psia`. Selecting a unit in the editor keeps the number. The Convert button changes the number to keep the physical value. For nominal pipe sizes the button uses matching DN and NPS table entries.

**Revision history**

The revisions array runs from oldest to newest. Each block has a unique text label, a timestamp with a time zone, optional author text, and an ordered list of change sentences. FluidDraw writes dates in Coordinated Universal Time. The word `now` refers to the working drawing. The suggested label starts at the number of saved revisions plus one and skips labels already in use. If an edit changes suggested part names, the editor lists their names in the latest readable revision and their proposed names. Clear a checkbox to keep that part's old name, or choose **Keep all old names**. The editor stores each old name you keep on its part.

Each block appends new records to `content`. Number the records from zero across all blocks in file order. The integer `snapshot` points to the record for the complete drawing. Each of its six lists points to an ordered array of group numbers. Each group holds up to 32 record numbers. Empty lists have no groups.

The snapshot's `fields` object maps the remaining drawing fields, except revisions, to their record numbers. The library record maps its fields the same way. Its type and symbol lists use groups, with a separate record for each definition. Naming, units, and other settings each have their own record. Earlier version 1 snapshots use a single `header` record for the remaining drawing fields. FluidDraw reads both layouts in the same file.

Identical records can be reused across revisions. Changing one part can add a part record, its group, the list of groups, and the snapshot. Adding a part can also change the identifier counts and state records. Older blocks keep their text. If a saved drawing cannot be decoded, FluidDraw keeps its block and uses the newest readable revision for the next comparison of changes.

In the editor, turn on **Show moved parts** to include part moves in the comparison list. The `compare` tool includes part moves by default.

**Child schematics**

A part of type `@schematic` has the use ID, name, position and angle. In `children`, a `child-use` record refers to this part by ID. It names the source drawing ID, saved revision label and date. Its `copy` is the number of a `revision-copy` record in the same file. That record contains the drawing without revision history. Copies appear before their uses. Nested copies share the same pool. Older, unrecognized entries in the reserved list are preserved.

The check code is 32-bit FNV-1a over the UTF-16 code units of the canonical FluidDraw text of the standalone copy, written as eight lowercase hexadecimal digits. A revision carries a permanent drawing ID. For older revisions FluidDraw derives an ID from the first revision's date and content.

Use `block` or `in-place` for display. The `states` object maps parent state IDs to child state IDs. An omitted choice uses the first state of the child. In-place layout records part positions before and after expansion and any adjusted line bends so collapse can restore them.

An open point end or an off-page connector can carry `"parentPort":{"id":"feed","name":"Inlet"}`. A line in the parent uses `{"part":"skidA","port":"feed"}`. Renaming Inlet keeps that connection. A path such as `skidA/stageB/p3` identifies a part through two uses. Each ID is local to its drawing.

**A tank with a pressure gauge**

```json
{"format":"fluiddraw","version":1,"title":"Tank pressure","parts":[{"id":"p1","type":"tank","at":[0,0]},{"id":"p2","type":"pressure-gauge","at":[0,-100]}],"lines":[{"id":"l1","from":{"part":"p1","port":"top"},"to":{"part":"p2","port":"process"},"fluid":"water","pressure":{"value":"15 psig","marks":["measured"]}}],"states":[{"id":"s1","name":"Default State","set":{}}]}
```

**A circulating loop with a shutdown state**

```json
{"format":"fluiddraw","version":1,"title":"Circulation","parts":[{"id":"p1","type":"tank","at":[0,0]},{"id":"p2","type":"pump","at":[150,20]},{"id":"p3","type":"ball-valve","at":[300,20],"normal":"open"}],"lines":[{"id":"l1","from":{"part":"p1","port":"right"},"to":{"part":"p2","port":"in"},"fluid":"water"},{"id":"l2","from":{"part":"p2","port":"out"},"to":{"part":"p3","port":"a"},"fluid":"water"},{"id":"l3","from":{"part":"p3","port":"b"},"to":{"part":"p1","port":"top"},"fluid":"water"}],"states":[{"id":"s1","name":"Default State","set":{"p2":"running","p3":"open"}},{"id":"s2","name":"Shutdown","set":{"p2":"stopped","p3":"closed"}}]}
```

Use double quotes and unique keys. Omit comments and trailing commas. Use a port name from its type and an identifier from the same file. Keep pressure separate from pressureRating. Supply a pressure reference before comparing ratings. Moving a symbol changes its location. Reversing a check valve connection requires changing the connected ports.
