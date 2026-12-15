# FluidDraw interface design

Status: Peter accepted this design on 2026-12-14 with the words "This interface looks really good, please have the other chat build towards this." The app does not have this layout yet.

- [index.html](index.html) is the clickable mockup. Open the file in a browser. The white boxes and white cards are a guide and are not part of FluidDraw.
- [menus.md](menus.md) lists every menu, where it sits, how it opens and closes, and the build step that needs it.
- [mock.css](mock.css) has the colors and sizes. Copy the values from there. The mockup code is not made for the app: it draws the whole page again after each click.

The drawing, names, values, and revisions in the mockup are samples. The ISA and ISO abbreviations are also samples, and they must be checked against the standards before step 5 ends.

## What to build first

These changes use only functions that the app already has. Each row can be a separate commit.

| Order | Change | Today | Accepted design |
|---|---|---|---|
| 1 | Page layout | Panels sit beside the drawing and make it smaller. | The drawing fills the window under the top bar. The panels float over it, 10 px from the edges. |
| 2 | States bar | A row above the drawing, with Rename, Duplicate, arrows, and Delete always visible. | A floating bar at the bottom middle: the state tabs, a plus button, and Compare. A click on the open tab opens a menu with the other actions. |
| 3 | Part properties | A small card next to the selected part, for parts that have positions. | A panel on the right side that appears only when something is selected. It shows the position in the open state and in every other state. |
| 4 | Parts library | On the right side, one card for each part. | On the left side, with a search field, groups, and three symbols in each row without boxes. The P key hides it. |
| 5 | Drawings | A files panel on the left side. | A menu under the drawing title. The warning for a drawing that was never downloaded must stay visible in this menu. |
| 6 | Top bar | Text buttons for every action. | The main menu and the title on the left. Undo, redo, Find, revisions, and Export on the right. Turn and Delete move to the properties panel and the right-click menu. |
| 7 | Shortcuts | A list that covers the drawing at the start. | A window that opens with the ? key or from the main menu. |
| 8 | Zoom | A Fit button in the top bar. | Zoom controls at the bottom right. A click on the percentage fits the drawing. |

Leave out a control until its function works. For example, do not show the revision button before step 9 or the units button before step 6.

## Rules

1. **Sand has one meaning.** Sand marks what is selected, under the pointer, or ready to connect. The main button in a panel is light grey, not sand.
2. **Green and red on a part show its position.** In the comparison of revisions, the position colors are off, because green and red then mean added and removed.
3. **Red is a true red, and a loose line end is amber.** Peter decided this on 2026-12-15: red on the drawing means only closed or stopped, and the old red looked orange. The colors are in mock.css.

   | Color | Use | Dark theme | Light theme |
   |---|---|---|---|
   | `--stop-fill` | Fill of a closed valve or a stopped pump | #b02323 | #e05555 |
   | `--stop` | Dot and text for closed or stopped | #e04b4b | #b01b1b |
   | `--change` | Loose line end | #d9a64a | #9a6a10 |

   All three reds have a hue of 0 degrees. The old reds had a hue of 7 to 8 degrees, which made them look orange.
4. **Opening a panel does not move the drawing.** The one exception is a narrow window: the drawing moves so that the selected part stays visible.
5. **Esc closes one thing at a time:** first a menu, then a window, then the open value, then the selection.
6. **Symbols in the library have no boxes.** A box appears only under the pointer.
7. **Labels use normal sentence case.** The design has no headings in capital letters.
8. **Every control shows a visible result.** If an action changes something that is not on the screen, a message says what changed.

## Design changes of 2026-12-15

Peter picked these four changes. [options-1/index.html](options-1/index.html) shows each one beside the old design, and every control on that page works.

### 1. Parts that changed after a switch between states

- The outline of each part that changed lights up. There are no circles.
- Draw a copy of the symbol under the part, with no fill and a 13 px line in `--sand`.
- The opacity goes from 0 to 0.55 in 0.06 s, stays until 0.5 s, and is 0 at 0.75 s. Peter asked for half a second and then a quick fade.
- The color of the part changes at once.
- A fast second switch removes the old outlines.

### 2. Menu of a state

- The open state is one button: the name and a small down arrow (12 px) inside the same box. There are no three dots.
- A click anywhere on the open state opens or closes its menu. A click on another state opens that state.
- F2 renames the open state, and a right-click on any state opens its menu. Double-click no longer renames, because the first click opens the menu.
- Esc closes the menu, and the keyboard goes back to the state.

### 3. RO unit symbol

- The box and the four ports stay where they are.
- The letters RO are in the center (20, 0), size 20, weight 600, and always visible.
- The membrane is a dashed line from corner to corner, with a gap for the letters: (-40, -30) to (-1, -10.5), and (80, 30) to (41, 10.5). Each dash is 5 long with a space of 4.5.
- The words Feed, Product, Reject, and Flush are not in the symbol. They appear beside their ports when the pointer is on the unit, in the same style as other port names.

### 4. Values and units

- Every value with a unit has a number field and a unit list in one control. This includes the tank capacity.
- The list has only the common units: gal, L, m³, ft³, and in³ for capacity; psig, bar g, kPa g, psia, and bar a for pressure; in, mm, DN, and NPS for size.
- The user can type any valid unit after the number. A unit is valid if it measures the same thing: any volume for a capacity, any pressure for a pressure rating, any length for a size. The typed unit then joins the list of that value.
- Different ways to write a unit are the same. For example, in^3, in3, cu in, and cubic inches all become in³.
- Big and small letters make no difference, except in the prefixes m (a thousandth) and M (a million). mPa is not MPa, and Ml is refused because it can mean mL or ML.
- A unit that does not fit gives an error that names the unit and shows examples, such as: “psi” is not a unit for capacity. Use a unit such as gal, in³, or bbl.
- The drawing shows the unit as typed or picked. A new unit keeps the number, and a link offers to convert it.
- No pressure can be below a full vacuum. FluidDraw refuses -20 psig, and it checks the result of each conversion in the same way. A rounded full vacuum, such as -14.7 psig, is accepted.
- Pressure units without a reference, such as psi and bar, stay as typed. FluidDraw offers no conversion between them and gauge or absolute units, because the reference is not known.

The unit tables in `options-1/options.js` are a start. Check each factor against a standard before the app uses it.

## Not decided

- Peter accepted the design as a whole. He has not commented on each menu. The menus for steps 4 to 10 can change when Peter tries each step.
