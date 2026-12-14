# Comparison of the app with the accepted mockup

Checked on 2026-12-14: commit `dbcf1a2` at 1440, 1024, 800, and 400 px, in the dark theme and the light theme. All eight layout changes from the [README](README.md) are in the app. The sizes, spacing, and colors agree with the mockup.

This list leaves out the parts that later steps build: Find, revisions, units, problems, values, fluid colors, part names, and the symbol editor.

## Fix first

1. **The Download button in the Export menu has no visible label.** Open the Export menu with the mouse. The button is a plain light bar in the dark theme and a plain black bar in the light theme. The label has the same color as the button: `.menu button[role=menuitem]` sets the color `--ink`, and it wins over `.btn.main`. The same rules also turn the button dark grey when the pointer or the keyboard focus is on it. Keep the colors of `.btn.main` in every case.

## Fix when the file is open

2. **Compare changes the open state.** Open Default State, click Compare, then click Done. Drain mode is now open. Return to the state that was open before the comparison.
3. **The tank and the solenoid valve have thinner lines in the library.** The tank line is 0.8 px wide and the solenoid valve line is 1.1 px wide. The other symbols have lines of 1.5 to 1.6 px. Give every symbol in the library the same line width, 1.6 px, whatever its scale.
4. **In the drawings menu, the buttons cover the download warning.** On the open drawing, the text stops at "Never downloade". Put the time and the warning on two lines, or show the three buttons only on the line of the title.
5. **A change label covers the pipe in Compare.** "Closed to open" is on top of the pipe that enters the turned ball valve. Put the label on a side of the part that has no line.
6. **The right-click menu opens with a sand ring around "Open".** Sand means selected, so the ring looks like a choice that the user made. After a right-click, give the keyboard focus to the menu itself. Show the ring after the first arrow key.

## Better than the mockup, keep

- The Normal position section in the properties panel.
- A click on a row of another state changes that state, and the drawing stays in the open state. The mockup switches the state.
- The list of every shortcut that works, and the lighter shade behind windows.
- In a narrow window, the drawing moves so that the selected valve stays beside the panel.

## Choice for a later step

When a ball valve, a solenoid valve, and a relief valve are selected together, the panel says that they share no settings. All three have the positions Open and Closed. The mockup lets one click set all of them. Add this when the panel for several parts gets its values in step 6.
