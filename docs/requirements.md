# FluidDraw requirements

This file records the answers that Peter gave on 2026-12-13. The plan must satisfy these answers. A change to a requirement needs Peter's agreement.

| Topic | Requirement |
|---|---|
| Purpose | The drawing is a system schematic that makes the operation of the system completely clear. The information can move to an advanced simulation tool with reasonable effort. |
| Symbol standards | The user can select ISO 1219, ISA-5.1 with ISO 10628, or a custom style that the user can adjust. The default is not decided. |
| Names | Each part has a prefix from the fluid and the part type. Examples are WFM (water flow meter) and APG (air pressure gauge). The names are an editable library with ISA and ISO options. |
| Source of the fluid letter | The software suggests the letter from the connected line, and the user can change the name. |
| Numbers | Each part needs a number. The user selects the numbering scheme, for example -0XX for the main schematic and -1XX for a subsystem. The scheme must be easy to change. |
| Fluids | One schematic can contain several fluids. |
| Line data | Lines have optional size, material, pressure rating, and length. Data is easy to copy between lines. Checkboxes mark values as approximate, measured, design, and so on. |
| Units | Values stay in the unit that the user typed, and the user can easily switch between systems. Psi, psig, and bar can appear together. |
| Output | The page is the main visual. Schematics can also be exchanged with, and rebuilt in, professional tools. Peter has no licenses for those tools. |
| Child schematics | A larger schematic can contain other schematics as children. Moving between nodes is clear and easy, near or far apart. |
| Child links | A parent links to one revision of a child. A user who saves over that revision receives a warning with the list of affected schematics, and is encouraged to make a new revision or to verify that nothing breaks. |
| Child display | The user can switch a child between a simplified block and a full copy in place. |
| Symbol editor | Users have a clear interface to make symbols and to modify new and existing symbols. |
| States | Part states are visible and customizable, for example green fill for normally open valves and red fill for normally closed valves. |
| Named states | A new schematic starts with one state named "Default State". The user can switch between named states, and the page shows the transitions very clearly. |
| Revisions | Revisions have a number, a last changed date, and a list of changes. Saving a revision is as painless as possible. Differences are visible in the raw file and on the page. |
| Storage | Files stay on the user's computer, in the browser cache, with download and import. A downloaded file contains all library and custom part data. |
| Access | FluidDraw runs mainly in the browser. Programs can use FluidDraw as a library, a documented file format, a command-line tool, and an MCP server. Direct use by an LLM is important. |
| Language | Any language is acceptable, with a slight preference for Rust or for reuse of ThermoDraw code. |
| Repository | The source code and the web page are public. FluidDraw is free for noncommercial use, and commercial use needs a separate license (Peter, 2026-12-16). |
| ThermoDraw | FluidDraw keeps the drag and connect behavior and the visual style of ThermoDraw. |
| Way of working | Peter leads the direction. Work arrives in small steps that Peter can try and change, not as one large finished project. |
