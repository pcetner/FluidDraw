# FluidDraw plan

Status: Peter answered the open decisions on 2026-12-13. Step 1 works, and Peter accepted the movement. Peter accepted step 2 on 2026-12-14. Steps 3 and 4 work and wait for Peter's comments. The page has the layout in docs/ui. Steps 5 and 6 are ready for review.

FluidDraw is a browser tool and a code library for drawing fluid system schematics. A schematic contains parts (pumps, valves, gauges, filters) and the lines that connect the parts. A program or a large language model (LLM) can read and write the same schematic file that a person draws.

Peter's main goals are a visual tool, a clear view of the different states of a system, and possible simulation work later. Printed drawings for construction are a smaller goal.

Section 1 records the decisions that Peter made. Section 2 gives the build steps. Sections 3 to 8 describe the design in more detail.

The water system library adds conductivity and flow sensors, a level transmitter, a gauge pressure transducer, a hose, a cap, a reducer, off-page connectors, a hose reel, and a quick-disconnect coupling. The properties panel controls tank dimensions, shape, use and ports, and ball valve symbol size. The Notes group adds text and drawing shapes. Review these features in [the water system example](../examples/library-parts.fluid.json).

### Water system drawing review

Open the water system example, then try the following checks in the editor.

| Item | What to look at |
| --- | --- |
| 1. Tank | Change the upper basin to a horizontal tank and move a port around its border. Shrink it and inspect the connected line and the message. Switch between the two uses and inspect the liquid level and the short line between the tanks. |
| 2. Conductivity and flow sensors | Read the CE and FE bubbles. Follow the single conductivity connection and both flow connections. |
| 3. Level transmitter | Follow the LT bubble to the open basin. |
| 4. Pressure transducer | Inspect the PT bubble and the single gauge pressure connection. |
| 5. Flexible hose | Read the measured length in the panel. Change it and inspect the wave in the pipe. |
| 6. Pipe cap | Place a cap on a loose end and inspect the end bar and the checks. |
| 7. Reducer | Follow the taper from the 2 in line to the 1 in line. |
| 8. Notes | Move and resize a text box, rectangle, ellipse, and line. Send a note behind a part. Save a revision and read the note change. |
| 9. Off-page connector | Read both arrow labels. Double-click one and check where its partner appears. |
| 10. Hose reel | Trace the line into the hub and the hose out of the reel. |
| 11. Quick-disconnect coupling | Switch to the Hose removed state. Inspect the gap and the red fill. |
| 12. Ball valve | Try all three symbol sizes. Compare the valve body with its fixed pipe connections. |
| 13. Colors | Inspect a loose end in each theme and in an export. The end is amber. Closed valves and stopped pumps are red. |

Switch symbol styles for a second visual check. The symbol sheet lists the public diagrams or equipment drawings used for each new symbol. The new standard-style drawings still need comparison with the published standards.


## 1. Decisions made on 2026-12-13

1. **The whole project uses TypeScript.** FluidDraw can reuse parts of the ThermoDraw dragging code, and the page, the command-line tool, and the LLM server share one library. A later simulation program can use another language, because the file format does not depend on a language.
2. **The valve fill color shows the position of the valve in the state on the screen.** For example, valve WBV-03 is open and green in "Default State". The state "Drain mode" closes WBV-03, so WBV-03 is red in "Drain mode".
3. **One property can hold several values, and each value has its own checkboxes.** For example, a line can keep a design pressure of 150 psig and a measured pressure of 142 psig. The page shows one field until the user adds a second value.

## 2. Build steps

Each step is small enough for Peter to try in one sitting. After each step, Peter receives a way to run FluidDraw, a short list of actions to try, and a list of known problems. On 2026-12-14, Peter asked for the work to continue from step to step without a wait for approval. Peter's comments on a finished step still come first. Peter can reorder the steps after step 2.

| Step | What Peter can try at the end of the step | What Peter decides |
|---|---|---|
| 1. Drag and connect | One page with three simple parts: a pump, a ball valve, and a pressure gauge. Peter can drag, snap, turn, connect, move, and undo. Nothing is saved. | Does the movement feel as good as ThermoDraw? |
| 2. File format | Save, reopen, download, and import a schematic. The file is readable text. | Is the file easy to read? |
| 3. Named states | Peter can add "Drain mode", switch states, and see which parts change. | The colors and the way that the page shows a change. |
| 4. First ten symbols | A sheet that shows ten parts in each symbol style, side by side. | Which symbols need changes, and which parts come next? |
| 5. Names and numbers | Parts receive names such as WFM-01. Peter can edit the abbreviation table and the numbering rule. | The default abbreviations and the default numbering rule. |
| 6. Fluids, line data, and units | Lines have a fluid, size, material, pressure rating, and length. Peter can copy data between lines and switch units. | The list of fluids, colors, and value checkboxes. |
| 7. LLM access | Claude can create, check, describe, and edit a schematic file. | Are the checks useful, and is the result correct? |
| 8. Symbol editor | Peter can draw or change a symbol, place its ports, and set its state colors. | Is the editor clear enough? |
| 9. Revisions | Ready for review. Save a revision and compare its drawing and file text with another revision or the current drawing. | Is saving a revision quick enough? |
| 10. Child schematics | Ready for review. Insert a pinned revision, switch between block and in-place views, and follow connections across uses. | Is moving between schematics clear? |
| 11. Automatic layout | A file without positions receives a readable layout. | Which layouts look wrong? |
| 12. Exchange with other tools | Export to DEXPI and to one simulation format. | Which simulation tool comes first, and is DEXPI import also needed? |

Step 1 is the first step because the movement is the main reason to base FluidDraw on ThermoDraw. If the movement feels wrong, no other step matters.

Named states come directly after the file format, because Peter wants to see and understand the different states of a system first. Step 3 uses the pump and the ball valve from step 1.

One rare routing fault is known. Random test sequence 1808 drags a gauge to the corner of a pipe loop between overlapping parts, and the pipe then changes its shape. No connection is lost.

Step 2 reserves a place in the file for states, revisions, child schematics, and custom symbols, even though later steps build the controls. The early reservation prevents a change to the file format that breaks old files. The file also contains a format version number, and FluidDraw will convert older versions.

## 3. What FluidDraw takes from ThermoDraw

I read the `main` branch of ThermoDraw at version 1.1.0 and opened the published editor.

**Keep these behaviors and recheck the numbers in step 1:**

- The grid is 10 units. Symbols and lines use a stroke width of 1.8 units.
- A moving point aligns with other points within 12 screen pixels, and the alignment releases after 20 pixels. FluidDraw will apply the same rule to whole parts. A guide line shows the alignment. The Alt key turns snapping off.
- A drag starts after 4 pixels of movement, so a click does not move a part.
- A drag of a symbol along its line moves the symbol on the line. A drag of more than 40 pixels away from the line bends the line, and a return to less than 28 pixels straightens the line.
- Dropping a part with two ends on a line inserts the part into the line.
- When a part in a pipe is deleted, the pipe closes again if both sides carry the same fluid. The first line keeps its values, and a message names the values that were removed.
- Loose line ends are amber, and the user drags or clicks an amber dot to connect the end.
- Crossing lines do not connect. One of the two pipes has a small bridge over the other at each crossing.
- The `[` and `]` keys turn the selected part. Escape cancels a drag. One drag is one undo step.
- Text stays horizontal when a part turns.

**Keep the visual style:** the dark and light color sets, the IBM Plex Sans font, thin outlined symbols, the parts panel on the right, the files panel on the left, and the problem list at the bottom.

**Keep the LLM approach:** a schematic is plain data, one document describes the whole format, and the `check` and `describe` commands report in text. ThermoDraw does not have an MCP server, so FluidDraw needs a new one. MCP (Model Context Protocol) is a standard way for an LLM to call a program.

**Change these parts:**

- ThermoDraw stores one unit for each quantity in most of a diagram, for example K/W for every resistance. Only the energy balance objects store their own units. FluidDraw must store a unit with each value so that psig and bar can exist in the same schematic. ThermoDraw's unit parser and its separation of actual temperatures from temperature differences are still useful models.
- ThermoDraw connects components between points. A FluidDraw part has named ports, so the connection code needs new logic.
- ThermoDraw loads about 10 MB of Python in the browser before it can draw. FluidDraw will not load Python.
- ThermoDraw saves files in a small browser store (`localStorage`). FluidDraw will use the larger browser database (IndexedDB), because a FluidDraw file also contains symbols and revisions.
- The ThermoDraw editor is one file of 4,625 lines. FluidDraw will separate the mouse behavior, the panels, and the file storage.

## 4. The data model

The schematic data is the source of truth, and the page is one view of the data.

```mermaid
flowchart LR
  P[Person in the browser] --> L[FluidDraw library]
  C[Command line] --> L
  M[LLM through MCP] --> L
  L <--> F[(Schematic file)]
  L --> S[Page, SVG, DEXPI]
```

### Parts, ports, and lines

- Every part has a permanent internal ID that the user does not see. The visible name, such as WFM-01, can change without breaking a connection, a state, or a revision comparison.
- A part type lists the ports by name, for example `in` and `out`. A line end is at a port, at a junction, or at a free point on the page. A junction is a point where lines meet. A line also stores its bend points.
- A part type also lists which ports share a fluid path. A ball valve has one path. A heat exchanger has two separate paths, so water and oil do not mix. The software uses the paths to trace flow and to suggest fluids.
- All symbol styles for one part type use the same port names. A change from ISO symbols to ISA symbols therefore keeps every connection.

### Fluids

Each schematic has its own list of fluids. New drawings start with Water, Compressed air, Nitrogen, Hydraulic oil and Glycol mix. Each fluid has a name, a letter for part names and a line colour. Setting the fluid on a line also sets the fluid on connected lines in the same path. A fluid can be deleted when no line uses it.

Opening a file with an empty fluid list restores Water and Compressed air. Earlier versions wrote an empty list for these two fluids. The page keeps at least one fluid in each drawing, so it does not write an empty list.

### Values and units

- FluidDraw stores the number and the unit as the user typed them. For example, `150 psig` stays `150 psig` in the file. A unit switch changes only the display.
- A pressure also records its reference: gauge (psig), absolute (psia), difference (psid), or not stated (psi). FluidDraw does not guess the reference of a plain `psi` value. FluidDraw marks the value "reference not stated".
- The same rule applies to `bar` and every other pressure unit. FluidDraw never converts a value without a stated reference between gauge and absolute pressure.
- A conversion between gauge and absolute pressure needs the atmospheric pressure. The schematic stores the atmospheric pressure as a visible setting with a default of 14.696 psia.
- Each value has optional checkboxes for "design", "measured", and "approximate". Users can add more checkboxes.
- “Copy line data” replaces the size, material and pressure rating on each destination, including empty fields. Pressure, fluid and length stay as they were. One Undo takes back the run.
- When a part or junction splits a line, both halves lose the length. Both keep size, material, pressure and pressure rating, except that entries marked “measured” stay on the first half only. Until there is a problem list, a short page message names the removed values. When two lines join, the first line keeps its entries for each field and takes entries from the second where that field is empty. The joined line has no length.

### Names and numbers

- A name has a prefix, an area, and a number. A name that the user typed by hand is stored separately from the suggested name. In the FluidDraw style, the prefix is the fluid letter plus the type code: W + FM gives WFM, and A + PG gives APG.
- The naming library is an editable table of type codes and a rule such as `{fluid}{type}-{area}{number}`. The ISA style uses a different table and rule, for example PI-101 for a pressure indicator. The ISO style follows ISO 1219-2. The ISA letters come from the text of ANSI/ISA-5.1-2009, and a comment in `src/core/names.ts` names the table or the clause for each code. ISA-5.1 has no letters for a pump, a tank, a filter or a check valve, so the settings mark those rows "Not from ISA-5.1". The ISO letters come from two public descriptions of ISO 1219-2:1995 and are not checked against the standard itself. The settings say so.
- When the fluid changes, FluidDraw suggests the new prefix. A name that the user typed by hand never changes automatically. After a revision is saved, FluidDraw asks before it changes any name, because the old name can already be on a label in the real system.
- Numbers count within one prefix, and a new part takes the lowest free number. A part keeps its number. If a change of the fluid or of the letters gives two parts the same name, the part that changed takes the next free number. One command in the settings numbers all parts again from 1, from left to right and from top to bottom, as one undo step.
- The area digit is separate from the number. One filter skid can therefore appear twice in a parent schematic, as 100-series parts and as 200-series parts, without duplicate names.

### Named states

Click the open state to open or close its menu. Right-click any state to show it and open its menu. Press F2 to rename the open state. Escape closes the menu and puts the keyboard focus back on its state.

- Every new schematic has one state, "Default State". Default State stores the position of every part that has positions, for example open, closed, or running.
- Each valve also stores its normal position (NO or NC). The normal position is a fact about the hardware, so a state does not change the normal position. For example, an NC drain valve can be open in Default State.
- Every other state stores the positions that the user set in that state. A part that the user did not set follows Default State, so a new valve appears in all states.
- A change to Default State can affect the other states. After the change, FluidDraw lists the affected states, and the user can undo the change or keep the old position in those states.
- The user defines the positions and the colors for each part type.
- The transition view compares two states. The page highlights the parts that change, and a list shows each change, for example "WBV-03: open to closed".
- A parent schematic selects one named state for each child schematic inside each parent state. States have permanent IDs, so a new name for a state does not break the selection.

### Child schematics

- Each use of a child in a parent has its own ID, position, area, display mode, and selected states. One skid can therefore appear twice with different names and states. FluidDraw refers to a part inside a child by the full chain of use IDs plus the ID of the part, so a child inside another child also stays unique.
- A parent stores the child's ID, the revision number, a full copy of that revision, and a check code of the content. The copy makes the parent file complete on a new computer. The check code shows when someone changed the child without a new revision number.
- The open line ends that the user marks as connections become the ports of the child's block. The ports have permanent IDs, so FluidDraw can tell a renamed port from a removed port.
- If a user saves over an existing child revision, FluidDraw lists the schematics that use the revision and recommends a new revision. FluidDraw also lists the ports that were removed or renamed, because those changes can break a parent. Each parent keeps its old copy until the user accepts the changed copy.
- The user can move through a large schematic in three ways: search for a part name, jump along a line to the next part, and use a path at the top of the page to return from a child to its parent. When a child opens in place, FluidDraw moves the surrounding parts to make space, and closing the child restores the old positions.
- The warning list covers only schematics in the same browser. FluidDraw cannot see a file that was sent to another person, and the warning will say so.

### Revisions

Use the revision button or Ctrl+Alt+S to save. For review, try editing the draft, keeping a name after a fluid change, and finding a removed valve at its old position. Check both themes and the narrow window.

- A saved revision contains a number, a date, a list of changes, and a full copy of the schematic at that time. FluidDraw writes the first draft of the change list from the actual differences, and the user can edit the draft.
- The visual comparison shows added parts in green, removed parts in red, and changed parts in amber. Moved parts are a separate option, so that a layout cleanup does not hide a real change.
- The copies do not contain older revisions, and identical content is stored once. These two rules keep files with many revisions and children small.
- The file puts each part and line on its own text line in a fixed order. Git then shows a change to one part as a one-line change. Saving a revision adds one new block to the file and does not change the older blocks.

### File example

One version 1 `.fluid.json` file holds the schematic and its naming settings. The editor supplies the built-in symbols. After Peter accepts the symbols, files will include a copy of each symbol in use.

```json
{
  "format": "fluiddraw",
  "version": 1,
  "title": "Cooling water loop",
  "fluids": [
    {"id": "water", "name": "Water", "letter": "W", "color": "#2b6cb0"}
  ],
  "parts": [
    {"id": "a1", "type": "pump", "number": 1, "at": [200, 200]},
    {"id": "a2", "type": "ball-valve", "number": 3, "name": "Drain valve", "at": [400, 200], "normal": "open"}
  ],
  "junctions": [],
  "lines": [
    {"id": "b1", "from": {"part": "a1", "port": "out"}, "to": {"part": "a2", "port": "a"}, "bends": [], "fluid": "water", "size": "1 in", "pressure": [{"value": "150 psig", "marks": ["design"]}, {"value": "142 psig", "marks": ["measured"]}]}
  ],
  "states": [
    {"id": "s1", "name": "Default State", "set": {"a1": "running", "a2": "open"}},
    {"id": "s2", "name": "Drain mode", "set": {"a1": "stopped", "a2": "closed"}}
  ],
  "revisions": [],
  "children": [],
  "library": {"types": [], "symbols": [], "naming": {"style": "fluiddraw", "area": 1, "letters": {"ball-valve": "HV"}}}
}
```

A part has its `number`, and a `name` only if the user typed one. Without the typed name, part `a2` has the name WHV-103: W from the fluid of its line, HV from the letters, 1 from the number range and 03 from the number. `naming` has only the values that differ from the defaults, so `{}` means the FluidDraw style, its own letters and the number range 0.

A line can have `size`, `material`, `pressure`, `pressureRating` and `length`. A part can have `size`, `pressureRating` and `makerModel`. Omit an empty field. Write a single entry as text or as an object with `value` and `marks`. Write multiple entries as a list in display order. Each entry keeps its typed text. Drawing-wide `extraMarks` lists additional names, for example `["tested"]`. Drawing-wide `atmosphericPressure` holds an absolute pressure such as `"13.8 psia"`. Omit the default atmosphere and an empty list of extra marks. The browser remembers the display units.

## 5. Symbols

- FluidDraw offers three styles for each drawing: ISO 1219 for hydraulics and pneumatics, ISA-5.1 with ISO 10628 for process plants, and a custom style. Not every part exists in every standard. FluidDraw will show the custom symbol and a note where a standard has no symbol.
- We will draw every symbol ourselves as simple shapes. ISO and ISA sell the standards as copyrighted documents, so the repository will not contain pages or pictures copied from them.
- A correct symbol check needs the published standards. Peter could have access to them through a school or an employer. Without access, I will compare each symbol with at least two public sources and mark the symbol "not checked against the standard".
- Peter supplied the text of ISA-5.1-2009, without its drawings, and a supplier chart of ISO 1219 symbols. The symbols were compared with both on 2026-12-14. The drawings of ISA-5.1 and the text of ISO 1219-1 are still missing, so the status of the symbols stays "not checked against the standard".
- In the FluidDraw style, Peter chose a sideways "z" for the check valve, and a valve with a squiggly line through its centre for the relief valve. The dot of the check valve is at the inlet.
- For the pressure reducing valve, the 2009 ISA drawing shows the diaphragm and external outlet tap in Table 5.4.3, item 11. Section A.9.3(b) gives the tag PCV. The ISO-style symbol follows the two-way direct-acting valve in the Schmitter and HANSA-FLEX guides. The ISO standard itself was not checked. The custom symbol adds a spring above the diaphragm. [ISA drawing](https://learncontrolsystems.com/ISA_Standard_5-1_2009.pdf#page=53) · [Schmitter, page 17](https://schmitter-hydraulik.de/wp-content/uploads/2026/01/HydraulicComponents_012016_en.pdf#page=17) · [HANSA-FLEX](https://www.hansa-flex.be/PDF_folder/Technical_info/Poster_Hydraulic-Symbols_2022_EN.pdf)
- The wye strainer (type `last-chance-filter`) has two optional gauge taps. The process style uses the capped branch and end bars from the Y-type strainer stencil. The hydraulic guide shows a general filter, so the ISO style uses the FluidDraw wye housing. [Process piping stencil](https://app.diagrams.net/stencils/pid/piping.xml) · [Hydraulic guide, page 7](https://hydraulicsonline.com/wp-content/uploads/2024/03/HYDRAULICS-ONLINE-EBOOK-HYDRAULIC-SYMBOLS.pdf#page=7)
- The AODD pump, automated three-way ball valve, water softener, orifice, and muffler use FluidDraw designs in all three styles. The open path through the three-way valve changes shape with the position.
- The automated ball valve has an empty square on a stem in the FluidDraw style. Its ISA symbol uses the generic actuator in Table 5.4.2, item 1. The hydraulic guide shows separate actuators for different drives. The ISO style uses the FluidDraw square because the drive is unspecified. [ISA actuator drawing](https://learncontrolsystems.com/ISA_Standard_5-1_2009.pdf#page=50) · [Hydraulic guide, page 18](https://hydraulicsonline.com/wp-content/uploads/2024/03/HYDRAULICS-ONLINE-EBOOK-HYDRAULIC-SYMBOLS.pdf#page=18)
- Step 8 is implemented and awaits hands-on review. Open **New symbol** in the parts library or **Edit symbol** from a part, its context menu, or the symbol settings. For a built-in type, change the shapes in the current style or make an independent type with editable ports and positions. The symbol settings can restore the original style.
- The editor works on a draft with its own undo history. Save applies the type, connections, and state changes together. The body grid is 10 units. Shapes snap to one unit and ports snap to the body border. Resizing keeps the upper-left corner, shapes, and ports in place. Set separate fluid paths with **Connected inside to**. The first position starts a new part. A normal position has its own label.
- Import reads a detached Scalable Vector Graphics (SVG) document, converts supported geometry to model shapes, and reports omissions. **Keep in my symbols** stores an own type in this browser. Dropping it into another drawing includes its definition in the drawing file.
- For hands-on review, draw a heat exchanger, assign two independent port pairs, and compare its positions in both themes. Check the inspector scroll, point handles, and keyboard focus at 800 by 600 and 1440 by 900. Time the creation of a simple symbol against the two-minute target.

## 6. LLM and program access

Step 7 shares the editor's routing, edit, value, naming and state functions. Programs can import the pure functions from the Node.js bundle. The command-line commands are `new`, `edit`, `check`, `describe`, `render`, `diff`, `types`, `format` and `mcp`. The format reference contains the version 1 fields, units, part table and two tested examples. [File format](format.md)

An edit list runs as one transaction. A failed operation reports its number and a correction. A successful list returns the new identifiers and the findings. Checks cover open connections, duplicate names, mixed fluids, overlapping bodies, blocked pump outlets by state, check valve direction and pressure ratings. The outlet checks follow declared connections and stop at uncertain branches or equipment. These are schematic checks. They do not calculate flow or predict operating pressure.

The server offers creation, description, checks, edits, rendering, comparison and the type list. It supports per-request version metadata and discovery for the 2026-07-28 protocol, plus the initialization handshake for earlier clients. Rendering writes a standalone Scalable Vector Graphics (SVG) file or returns its text. Differences match permanent identifiers and expose data for step 9. Setup commands for both Claude clients are in the README. [Version negotiation](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning)

A web page stores its schematics inside the browser, and an LLM tool on the computer cannot read browser storage. In step 7, the LLM and Peter will exchange a file. If the file exchange is too slow, a later step can add a small local program that connects the open page to the LLM, so that edits appear live.

## 7. Storage

The browser database holds the working schematics, and every schematic can be downloaded as one complete file. Chrome and Edge can save directly to a chosen file. [Firefox and Safari do not support direct saving](https://caniuse.com/mdn-api_window_showsavefilepicker), so those browsers will download a new copy. A browser can delete its stored data, for example when the user clears site data. FluidDraw will therefore show when a schematic was last downloaded.

## 8. Exchange with professional tools

[DEXPI](https://dexpi.org/specifications/) is an open format for process plant diagrams. The current version is 2.0.1. FluidDraw will need two kinds of DEXPI output, because [AVEVA P&ID documents the older form](https://docs.aveva.com/bundle/p-id/page/752159.html), which is called Proteus XML.

Peter has no licenses for professional tools, and the export can still be tested. [DEXPI Studio](https://github.com/process-intelligence-research/DEXPI-Studio) is a free desktop program that opens and validates both forms. DEXPI Studio and its library pyDEXPI have the AGPL license, which places conditions on shared code. FluidDraw will use the two programs only as separate test tools and will not copy their code.

A DEXPI test with free tools does not prove that AutoCAD Plant 3D or AVEVA opens the file correctly. That proof needs a person who has the software.

DEXPI describes process plants and does not cover every hydraulic part. The export will list each part that became a general item. The simulation format is a choice for step 12. The FluidDraw data already contains the parts, connections, lengths, and sizes that a simulation tool needs.

## 9. A similar tool already exists

[IPD Studio](https://github.com/dk009dk/IPD-Studio) is a browser editor for plant diagrams. Its description lists more than 195 symbols, fluid colors, automatic names, custom symbols, and DEXPI-style import and export. The program can run on a local computer without an account. I read the description and did not test the program. The current license allows free noncommercial use and requires payment for commercial use.

The description does not mention named states such as "Drain mode", child schematics locked to a revision, visual comparison of revisions, or direct LLM access. Peter's view is that IPD Studio is similar but focuses on drawings. FluidDraw focuses on the visual understanding of a system and its states, with simulation as a possible later step.

## 10. What is not in this plan

The plan leaves out pressure and flow calculation, live sensor data, shared cloud accounts, multi-user editing, and 3D pipe layout. The file format does not prevent any of these additions.

## 11. How we know that a step is correct

- Automated tests cover the data rules, such as unit conversion and state differences.
- I operate the page in a real browser, with real mouse actions, before I ask Peter to try a step.
- Peter's test of the step decides whether the step is finished.
- Published standards decide symbols and names. DEXPI Studio decides whether an export is valid DEXPI.

## Work agreed on 2026-12-15

Peter chose this work. Each item is finished when its check passes. The items are in the order of the work.

| Item | Check |
| --- | --- |
| Design picks for states, the state bar, the RO unit, and units | The page agrees with `docs/ui/README.md`, section "Design changes of 2026-12-15". |
| Sections that collapse into a box with ports | A section collapses and opens without a change to the parts, names, states, flow, or exports. |
| Tank levels for each state | A tank can change from 90% to 10% in 10 seconds when a state opens, and then holds. |
| Every component and its options | A table lists each part type and its options. The symbol, the flow, or the exports use each option. Peter approves the table. |
| Portable Document Format (PDF) export | There is a cover sheet and one page for each state. Each page has a title block with the name, revision, date, state, and "sheet n of N". Text is vector text that a reader can search. Nothing is cut off. Letter and Tabloid pages work. |
| Speed of a large drawing | Five copies of the water system, about 1,500 parts, in Chrome: open in less than 2 s, pan and zoom at 55 frames per second or more, start a state change in less than 100 ms, and answer a search in less than 50 ms. |
| Change between states | The outline is gone at 0.75 s, and the tank levels move smoothly. No frame takes more than 33 ms in the large drawing. |
| Shortcut help | The ? key opens a list with groups and a search field. A test confirms that the list has every shortcut. |
| Options window | Ctrl+, and a gear open it. It has the theme (light, dark, system, or set hours), the shortcuts with a warning for conflicts and a reset, grid, snap, default units, animation speed, and label size. Each option stays after a reload. |
| Contrast | Both themes meet the Web Content Accessibility Guidelines 2.2, level AA: 4.5 to 1 for text, and 3 to 1 for lines, symbols, and large text. An automatic report has no failures. The states also differ in shape, not only in color. |

Deferred: a table of every valve and state. Not wanted: a tag checker, a parts list export, and tests in Firefox and Safari.
