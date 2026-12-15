# FluidDraw menus and panels

Peter accepted this design on 2026-12-14. `write-menus.mjs` writes this file from `menus.js`, so change `menus.js` and not this file.

Open `docs/ui/index.html` in a browser to see each menu in place.

## Always on the page

| Menu | What it is for | Where it sits | How it appears | How it disappears | What it looks like | Build step |
|---|---|---|---|---|---|---|
| **The page** | The whole FluidDraw page with one valve selected. | The drawing fills the whole window. The bars and panels float over it. | The page opens with the last drawing. Nothing is selected. | Ctrl+\ hides every bar and panel. Ctrl+\ shows them again. | Near-black grey, thin outlines, a faint dot grid. Sand appears only on things that are selected, under the pointer, or ready to connect. | now |
| **Top bar** | The title of the drawing, undo, search, revisions, and export. | Along the top edge. | The top bar is always visible. | Only Ctrl+\ hides it. | Left: the main menu, the title of the drawing, and the saved status. Right: undo, redo, find, the revision button, and export. | now |
| **Drawing tabs** | Switch between drawings and sub-schematics. Each tab keeps its own zoom and position. Tabs of one drawing share Undo. | In the center of the top bar. | Use the plus button to open a drawing or file. Right-click a sub-schematic and choose Edit in new tab. | Click the close button, middle-click the tab, or press Delete. The last tab stays open. Ctrl+\ hides the bars. | The active tab has a raised gray background. Use the arrow keys to switch tabs. Long rows scroll sideways. | now |
| **Parts library** | Every symbol that you can place. Drag a symbol from here onto the drawing. | Left side, under the top bar. | The library is open at the start. The Parts button or the P key opens it again. | The arrow at the top of the library, or the P key. A small Parts button stays. | A search field, then symbols in groups. The symbols have no boxes around them. Other schematics are the last group, because a child schematic is placed like a part. | 4 |
| **States bar** | The named states of the system, such as Drain mode. Click a tab to see the valves and pumps in that state. | Bottom edge, in the middle. | The states bar is always visible, because the states are the main purpose of FluidDraw. | Only Ctrl+\ hides it. | One tab for each named state. A click on a tab changes the drawing, and the outline of each part that changed lights up for half a second. The open tab has a small arrow for its menu. The plus button adds a state. | 3 |
| **View controls** | The zoom, and the choice between metric, US, and the units that you typed. | Bottom right corner. | The view controls are always visible. The units button opens a short list. | A click elsewhere or Esc closes the list. | Units, zoom out, zoom percentage, zoom in. A click on the percentage fits the drawing. The units list changes only the display and never the typed value. | 6 |
| **Problems list** | A list of things that are missing or wrong in the drawing. | Bottom left corner. The list opens upward from its button. | A click on the problem count. The button is absent when there are no problems. | A click on the count, a click on the drawing, or Esc. | One sentence for each problem. A click on a problem selects the part and moves the drawing to it. | 7 |

## When something is selected

| Menu | What it is for | Where it sits | How it appears | How it disappears | What it looks like | Build step |
|---|---|---|---|---|---|---|
| **Part properties** | Everything about the valve that you clicked: its position in each state, its values, and its connections. | Right side, under the top bar. | A click on a part. | A click on an empty place in the drawing, Esc, or the close button. | The name is at the top. Then come the position in each state, the values, and the parts at the other end of each line. A click on a connected part moves the drawing to that part. | 3 to 6 |
| **Line properties** | Everything about the line that you clicked: its fluid, size, material, pressure, and length. | Right side, in the same place as part properties. | A click on a line. | A click on an empty place, Esc, or the close button. | Fluid, size, material, pressure, pressure rating, and length. The Copy line data button is at the bottom. | 6 |
| **Value details** | The place to edit one value and to mark it as design, measured, or approximate. | Inside the properties panel, directly under the value. | A click on a value. | A click on another value, Enter, or Esc. | The number, the unit, and the checkboxes Design, Measured, and Approximate. Add second value keeps, for example, a design pressure and a measured pressure. | 6 |
| **Copy line data** | A quick way to give many lines the same size and pressure rating. | A short message under the top bar. The drawing stays usable. | The Copy line data button, or Ctrl+Shift+C on a selected line. | The Done button or Esc. | The message says what to click. Every line that receives the data turns sand. | 6 |
| **Several selected** | The settings that all the selected parts share, so that you can change them together. | Right side, in the same place as part properties. | Shift+click on more parts, or Shift+drag a box. | A click on an empty place or Esc. | The count, the align buttons, and only the settings that all the selected parts share. | now |
| **Right-click menu** | The common actions for one part, at the place where you clicked. | At the pointer. | A right-click on a part, a line, or the drawing. | A choice, a click elsewhere, or Esc. | The position comes first, because a change of position is the most common action. Shortcuts are at the right edge. | 3 |

## Comparing

| Menu | What it is for | Where it sits | How it appears | How it disappears | What it looks like | Build step |
|---|---|---|---|---|---|---|
| **State menu** | The actions for one named state. | Above the tab of the state. | A click on the open tab, which has a small arrow, or a right-click on any tab. | A choice, a click elsewhere, or Esc. | Rename, duplicate, move, and delete. Default State has no Delete. | 3 |
| **Compare states** | What changes between two states. Only the parts that change stay bright. | The states bar changes to From and To. The list of changes is on the right side. | The Compare button on the states bar. | The Done button or Esc. | The parts that change keep full strength and have a label such as Open to Closed. All other parts become faint. | 3 |
| **Revisions** | The saved versions of the drawing. You also save the next revision here. | Right side, in place of the properties. | The revision button in the top bar. | The same button, the close button, or Esc. | The changes since the last revision are already written as a list. One button saves the next revision. Older revisions are below. | 9 |
| **Compare revisions** | What changed on the drawing since an older revision. | On the drawing. The states bar changes to the two revisions, and the list is on the right side. | The Compare button beside a revision. | The Done button or Esc. | Added is green, removed is red, and changed is amber. The valve colors are off in this view, so each color has one meaning. The File text tab shows the same changes as text. | 9 |

## Child schematics

| Menu | What it is for | Where it sits | How it appears | How it disappears | What it looks like | Build step |
|---|---|---|---|---|---|---|
| **Child as a block** | Another schematic inside this one, shown as a simple block. | On the drawing, with its properties on the right side. | A click on the block. | A click on an empty place or Esc. | The block shows the name, the revision, and its ports. The panel selects the revision, the display, and the state of the child in each state of the parent. | 10 |
| **Child in place** | The same filter skid with all its parts visible inside the larger drawing. | On the drawing, where the block was. | In place, in the child properties. | Block, in the child properties. | The surrounding parts move apart, and a thin outline marks the edge of the child. | 10 |
| **Inside a child** | The filter skid opened on its own. The top bar shows the way back to the larger drawing. | The child fills the window. The path is in the top bar. | A double-click on the child, or Open schematic. | A click on the parent in the path. | Each port names the part on the other side in the parent. A click on that name returns to the parent at that part. | 10 |
| **Overwrite warning** | A warning before you change a revision that other drawings use. | A window in the middle of the page. | Saving over a revision that another schematic uses. | One of the three buttons, or Esc to cancel. | The list of affected schematics. The recommended choice, a new revision, is the bright button. | 10 |

## Menus and windows

| Menu | What it is for | Where it sits | How it appears | How it disappears | What it looks like | Build step |
|---|---|---|---|---|---|---|
| **Main menu** | New drawing, open a file, settings, shortcuts, and the light theme. | Top left corner, under the FluidDraw mark. | A click on the FluidDraw mark. | A choice, a click elsewhere, or Esc. | New drawing, open file, drawing settings, shortcuts, and the light or dark theme. | now |
| **Drawings** | All the drawings in this browser. Click one to open it. | Under the title of the drawing. | A click on the arrow beside the title. A click on the title itself renames the drawing. | A choice, a click elsewhere, or Esc. | A list of every drawing in this browser, with the last change and the last download. This list replaces the files panel on the left. | now |
| **Find** | A search for any part, state, drawing, or command. | Top middle of the page, over the drawing. | The Find button or Ctrl+K. | A choice, a click elsewhere, or Esc. | One field finds parts, states, drawings, and commands. A choice of a part moves the drawing to that part. | 5 |
| **Export** | The place to download the drawing as a file or a picture. | Under the Export button, top right. | The Export button or Ctrl+S. | The Download button, a click elsewhere, or Esc. | The FluidDraw file is first. It contains the symbols, names, and child schematics. Then come a picture and DEXPI for plant design tools. | 2 and 12 |
| **Settings: names** | The letters for each part type, such as FM for a flow meter. | A window in the middle of the page. The sections are on its left side. | Drawing settings in the main menu. | The close button or Esc. Each change applies at once. | The abbreviation table. The FluidDraw, ISA, or ISO table is the starting point, and every abbreviation can be edited. | 5 |
| **Settings: numbers** | The number range of each schematic, such as 0XX for the main one and 1XX for the filter skid. | The same settings window. | Numbers, in the settings window. | The close button or Esc. | One row for each schematic with its number range, for example 0XX and 1XX. The new names show before they apply. | 5 |
| **Settings: fluids** | The fluids in this drawing, with the letter and line color of each one. | The same settings window. | Fluids, in the settings window. | The close button or Esc. | The name, the letter, and the line color of each fluid. | 6 |
| **Settings: units and values** | The display units and the checkboxes that a value can have. | The same settings window. | Units and values, in the settings window. | The close button or Esc. | The display units, the atmospheric pressure, and the list of value checkboxes. | 6 |
| **Settings: symbols** | The symbol standard and the colors for open and closed. | The same settings window. | Symbols, in the settings window. | The close button or Esc. | The symbol style of the drawing, and the color of each position. | 4 |
| **Symbol editor** | The place to draw a new symbol or change an existing one. | The editor replaces the whole page. | Edit symbol in part properties, or New symbol in the parts library. | Save symbol or Cancel. | Drawing tools on the left, a large grid in the middle, and the ports and positions on the right. A preview shows the symbol at its real size. | 8 |
| **Shortcuts** | The list of keys and mouse actions. | A window in the middle of the page. | The ? key, or Shortcuts in the main menu. | The close button or Esc. | Two columns of keys. The list no longer covers the drawing at the start. | now |

## Other moments

| Menu | What it is for | Where it sits | How it appears | How it disappears | What it looks like | Build step |
|---|---|---|---|---|---|---|
| **Empty drawing** | What you see when you start a new drawing. | In the middle of an empty drawing. | A new drawing. | The first part on the page. | One sentence that says how to start, and two buttons. | now |
| **Messages** | A short confirmation after an action, with Undo. | Under the top bar, in the middle. | After an action that needs a reply, such as a deleted state. | Messages close after a few seconds. A warning stays until it is closed. | One line of text, with Undo when undo is possible. | now |
| **File problems** | What you see when a file has mistakes and cannot open. | A window in the middle of the page. | Opening a file that has errors. | The Close button or Esc. | The line of each error and what is wrong. Copy the list gives the same text to the author of the file. | 2 |
