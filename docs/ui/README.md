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
| 2 | States bar | A row above the drawing, with Rename, Duplicate, arrows, and Delete always visible. | A floating bar at the bottom middle: the state tabs, a plus button, and Compare. The three dots on the open tab hold the other actions. |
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
   | `--stop-fill` | Fill of a closed valve or a stopped pump | #c62828 | #ee6262 |
   | `--stop` | Dot and text for closed or stopped | #f25757 | #c41e1e |
   | `--change` | Loose line end | #d9a64a | #9a6a10 |

   All three reds have a hue of 0 degrees. The old reds had a hue of 7 to 8 degrees, which made them look orange.
4. **Opening a panel does not move the drawing.** The one exception is a narrow window: the drawing moves so that the selected part stays visible.
5. **Esc closes one thing at a time:** first a menu, then a window, then the open value, then the selection.
6. **Symbols in the library have no boxes.** A box appears only under the pointer.
7. **Labels use normal sentence case.** The design has no headings in capital letters.
8. **Every control shows a visible result.** If an action changes something that is not on the screen, a message says what changed.

## Not decided

- Peter accepted the design as a whole. He has not commented on each menu. The menus for steps 4 to 10 can change when Peter tries each step.
