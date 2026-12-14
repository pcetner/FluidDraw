// The public pages that the symbols were compared with. FluidDraw has no copy
// of a standard, so every symbol has the status "not checked against the
// standard". No picture from these pages is in FluidDraw: every symbol is
// drawn again from simple shapes.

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
export const machineDesign: Source = {
  title: "Machine Design: What's the difference between hydraulic circuit symbols?",
  url: "https://www.machinedesign.com/mechanical-motion-systems/article/21835491/whats-the-difference-between-hydraulic-circuit-symbols",
};
export const tamesonSolenoid: Source = {
  title: "Tameson: Solenoid valve symbols",
  url: "https://tameson.com/pages/solenoid-valve-symbols",
};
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
