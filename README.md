# FluidDraw

FluidDraw will be a browser tool and a code library for drawing fluid system schematics, with parts such as pumps, valves, gauges, and filters. FluidDraw is a sister project to [ThermoDraw](https://github.com/pcetner/ThermoDraw).

The project is at step 6 of the plan. The page has ten parts to drag and connect, in three symbol styles. No symbol is fully checked against a published standard yet. The page `symbols.html` shows every symbol in every style. A drawing can have several named states, such as "Drain mode", and the page shows which valves and pumps change between two states. Each part has a name such as WBV-001, which FluidDraw suggests from the fluid of the line, the letters of the part type and a number. You can type another name, and the settings have the letters, the number range and the fluids. The browser saves each drawing, and you can download a drawing as a text file and open the file again. The folder [examples](examples) has two example files.

Open the drain-mode example and select the water line leaving the pump. Its properties include both design and measured pressures. Click a value to edit it. Use the units beside the zoom to see a conversion. “Copy line data” copies the size, material and pressure rating to each line you click. Done ends the run, and Undo takes it back.

The file keeps each part or line on one line of text. For example, `"size": "1 in"` keeps the typed size, and `"pressure": {"value": "150 psig", "marks": ["design"]}` keeps a marked pressure. A list holds several entries. Drawing settings include the fluids, line colors, atmospheric pressure and extra marks.

To run the test page, install [Node.js](https://nodejs.org) 22.12 or later and run these commands in this folder:

```
npm install
npm run dev
```

Then open http://localhost:5180 in a browser.

- [docs/plan.md](docs/plan.md) contains the design and the build steps.
- [docs/requirements.md](docs/requirements.md) contains the requirements that the plan must satisfy.
