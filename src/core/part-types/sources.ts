// Sources for the symbol notes. Each part records the edition or guide checked.
// FluidDraw draws each symbol from simple shapes.

import type { Source } from "../model";

const commons = (title: string, path: string): Source =>
  ({ title: `Wikimedia Commons: ${title}`, url: `https://upload.wikimedia.org/wikipedia/commons/${path}` });

// ------------------------------------------------- fluid power (ISO 1219)

export const hydraulicsOnline: Source = {
  title: "Hydraulics Online: Hydraulic symbols (e-book, PDF)",
  url: "https://hydraulicsonline.com/wp-content/uploads/2024/03/HYDRAULICS-ONLINE-EBOOK-HYDRAULIC-SYMBOLS.pdf",
};
export const hansaFlex: Source = {
  title: "Hansa-Flex: Graphical symbols for hydraulics (poster, PDF)",
  url: "https://www.hansa-flex.de/fileadmin/hansaflex/Technical_Information/Technical_Posters/Poster_Hydraulic-Symbols_2022_EN.pdf",
};
export const tubesInternational: Source = {
  title: "Tubes International: Hydraulic symbols",
  url: "https://www.tubes-international.com/technical-information/hydraulic-symbols/",
};
export const schmitter: Source = {
  title: "Schmitter Hydraulik: Hydraulic components, ISO 1219 symbols, page 17",
  url: "https://schmitter-hydraulik.de/wp-content/uploads/2026/01/HydraulicComponents_012016_en.pdf#page=17",
};
export const machineDesign: Source = {
  title: "Machine Design: What's the difference between hydraulic circuit symbols?",
  url: "https://www.machinedesign.com/mechanical-motion-systems/article/21835491/whats-the-difference-between-hydraulic-circuit-symbols",
};
export const tamesonSolenoid: Source = {
  title: "Tameson: Solenoid valve symbols",
  url: "https://tameson.com/pages/solenoid-valve-symbols",
};
/** Pages 588 to 593 of the catalogue. */
export const abdex: Source = { title: "Abdex: Hydraulic and pneumatic symbols (catalogue, pages 588 to 593)" };
export const fluidPower = {
  pump: commons("Symbol Hydro pump", "8/86/Symbol_Hydro_pump.svg"),
  stopValve: commons("Symbol Stop valve", "f/ff/Symbol_Stop_valve.svg"),
  manometer: commons("Symbol Manometer", "b/b9/Symbol_Manometer.svg"),
  valve22: commons("Symbol 2-2 valve", "7/75/Symbol_2-2_ski_selector_valve.svg"),
  checkValve: commons("Symbol Check valve", "4/44/Symbol_Check_valve.svg"),
  reliefValve: commons("Symbol Pressure relief valve", "2/21/Symbol_Pressure_relief_valve.svg"),
  filter: commons("Symbol Fluid filter", "d/dd/Symbol_Fluid-Filter.svg"),
  flowMeter: commons("Symbol Flow rate measuring instrument", "e/ee/Symbol_Flow_rate_measuring_instrument.svg"),
  thermometer: commons("Symbol Temperature gauge", "b/b2/Symbol_Fluid-Temperature_gauge.svg"),
  reservoir: commons("Symbol Liquid reservoir", "a/af/Symbol_Liquid_reservoir_%28connected_to_Atmosphere%29.svg"),
} as const;

// ----------------------------------- process plants (ISA-5.1, ISO 10628)

/** Only the text was at hand. The shapes in its tables were missing. */
export const isaText: Source = { title: "ANSI/ISA-5.1-2009, the text only, without the drawings" };
export const isaRegulator: Source = {
  title: "ANSI/ISA-5.1-2009, Table 5.4.3, item 11, external pressure tap",
  url: "https://learncontrolsystems.com/ISA_Standard_5-1_2009.pdf#page=53",
};
export const isaRegulatorTag: Source = {
  title: "ISA-5.1-1984 (R1992), section 6.6, self-contained pressure reducing regulator tagged PCV",
  url: "https://catedras.facet.unt.edu.ar/iidpr/wp-content/uploads/sites/86/2016/08/Tema-1-Anexo-Normas-de-Documentacion.pdf#page=35",
};
export const projectMaterialsCommon: Source = {
  title: "Projectmaterials: Common P&ID symbols",
  url: "https://blog.projectmaterials.com/quick-answers/epc/common-pid-symbols/",
};
export const projectMaterialsInstruments: Source = {
  title: "Projectmaterials: P&ID symbols for instruments",
  url: "https://blog.projectmaterials.com/instrumentation/pid-symbols/",
};
export const aiche: Source = {
  title: "AIChE ChEnected: P&ID symbology primer",
  url: "https://chenected.aiche.org/2010/09/pid-part-3-symbology-primer",
};
export const wikipediaPid: Source = {
  title: "Wikipedia: Piping and instrumentation diagram",
  url: "https://en.wikipedia.org/wiki/Piping_and_instrumentation_diagram",
};
export const tamesonValves: Source = {
  title: "Tameson: Valve symbols in P&ID",
  url: "https://tameson.com/pages/valve-symbols-pid",
};
export const process = {
  pump: commons("Pump, liquid type (general) (ISO 10628-2)", "8/80/Pump,_liquid_type_(general)_(ISO_10628-2).svg"),
  pumpOld: commons("Pump", "9/94/Pump.svg"),
  ballValve: commons("Ball valve", "b/be/Ball_valve.svg"),
  instrument: commons("Discrete instrument (field)", "0/0d/Discrete_instrument_(field).svg"),
  checkValve: commons("Check valve (general) (ISO 10628-2)", "0/03/Check_valve_(general)_(ISO_10628-2).svg"),
  safetyValve: commons("Safety valve, spring loaded, globe type (ISO 10628-2)", "0/01/Safety_valve,_spring_loaded,_globe_type_(ISO_10628-2).svg"),
  safetyValveAngle: commons("Safety valve, spring loaded, globe angle type (ISO 10628-2)", "0/03/Safety_valve,_spring_loaded,_globe_angle_type_(ISO_10628-2).svg"),
  filter: commons("Liquid filter (general) (ISO 10628-2)", "8/8b/Liquid_filter_(general)_-_ISO_10628-2.svg"),
  filterOld: commons("Filter symbol", "5/5a/Filter-symbol.svg"),
  vessel: commons("Tank, vessel with dished ends (ISO 10628-2)", "3/3f/Tank,_vessel_with_dished_ends_-_ISO_10628-2.svg"),
  vesselOld: commons("Pressurized vessel, vertical", "7/79/Pressurized_vessel_vertical.svg"),
} as const;

// Public diagrams and equipment drawings used for the water system library.
const stencils = (title: string, path: string): Source => ({
  title: "draw.io: " + title, url: "https://app.diagrams.net/stencils/" + path + ".xml",
});
const dexpi = (type: string): Source => ({
  title: "DEXPI P&ID Specification 1.4: " + type,
  url: "https://dexpi.org/static/pid_specification_1.4/reference/Piping/" + type + ".html",
});
export const waterSources = {
  instruments: stencils("Process instruments", "pid/instruments"),
  piping: stencils("Piping components", "pid/piping"),
  fittings: stencils("Fittings", "pid/fittings"),
  offPage: stencils("Off-page reference", "flowchart"),
  connector: dexpi("PipeOffPageConnector"),
  reducer: dexpi("PipeReducer"),
  drum: {title:"Tubes International: Hose reels and swivel connections",
    url:"https://www.tubes-international.com/products/hose-reels-and-hose-accessories/hose-reels/"},
  reel: {title:"Reelcraft: 7850 OLP spring retractable hose reel",
    url:"https://www.reelcraft.com/product/interactive-catalog/air-hose-reels/spring-retractable-air-hose-reels/7850-olp/"},
} satisfies Record<string,Source>;
