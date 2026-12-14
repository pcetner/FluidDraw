# FluidDraw schematic format, version 1

Save one JavaScript Object Notation (JSON) object as UTF-8 text in a file ending in `.fluid.json`. The table lists the fields in each object. An identifier is permanent. Use 1 to 64 letters, digits, hyphens or underscores. Parts, junctions and lines share an identifier space. States and fluids each have their own space. Preserve unknown fields.

| Object | Fields |
| --- | --- |
| Drawing | format, version, title, style, lastId, fluids, atmosphericPressure, extraMarks, parts, junctions, lines, states, revisions, children, library |
| Last identifiers | part, junction, line, state |
| Fluid | id, name, letter, color |
| Part | id, type, number, name, at, angle, normal, size, pressureRating, makerModel |
| Junction | id, at |
| Line | id, from, to, bends, fluid, size, material, pressure, pressureRating, length |
| End alternatives | part, port, junction, point |
| State | id, name, set |
| Library | types, symbols, naming |
| Naming | style, letters, area |
| Value entry | value, marks |

Use `"format":"fluiddraw"` and numeric `"version":1`. Give the drawing a title. The symbol style is `custom` (default), `iso1219` or `isa`. The four `lastId` counts record the highest numbers issued, including deleted items. The reader supplies omitted counts. Use empty arrays for reserved revisions, children, library types and symbols. Naming style is `fluiddraw`, `isa` or `iso`. The letters object maps part types to replacement codes. The area digit is 0 through 9. Omit the part name to get a suggested name from its number, fluid and naming settings. Omit its number to allocate one.

Each fluid has an identifier, display name and a naming prefix of one to three characters. The optional color is a three- or six-digit hexadecimal color starting with #. An omitted or empty fluid list supplies water and compressed air. Each line uses a fluid identifier. The fluid of a path passes through junctions and inline parts and stops at tank ports.

Give each part an `at` position [x,y] in page units. Right and down are positive. Use up to six decimal places and coordinates from −10000000 to 10000000. The editor grid is 10 units. Angles are clockwise 0, 90, 180 or 270 degrees. Each line end is exactly one of {"part":"p1","port":"out"}, {"junction":"j1"} or {"point":[80,20]}. A point is a loose end. A crossing or coincident point makes no connection. Every junction needs a line. Bends are interior [x,y] points in order. An empty or omitted list selects automatic routing.

| Part type | Port names | State positions (initial first) |
| --- | --- | --- |
| pump | in, out | running, stopped |
| tank | top, bottom, left, right | none |
| ball-valve | a, b | open, closed |
| solenoid-valve | in, out | closed, open |
| check-valve | in, out | none |
| relief-valve | in, out | closed, open |
| pressure-gauge | process | none |
| temperature-gauge | process | none |
| flow-meter | in, out | none |
| filter | in, out | none |

The first state is the default. Its set object maps **part identifiers** to positions. A missing default entry uses the first position of the type. Later states inherit missing entries from the default. A ball or solenoid valve can have a hardware normal position of open or closed. A check valve passes flow from in to out.

Values keep their typed text and unit. Supply one string, an object such as `{"value":"15 psig","marks":["design"]}`, or an ordered array of entries. Omit empty fields. The standard marks are design, measured and approximate. Declare other marks in extraMarks. Material and makerModel are text.

Size and length accept millimeters (mm), centimeters (cm), meters (m), inches (in) and feet (ft). Size also accepts nominal diameter (DN 25) and nominal pipe size (NPS 1). Length accepts feet and inches together. Fractions such as 1/2 in are valid. Pressure units are pounds per square inch (psi), bar, kilopascals (kPa), megapascals (MPa), pascals (Pa), inches of mercury (inHg) and millimeters of mercury (mmHg). Append g for gauge, a for absolute or d for a difference. Examples include psig and bar g. A bare pressure unit leaves the reference unspecified. Gauge-to-absolute conversions use atmosphericPressure, which defaults to 14.696 psia.

**A tank with a pressure gauge**

```json
{"format":"fluiddraw","version":1,"title":"Tank pressure","parts":[{"id":"p1","type":"tank","at":[0,0]},{"id":"p2","type":"pressure-gauge","at":[0,-100]}],"lines":[{"id":"l1","from":{"part":"p1","port":"top"},"to":{"part":"p2","port":"process"},"fluid":"water","pressure":{"value":"15 psig","marks":["measured"]}}],"states":[{"id":"s1","name":"Default State","set":{}}]}
```

**A circulating loop with a shutdown state**

```json
{"format":"fluiddraw","version":1,"title":"Circulation","parts":[{"id":"p1","type":"tank","at":[0,0]},{"id":"p2","type":"pump","at":[150,20]},{"id":"p3","type":"ball-valve","at":[300,20],"normal":"open"}],"lines":[{"id":"l1","from":{"part":"p1","port":"right"},"to":{"part":"p2","port":"in"},"fluid":"water"},{"id":"l2","from":{"part":"p2","port":"out"},"to":{"part":"p3","port":"a"},"fluid":"water"},{"id":"l3","from":{"part":"p3","port":"b"},"to":{"part":"p1","port":"top"},"fluid":"water"}],"states":[{"id":"s1","name":"Default State","set":{"p2":"running","p3":"open"}},{"id":"s2","name":"Shutdown","set":{"p2":"stopped","p3":"closed"}}]}
```

Use double quotes and unique keys. Omit comments and trailing commas. Use a port name from its type and an identifier from the same file. Keep pressure separate from pressureRating. Supply a pressure reference before comparing ratings. Moving a symbol changes its location. Reversing a check valve connection requires changing the connected ports.
