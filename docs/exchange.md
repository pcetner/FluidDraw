# Export a drawing

Open **Export** and choose a format. DEXPI (Data Exchange in the Process Industry) exports a plant diagram. EPANET exports a water network for hydraulic simulation. Select a state, then choose **Download**. The result shows omissions and assumptions. **Copy the list** copies every message. Exchange runs on the local computer.

| Menu choice | File | Contents |
| --- | --- | --- |
| PDF | `.pdf` | Printable cover and one drawing sheet for each selected state |
| DEXPI | `.dexpi.xml` | DEXPI 2.0.1 engineering model, plant and diagram |
| DEXPI, older Proteus XML form | `.proteus.xml` | DEXPI piping and instrumentation diagram 1.4 in Proteus schema 4.2 |
| EPANET simulation (.inp) | `.inp` | EPANET 2.2 input for one water system in one state |

The FluidDraw file keeps the editable drawing, library, revisions and named states. DEXPI, Proteus and EPANET include the contents of every child use in its selected state, including nested children. Parent pipes connect through the marked ports. Part tags include the names of the enclosing uses. Both XML formats place the contents at the block's position and omit the block outline. These three formats omit drawing notes.

## PDF drawing sheets

Choose **Export** → **PDF**, select Letter or Tabloid, check the states to print, then choose **Download**. All states start checked. The browser remembers the last paper size. Select **Show flow arrows** to include flow for each state. If the drawing has a collapsed section, select **Show the parts of collapsed sections** to draw its parts, or add `--sections open` to the command. Children follow their saved block or in-place display.

The cover lists the sheets, fluid colors, part symbols and counts. A matching saved revision supplies its label, date, author and changes. Longer tables continue on additional cover sheets. Each state sheet uses the light drawing theme and includes a title block. Text stays selectable. Export notes identify characters the standard fonts had to replace and small print on Letter.

```sh
fluiddraw export drawing.fluid.json --format pdf --paper tabloid --flow show --sections open --out drawing.pdf
```

Use `--state "Drain mode"` for one state or `--states '["s1","s3"]'` for several. Sheets follow drawing order. Omit both options to export all states. The Model Context Protocol server accepts the same options on `render_schematic`. Give `states` as an array. Omitting `out` returns the PDF as `base64` with the export notes.

```json
{"name":"render_schematic","arguments":{"path":"examples/drain-mode.fluid.json","format":"pdf","paper":"letter","states":["Drain mode"],"flow":"show","out":"drain.pdf"}}
```

In the library, `exportPdf(file, {date, paper, states, flow, sections})` returns PDF bytes. Supply a JavaScript `Date` and a boolean for `flow`. Use `pdfExport` with the same options to receive both `bytes` and `notes`.

## Part mapping

Class names below apply to both XML formats. `PipingNode` represents a process port. A `MeasuringSystem` holds each one-port instrument. Its signal-generating function refers to the measuring system and a pipe fitting at its process port. An inline flow measurement is a piping component.

| FluidDraw part | DEXPI class | EPANET representation |
| --- | --- | --- |
| Pump | Pump | Directed pump with a head curve |
| Tank | Tank | One storage node for all connected water ports. A tank that holds no liquid has a separate terminal junction at each port. |
| Ball valve | BallValve | Throttle control valve, fixed open or closed |
| Automated ball valve | BallValve | Throttle control valve, fixed open or closed |
| Solenoid valve | OperatedValve | Throttle control valve, fixed open or closed |
| Check valve | CheckValve | Pipe with a check valve from inlet to outlet |
| Relief valve | SafetyValveOrFitting | Throttle control valve, fixed in the selected position. Pressure does not open it. |
| Pressure reducing valve | OperatedValve | Active pressure reducing valve (PRV) from inlet to outlet |
| Pressure gauge | OfflineMeasuringElement | Junction at the process port |
| Temperature gauge | OfflineMeasuringElement | Junction at the process port |
| Flow meter | FlowMeasuringElement | Junction joining the two ports |
| Flow sensor | FlowMeasuringElement | Junction joining the two ports |
| Conductivity sensor | OfflineMeasuringElement | Junction at the process port |
| Level transmitter | Transmitter | Junction at the process port |
| Pressure transducer | Transmitter | Junction at the process port |
| Filter | LiquidFilter | Junction joining the ports. Filter resistance is omitted. |
| AODD pump | Pump | Directed liquid pump with a head curve. The air inlet is separate. |
| Automated three-way ball valve | BallValve | Two throttle valves connect A and B to common. The selected leg is open and the other is closed. |
| Water softener | PipeFitting (general) | Junction with no modeled resistance. |
| Orifice | PipeFitting (general) | Junction with no modeled restriction loss. |
| Muffler | PipeFitting (general) | Terminal junction. Air systems are omitted. |
| Wye strainer | Strainer | One junction for the flow and gauge ports. Strainer resistance is omitted. |
| Reverse osmosis unit | PipeFitting (general) | Junction joining the ports. Membrane resistance and water recovery are omitted. |
| Flexible hose | Hose | Pipe using the hose length |
| Pipe cap | PipeFitting (general) | Terminal junction |
| Reducer | PipeReducer | Junction between the two pipe sizes |
| Off-page connector | FlowInPipeOffPageConnector or FlowOutPipeOffPageConnector | One junction for connectors with the same nonempty name |
| Hose reel | PipeFitting (general) | Junction. Reel resistance is omitted. |
| Quick-disconnect coupling | PipeCoupling | Throttle control valve, open when connected and closed when disconnected |
| Custom part, including a replacement for a built-in type | PipeFitting (general) | One junction per connected group of ports. Equipment behavior is omitted. |

Each general item gets a sentence naming the part. For example, “The hose reel WHR-001 was exported as a general item.” A flexible hose has a published `Hose` class. A pipe cap has no direct class in these specifications. A blind flange would imply a particular method of attachment.

## DEXPI data and graphics

Both specifications publish `Strainer` as a pipe fitting. [DEXPI 2.0.1 Strainer](https://dexpi.org/specification/2.0.1/html/models/Plant/Piping/Strainer.html) · [DEXPI 1.4 Strainer](https://dexpi.org/static/pid_specification_1.4/reference/Piping/Strainer.html)

DEXPI 2.0.1 lists no class specific to a pressure reducing regulator. FluidDraw uses `OperatedValve` because the diaphragm actuator operates the valve. The FluidDraw type identifies its pressure reducing function. [DEXPI piping classes](https://dexpi.org/specification/2.0.1/html/models/Plant/Piping/package-index.html)

| Drawing data | XML mapping |
| --- | --- |
| Part identity | Display tag, original identifier and FluidDraw type. Equipment uses `TagName`. Instruments have measuring system numbers. |
| Configured ports | Named piping nodes at the actual port positions. Equipment owns one nozzle per port. The first Proteus node is the graphical origin. Process ports start at index 1. |
| Size | The first size is the nominal diameter representation of the line segment. A piping node uses the attached line size, then the part size if needed. |
| Maker and model, pressure rating, material, length, other values | DEXPI 2.0.1 declares ordered string properties in a class extension and stores them on the part or pipe. Proteus uses string attributes in `DexpiCustomAttributes`. All entries retain their typed units, order and marks. Maker and model stay in their original combined field. |
| Line | One `PipingNetworkSegment` per drawn line, with a `Pipe` in DEXPI or a `CenterLine` in Proteus. End references identify the item and port. A loose end has coordinates and no item reference. A three-way junction is a pipe tee. |
| Fluid | The segment's `FluidCode` contains the drawing's fluid name. Networks group connected lines of the same fluid. |
| Off-page connection | The exact connector name and a reference to its partner in the same drawing or child use. Groups larger than two refer to the next connector in drawing order. The source and target follow the stored line direction. |
| Symbols | Rotated, mirrored and resized outlines, text and tag positions. Proteus stores local outlines in a shape catalogue. The current format groups diagram graphics with references to the plant objects. |
| State | Symbols show the selected state. Attached properties record the position and the hardware normal position when present. |

Page units represent schematic millimeters. The vertical axis points up in the exported diagram. Circles and arcs use short straight segments. Filled shapes and dashed outlines use the drawing's symbol style and the light-theme colors for the selected state. Pipes use their fluid colors. Manually routed lines use their bends. Automatic routes can differ from the editor's obstacle-avoiding routes. Diagram distances do not supply physical pipe lengths.

## EPANET systems and units

A supply end becomes a reservoir with a placeholder head of 5 in the selected length unit. A drain end becomes a terminal junction with zero demand. The export notes identify the placeholder supply head.

The exporter recognizes the fluid name **Water**, ignoring capitalization and surrounding spaces. It omits unknown fluids and other named fluids and lists each omitted system. With several water systems, choose one. The tool identifies a system by its first line identifier, taking parent lines first. A system entirely inside a child uses a path such as `skid1/feed`. A selection error lists the available identifiers.

Connected ports, junctions and matching off-page connectors determine the network. A crossing does not join pipes. Coincident loose ends remain separate junctions. Independent circuits through a custom part remain separate. The selected state includes inherited positions. A closed valve or disconnected coupling remains in the file as a closed link.

The first selected line with a length sets the unit system. If no line has a length, the first size sets it. The fallback is US customary units. The tool also accepts an explicit unit system. FluidDraw converts the first value of each dimension, including fractional inches and compound lengths such as `2' 6"`. With several values, the report identifies use of the first one. A nominal diameter (DN) or nominal pipe size (NPS) is an approximation of inside diameter. The report identifies each such use.

| Input or unit choice | US customary | Metric |
| --- | --- | --- |
| EPANET flow units | US gallons per minute (GPM) | Liters per second (LPS) |
| Length, elevation, tank dimensions and pump head | Feet | Meters |
| Pipe and valve inside diameter | Inches | Millimeters |

Every drawn water line becomes a pipe between simulation nodes. A hose, valve or coupling uses its inlet line size, then its outlet line size, then its own size. A pipe whose ends reduce to the same node is omitted and listed. Link and node identifiers use short letters and numbers within EPANET's 31-character limit. Comments carry the drawing names. Coordinates locate nodes on the map. Manually placed bends appear in `[VERTICES]`.

### Simulation placeholders

The file and result list identify assumed values. Missing, zero or unusable pipe dimensions need positive replacements. Drawing positions, symbol dimensions, pipe material and pressure ratings supply no hydraulic measurements.

| Missing input | Value written |
| --- | --- |
| Pipe or hose length | 1 ft or 1 m |
| Pipe or valve inside diameter | 1 in or 25 mm |
| Node elevation or tank bottom elevation | 0 ft or 0 m |
| Junction demand | 0 |
| Pipe roughness | Hazen-Williams coefficient of 100 |
| Pipe or valve minor loss | 0 |
| Pump curve | A pump uses the first positive rated liquid flow and head as its design point. Otherwise the design point is one unit of flow at one unit of head. |
| Throttle valve loss setting | Throttle coefficient of 0. The selected state fixes its status. |
| Pressure reducing valve outlet setting | The first usable set pressure supplies the outlet setting. EPANET requires a nonnegative gauge pressure. The fallback is 1 psi in a US file or 1 m of pressure head in a metric file. |
| Tank dimensions | Initial level 1, minimum 0, maximum 2 and diameter 1 in the file's length unit. Minimum volume is 0. |

Replace the placeholders with measured or design data before using simulation results. A system with no tank or reservoir needs a water supply before EPANET can solve it. The exporter reports that condition. It does not add a water supply.

## Command line and library

Build the local tool with `npm run build:tool`. These commands export the public filter-skid example.

```sh
node build/fluiddraw.js export examples/filter-skid.fluid.json --format dexpi --out skid.dexpi.xml
node build/fluiddraw.js export examples/filter-skid.fluid.json --format proteus --out skid.proteus.xml
node build/fluiddraw.js export examples/filter-skid.fluid.json --format epanet --state Shutdown --units metric --out skid.inp
```

Use `--system l1` to select the water system containing the first line `l1`. With `--out`, the command prints a JSON object containing `out` and `notes`. Omit `--out` to receive `text` and `notes`. The Model Context Protocol (MCP) server's `render_schematic` tool accepts the same `format`, `state`, `units`, `system` and `out` fields. Omitting `format` keeps its existing SVG output.

```json
{"name":"render_schematic","arguments":{"path":"examples/filter-skid.fluid.json","format":"epanet","state":"Shutdown","units":"metric","out":"skid.inp"}}
```

The library exposes `exportDrawing(file, format, options)` and `fluidSystems(file)`. The page and both tool interfaces share these functions and the same report text.

## Validation and sources

The PDF tests check the page tree, cross-reference offsets and stream lengths. With Python and PyMuPDF installed, they also extract text and check the bounds of painted objects. Run `python tests/pdf_reader.py drawing.pdf --png` to check a PDF and save a picture of each page beside it.

- The automated tests parse both XML forms, check identifiers and resolve object, port and symbol references. Set `DEXPI_XSD` and `PROTEUS_XSD` to the paths of local schemas to run the schema tests. These tests use Python with lxml and skip a schema when it is absent. The schema files are external. [DEXPI XML schema](https://dexpi.org/specification/2.0.1/html/_static/DEXPI_XML_Schema.xsd) · [Proteus schema 4.2](https://github.com/ProteusXML/proteusxml/blob/master/ProteusPIDSchema%204.2.xsd)
- Both published schemas accepted all five example drawings. pyDEXPI 2.3.0 validated their current-format files with zero diagnostics. Its Proteus reader targets DEXPI 1.3 and schema 4.1. It rendered the filter skid's outlines and labels but omitted shape fills and skipped references to 1.4 measuring systems. This limits instrument exchange and the display of state colors with that reader. DEXPI Studio, AutoCAD Plant 3D and AVEVA were not tested. [DEXPI Studio supported formats](https://github.com/process-intelligence-research/DEXPI-Studio#features)
- The tests check input sections, identifier lengths, endpoint references, selected states and unit conversion. The EPANET 2.2 hydraulic engine solves the exported filter skid with metric and US customary units. The engine runs locally through the MIT-licensed development package epanet-js. The Windows EPANET graphical interface was not tested. [EPANET 2.2 manual, input file format](https://usepa.github.io/EPANET2.2/back_matter.html) · [Engine license](https://github.com/USEPA/EPANET2.2/blob/master/SRC_engines/LICENSE) · [epanet-js](https://github.com/epanet-js/epanet-js-toolkit)
- DEXPI publishes both specifications under Creative Commons Attribution 4.0. The separate Proteus schema repository lists no distribution license. The EPA manual is publicly available and has a 2020 copyright notice. This repository includes no copies of the specifications, manual or schemas. DEXPI Studio and pyDEXPI use the GNU Affero General Public License version 3. The exporters use independent implementations. [DEXPI 2.0.1](https://dexpi.org/specification/2.0.1/html/) · [DEXPI 1.4](https://dexpi.org/static/pid_specification_1.4/) · [Proteus schema repository](https://github.com/ProteusXML/proteusxml) · [EPA manual](https://usepa.github.io/EPANET2.2/) · [pyDEXPI](https://github.com/process-intelligence-research/pyDEXPI)
- Run `npx vitest run` for the core, engine and tool checks. For the download and clipboard check in Chrome, run `node --test tests/exchange.browser.mjs`. Run `npm run test:browser` for all browser checks.

