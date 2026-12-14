# FluidDraw

FluidDraw will be a browser tool and a code library for drawing fluid system schematics, with parts such as pumps, valves, gauges, and filters. FluidDraw is a sister project to [ThermoDraw](https://github.com/pcetner/ThermoDraw).

The project is at step 2 of the plan. The page has three parts to drag and connect. The browser saves each drawing, and you can download a drawing as a text file and open the file again. [examples/cooling-loop.fluid.json](examples/cooling-loop.fluid.json) is an example file.

To run the test page, install [Node.js](https://nodejs.org) 22.12 or later and run these commands in this folder:

```
npm install
npm run dev
```

Then open http://localhost:5180 in a browser.

- [docs/plan.md](docs/plan.md) contains the design and the build steps.
- [docs/requirements.md](docs/requirements.md) contains the requirements that the plan must satisfy.
