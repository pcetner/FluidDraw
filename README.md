# FluidDraw

FluidDraw is a browser tool and a code library for drawing fluid system schematics, with parts such as pumps, valves, gauges, and filters. FluidDraw is a sister project to [ThermoDraw](https://github.com/pcetner/ThermoDraw).

**[Open FluidDraw](https://pcetner.github.io/FluidDraw/editor/)**. There is nothing to install and no account.

Your drawings stay in your browser on your device. FluidDraw does not upload them. If you clear the browser data, they are deleted, so export a copy of each drawing that you want to keep.

FluidDraw is free for noncommercial use under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). Commercial use needs a [separate license](COMMERCIAL-LICENSE.md). The bundled fonts have their own license, listed in [NOTICE](NOTICE).

Step 7 adds a command-line tool and program access to drawing files. The page has 29 built-in parts in three symbol styles. The symbol sheet (`symbols.html`) shows the three drawings for each part and records which sources were checked. A drawing can have several named states, such as "Drain mode", and the page shows which valves and pumps change between two states. Each part has a name such as WBV-001, which FluidDraw suggests from the fluid of the line, the letters of the part type and a number. You can type another name, and the settings have the letters, the number range and the fluids. The browser saves each drawing, and you can download a drawing as a text file and open the file again. Open [the water system example](examples/library-parts.fluid.json) to try stacked tanks, instruments, linked connectors, hose fittings, and an air-operated double diaphragm pump with a three-way supply and vent valve, an orifice, and a muffler.

Open the drain-mode example and select the water line leaving the pump. Its properties include both design and measured pressures. Click a value to edit it. “Copy line data” copies the size, material and pressure rating to each line you click. Done ends the run, and Undo takes it back.

The file keeps each part or line on one line of text. For example, `"size": "1 in"` keeps the typed size, and `"pressure": {"value": "150 psig", "marks": ["design"]}` keeps a marked pressure. A list holds several entries. Drawing settings include the fluids, line colors, atmospheric pressure and extra marks.

To run the test page, install [Node.js](https://nodejs.org) 22.12 or later and run these commands in this folder:

```
npm install
npm run dev
```

Then open http://localhost:5180 in a browser.

- [docs/plan.md](docs/plan.md) contains the design and the build steps.
- [docs/requirements.md](docs/requirements.md) contains the requirements that the plan must satisfy.
- [Component options](docs/components.md) lists the values for each part and where the drawing uses them.
- [Exchange with other tools](docs/exchange.md) covers PDF drawing sheets and DEXPI, Proteus XML and EPANET exports.

## Page options and shortcuts

Press **?** to search shortcuts by action, key, or group. The **Mouse** group lists pointer actions. The gear in the top bar opens **Options**. Its default shortcut is **Ctrl+,** on Windows and **Cmd+,** on a Mac.

In **General**, choose a theme, label size, animation speed, and units for new values. The timed theme uses local time and starts with light at 07:00 and dark at 19:00. Reduced motion in the system settings turns off movement. You can also show or hide part names, flow, and the grid. Grid visibility and snapping are independent. With snapping off, parts and bends move in one-unit steps. Hold Alt during a drag to reverse snapping. Ports still connect at their exact positions.

In **Shortcuts**, select a key and press its replacement. Escape cancels. If another command uses the key in the same context, **Use it here** moves it to the selected command. **Reset** restores one command. **Reset all shortcuts** restores the defaults and offers **Undo**. The browser keeps these options across drawings and reloads. Label size applies to the editor. Exports use the standard label size.

For tank level movement, multiply the normal duration by the exported `animationFactor()` from `src/editor/options.ts`, or use the CSS variable `--animation-factor`. Both give zero when motion is off.

## Work with drawing files

Click a state to show it. Parts that change position briefly show a sand outline. Click the open state or right-click any state to open its menu. Press F2 to rename the open state. Escape closes the menu and returns focus to the state.

Choose **Export** → **PDF** to download a searchable cover and one landscape sheet per selected state. Choose Letter or Tabloid and include flow arrows if needed. The command-line equivalent is `fluiddraw export drawing.fluid.json --format pdf --paper tabloid --out drawing.pdf`. The server accepts the same options through `render_schematic`.

Parts can omit `at`. FluidDraw places them around parts that already have positions. Choose **Tidy the layout** to straighten runs or **Arrange again from the start** to place the drawing again. Both commands work on the whole drawing or on a right-click selection in one undo step. From the tool, run `node build/fluiddraw.js layout supply.fluid.json`. Add `--mode arrange` for a new arrangement or append part names to work on a selection.

Choose **New symbol** at the bottom of the parts library, or select a part and choose **Edit symbol**. Draw the outline, place the ports on the border, and use **Connected inside to** to set the fluid paths. **Save symbol** applies the changes in one drawing undo step. Select **Keep in my symbols** before saving to reuse the type in another drawing in this browser.

The drawing shows which pipes carry flow in the open state. Choose **Flow** beside the zoom buttons, or press W, to hide or show it. Arrows show the direction, also through a tank and along a hose, and pipes without flow are faint. If no pipe has flow, the pipes look as usual. The flow comes from the pumps, valves, tanks, and supplies. Select a pipe to enter its flow rate for this state. The drawing labels the rate when the pipe flows. FluidDraw calculates missing rates where the other pipes determine them and moves the beads faster on pipes with higher rates. If a pipe starts or ends at a source or a drain outside the drawing, select the pipe and mark that end as a supply or a drain.

Choose **Revisions** in the top bar. Edit the change list and choose **Save revision**, or press Ctrl+Alt+S. **Compare** shows changes on the drawing and in the file text. Choose **Done** to return to the drawing. **Open as a copy** starts a separate drawing from a saved revision.

From this folder, build the tool with Node.js 22.12 or later. These commands work in PowerShell and in a macOS terminal.

```sh
npm ci
npm run build:tool
node build/fluiddraw.js --help
node build/fluiddraw.js check examples/drain-mode.fluid.json
node build/fluiddraw.js describe examples/drain-mode.fluid.json
node build/fluiddraw.js render examples/drain-mode.fluid.json --state "Drain mode" --theme dark --out drain.svg
node build/fluiddraw.js new supply.fluid.json --title "Supply"
node build/fluiddraw.js types
node build/fluiddraw.js format
```

Save this list as `operations.json`. Use `add_part` with `from` to align the new port and connect it. Part and state references accept identifiers or page names.

```json
[
  {"op":"add_part","type":"tank","at":[0,0],"name":"Tank"},
  {"op":"add_part","type":"pump","name":"Supply","from":{"part":"Tank","port":"right"},"port":"in","gap":80,"line":{"size":"1 in"}},
  {"op":"add_part","type":"pressure-gauge","from":{"line":"l1","at":[70,20]},"side":"above"},
  {"op":"connect","from":{"part":"Supply","port":"out"},"to":{"part":"Tank","port":"bottom"},"material":"Stainless steel"},
  {"op":"set_line","line":"all","fluid":"water","pressure":{"value":"15 psig","marks":["design"]}}
]
```

```sh
node build/fluiddraw.js save_revision supply.fluid.json --label A
node build/fluiddraw.js edit supply.fluid.json operations.json
node build/fluiddraw.js compare supply.fluid.json A now
node build/fluiddraw.js revisions supply.fluid.json
node build/fluiddraw.js diff examples/drain-mode.fluid.json supply.fluid.json
```

For `save_revision`, pass an author with `--author` and edited change lines with `--changes`. Separate the lines with line breaks. Omit `--changes` to save the generated draft.

The first port of the new part is the default. Its port faces the source. You can give an `angle` that keeps the ports facing each other. The port gap defaults to 40 units. Smaller gaps increase to 40, and placement rounds outward to the 10-unit grid. For an unconnected part, use a point or body placement such as `"at":{"right_of":"Tank","gap":120}`.

For a gauge, give a grid point on a line and a side (`above`, `below`, `left` or `right`) across the line. In a separate `connect`, use `{"line":"l3"}` at either end to let the router choose a tee. It compares grid points on all segments using length, turns and crossings.

Supply `fluid`, `size`, `material`, `pressure`, `pressureRating` and `length` inside `line` on a connected `add_part`, or directly on `connect` and `set_line`. For `set_line`, give one line identifier, a list such as `["l1","l3"]`, or `"all"`. Fluid follows the connected path as it does on the page.

The filter skid has two pressure gauges and a bypass for filter changes. Open its drawing with **Open file**, or apply its operations to a new drawing in one edit. [Filter skid drawing](examples/filter-skid.fluid.json) · [Operations](examples/filter-skid.operations.json)

Use `-` for the operations file to read standard input. An edit returns the new identifiers, names and findings. A rejected operation cancels the entire list. A completed edit can contain schematic problems for the next edit to fix. Exit status 0 includes warnings, 1 indicates a drawing error or file failure, and 2 indicates incorrect use. The drain example has three open-port warnings for the pump inlet and port b on each ball valve.

Programs can import `newSchematic`, `read`, `write`, `operations`, `problems`, `describe`, `renderSvg`, `diff` and `diffText` from `./build/fluiddraw.js`. These functions operate on data in memory. For example, `read(text)` returns either `{ok:true,file}` or `{ok:false,problems}`. To install the local `fluiddraw` command, run `npm link` after building. The format reference includes two complete drawings. [File format](docs/format.md)

Each save writes a temporary file in the destination folder. Edits replace the old file by rename. Creation uses a hard link to publish a complete file only if its name is free. Creating drawings requires a file system that supports hard links. The standalone image shares the page's shapes, routing, colors and label placement. It estimates text width using the page's fallback because font measurements depend on the viewer.

## Child schematics

Mark a connector or open line end **Connection to the parent**, give it a port name, and save a revision. Drag the drawing from **Schematics** in another drawing's library. **Insert a schematic** reads a revision from a file. Each use has a name, display mode, and child state for each parent state.

EPANET, DEXPI and Proteus exports include each use of a child schematic, including nested children. Pipes connect through the parent ports, and each use shows its selected state.

Double-click a block or press Enter to open its saved revision. Use the path at the top or a parent part name beside a port to return. Ctrl+F searches the current schematic and its children. Ctrl+arrow follows a connection from the selected part. Try the [water system with two filter skids](examples/water-system-with-skid.fluid.json).

The command line and local server support `list_children`, `add_child`, `set_child_state`, and `set_child_display`. For example, `fluiddraw set_child_display loop.fluid.json "Filter skid A" in-place` expands one use. Check and describe include the contents of pinned revisions.

## Connect Claude to the local server

Build the tool first. The examples assume the project is in `C:\FluidDraw` on Windows or `/Users/you/FluidDraw` on macOS. They use its existing `examples` folder as the root. Substitute your actual absolute paths. To find the Node executable, run `node -p "process.execPath"`. Paths passed to tools are relative to the root unless absolute. Download a file from the browser, edit it with Claude, then reopen the file in FluidDraw.

**Claude Code.** Run the command for your system, then use `claude mcp list` to check the connection. [Claude Code setup](https://code.claude.com/docs/en/mcp)

Windows PowerShell

```powershell
claude mcp add --transport stdio fluiddraw -- "C:\Program Files\nodejs\node.exe" "C:\FluidDraw\build\fluiddraw.js" mcp --root "C:\FluidDraw\examples"
```

macOS

```sh
claude mcp add --transport stdio fluiddraw -- /opt/homebrew/bin/node /Users/you/FluidDraw/build/fluiddraw.js mcp --root /Users/you/FluidDraw/examples
```

**Claude Desktop.** Open Settings, Developer, Edit Config. Add the `fluiddraw` entry under `mcpServers`, save and restart Claude Desktop. The same JSON works in a Claude Code project file named `.mcp.json`. [Local server setup](https://modelcontextprotocol.io/docs/develop/connect-local-servers)

Windows (`%APPDATA%\Claude\claude_desktop_config.json`)

```json
{"mcpServers":{"fluiddraw":{"command":"C:\\Program Files\\nodejs\\node.exe","args":["C:\\FluidDraw\\build\\fluiddraw.js","mcp","--root","C:\\FluidDraw\\examples"]}}}
```

macOS (`~/Library/Application Support/Claude/claude_desktop_config.json`)

```json
{"mcpServers":{"fluiddraw":{"command":"/opt/homebrew/bin/node","args":["/Users/you/FluidDraw/build/fluiddraw.js","mcp","--root","/Users/you/FluidDraw/examples"]}}}
```

Ask Claude to describe `drain-mode.fluid.json` and draw its Drain mode state. The Model Context Protocol (MCP) server advertises fourteen tools and the complete edit schema. Use `revisions` to list saved revisions, `save_revision` to save one, and `compare` with `from` and `to` labels to read the differences. It uses one JSON-RPC message per line over standard input and output.
