/** Stat catalog: units, definitions, positions and how groups aggregate. */

export const COMPONENTS = {
  passYds: { label: "Passing yards", unit: "yds", kind: "yards", hint: 65 },
  passTD: { label: "Passing TDs", unit: "TD", kind: "count" },
  comp: { label: "Completions", unit: "comp", kind: "count" },
  att: { label: "Pass attempts", unit: "att", kind: "count" },
  int: { label: "Interceptions thrown", unit: "INT", kind: "count" },
  rushYds: { label: "Rushing yards", unit: "yds", kind: "yards", hint: 28 },
  rushTD: { label: "Rushing TDs", unit: "TD", kind: "count" },
  car: { label: "Carries", unit: "car", kind: "count" },
  recYds: { label: "Receiving yards", unit: "yds", kind: "yards", hint: 30 },
  recTD: { label: "Receiving TDs", unit: "TD", kind: "count" },
  rec: { label: "Receptions", unit: "rec", kind: "count" },
  tgt: { label: "Targets", unit: "tgt", kind: "count" },
  fumLost: { label: "Fumbles lost", unit: "fum", kind: "count" },
  sacks: { label: "Sacks", unit: "sacks", kind: "half" },
  tackles: { label: "Tackles", unit: "tkl", kind: "count" },
  fg: { label: "Field goals made", unit: "FG", kind: "count" },
  xp: { label: "Extra points made", unit: "XP", kind: "count" },
  longRec: { label: "Longest reception", unit: "yds", kind: "yards", hint: 11 },
  longRush: { label: "Longest rush", unit: "yds", kind: "yards", hint: 8 },
} as const satisfies Record<string, { label: string; unit: string; kind: "yards" | "count" | "half"; hint?: number }>;

export type Component = keyof typeof COMPONENTS;
export const COMPONENT_IDS = Object.keys(COMPONENTS) as Component[];

export const POSITIONS = ["QB", "RB", "WR", "TE", "K", "DST", "DL", "LB", "DB"] as const;
export type Position = (typeof POSITIONS)[number];

export type Category = "Passing" | "Rushing" | "Receiving" | "Combined" | "Fantasy" | "Other";

export interface StatDefinition {
  id: string;
  label: string;
  short: string;
  category: Category;
  unit: string;
  definition: string;
  settlement: string;
  /** How several players on one side combine. */
  aggregate: "sum" | "max" | "scorers" | "fantasy";
  components: Component[];
  positions: readonly Position[];
  /** Suggested +/- increment. Direct input is never restricted to it. */
  step: number;
  /** Integer units per 1.0 of the stat; pushes are exact at this precision. */
  scale: number;
  /** Fantasy presets only. */
  rule?: "standard" | "half" | "ppr" | "custom";
}

const SKILL = ["QB", "RB", "WR", "TE"] as const;
const CATCH = ["RB", "WR", "TE"] as const;
const IDP = ["DL", "LB", "DB"] as const;
const OFFICIAL = "Final box-score value. Overtime counts.";
export const FANTASY_SCALE = 10000;

function st(id: string, label: string, short: string, category: Category, unit: string, components: Component[],
  positions: readonly Position[], step: number, definition: string, more: Partial<StatDefinition> = {}): StatDefinition {
  return { id, label, short, category, unit, components, positions, step, definition, settlement: OFFICIAL, aggregate: "sum", scale: 1, ...more };
}

const FANTASY_COMPS: Component[] = COMPONENT_IDS.filter((c) => c !== "longRec" && c !== "longRush");
const fantasy = (id: string, label: string, short: string, rule: StatDefinition["rule"], d: string) =>
  st(id, label, short, "Fantasy", "pts", FANTASY_COMPS, [...SKILL, "K", ...IDP], 0.5,
    `${d} Each player is scored on their own, then the side is added up.`,
    { aggregate: "fantasy", rule, scale: FANTASY_SCALE, settlement: "Points from final stats and the scoring rules saved with the challenge." });

export const STATS: StatDefinition[] = [
  fantasy("fpPPR", "Fantasy points, full PPR", "PPR points", "ppr", "One point per reception."),
  fantasy("fpHalf", "Fantasy points, half PPR", "Half-PPR points", "half", "Half a point per reception."),
  fantasy("fpStd", "Fantasy points, standard", "Standard points", "standard", "No points for receptions."),
  fantasy("fpCustom", "Fantasy points, your scoring", "Custom points", "custom", "Uses the weights and bonuses in your scoring settings."),
  st("passYds", "Passing yards", "Pass yds", "Passing", "yds", ["passYds"], ["QB"], 5, "Gross passing yards; sack yardage isn't subtracted. Can be negative."),
  st("passTD", "Passing TDs", "Pass TDs", "Passing", "TD", ["passTD"], ["QB"], 0.5, "Touchdown passes thrown."),
  st("comp", "Completions", "Completions", "Passing", "comp", ["comp"], ["QB"], 1, "Completed passes."),
  st("att", "Pass attempts", "Attempts", "Passing", "att", ["att"], ["QB"], 1, "Passes thrown, not counting sacks."),
  st("int", "Interceptions thrown", "INTs", "Passing", "INT", ["int"], ["QB"], 0.5, "Passes intercepted. The higher total wins, so more is “better” here."),
  st("rushYds", "Rushing yards", "Rush yds", "Rushing", "yds", ["rushYds"], ["QB", "RB"], 5, "Net rushing yards. Can be negative."),
  st("rushTD", "Rushing TDs", "Rush TDs", "Rushing", "TD", ["rushTD"], ["QB", "RB"], 0.5, "Touchdowns scored on a rush."),
  st("car", "Carries", "Carries", "Rushing", "car", ["car"], ["QB", "RB"], 1, "Rushing attempts."),
  st("recYds", "Receiving yards", "Rec yds", "Receiving", "yds", ["recYds"], CATCH, 5, "Receiving yards. Can be negative."),
  st("recTD", "Receiving TDs", "Rec TDs", "Receiving", "TD", ["recTD"], CATCH, 0.5, "Touchdown catches."),
  st("rec", "Receptions", "Receptions", "Receiving", "rec", ["rec"], CATCH, 1, "Passes caught."),
  st("tgt", "Targets", "Targets", "Receiving", "tgt", ["tgt"], CATCH, 1, "Passes thrown to the player."),
  st("scrim", "Scrimmage yards (rushing + receiving)", "Scrimmage yds", "Combined", "yds", ["rushYds", "recYds"], [...SKILL], 5, "Rushing yards plus receiving yards. Passing yards don't count."),
  st("passRushYds", "Passing + rushing yards", "Pass+rush yds", "Combined", "yds", ["passYds", "rushYds"], ["QB"], 5, "Passing yards plus the player's own rushing yards."),
  st("offTD", "Total offensive TDs", "Off. TDs", "Combined", "TD", ["rushTD", "recTD"], [...SKILL], 0.5, "Rushing plus receiving touchdowns. Passing, return and defensive touchdowns don't count."),
  st("passRushTD", "Passing + rushing TDs", "Pass+rush TDs", "Combined", "TD", ["passTD", "rushTD"], ["QB"], 0.5, "Touchdowns thrown plus touchdowns run in. Receiving touchdowns don't count."),
  st("touches", "Total touches", "Touches", "Combined", "tch", ["car", "rec"], [...SKILL], 1, "Carries plus receptions."),
  st("anyTD", "Players to score a TD", "TD scorers", "Other", "scorers", ["rushTD", "recTD"], [...SKILL], 0.5,
    "Counts players on the side with at least one rushing or receiving TD. Passing TDs don't count, and a second TD adds nothing.", { aggregate: "scorers" }),
  st("longRec", "Longest reception", "Long rec", "Other", "yds", ["longRec"], CATCH, 1, "The single longest catch by anyone on the side. Not added together.", { aggregate: "max" }),
  st("longRush", "Longest rush", "Long rush", "Other", "yds", ["longRush"], ["QB", "RB"], 1, "The single longest run by anyone on the side. Not added together.", { aggregate: "max" }),
  st("fumLost", "Fumbles lost", "Fum lost", "Other", "fum", ["fumLost"], [...SKILL], 0.5, "Fumbles recovered by the opponent."),
  st("fg", "Field goals made", "FGs", "Other", "FG", ["fg"], ["K"], 0.5, "Field goals made from any distance."),
  st("xp", "Extra points made", "XPs", "Other", "XP", ["xp"], ["K"], 0.5, "Extra-point kicks made."),
  st("sacks", "Sacks", "Sacks", "Other", "sacks", ["sacks"], IDP, 0.5, "Individual sacks. Half sacks count as 0.5.", { scale: 2 }),
  st("tackles", "Tackles", "Tackles", "Other", "tkl", ["tackles"], IDP, 1, "Solo plus assisted tackles."),
];

const BY_ID = new Map(STATS.map((s) => [s.id, s]));
export function getStat(id: string): StatDefinition {
  const s = BY_ID.get(id);
  if (!s) throw new Error(`Unknown stat: ${id}`);
  return s;
}
export const isStat = (id: string): boolean => BY_ID.has(id);

/** Projections a position must have before we'll price a stat that uses them. */
const CORE: Record<Position, Component[]> = {
  QB: ["passYds", "passTD"], RB: ["rushYds", "rushTD"], WR: ["recYds", "recTD", "rec"], TE: ["recYds", "recTD", "rec"],
  K: ["fg", "xp"], DST: [], DL: ["tackles", "sacks"], LB: ["tackles", "sacks"], DB: ["tackles"],
};
export const coreFor = (pos: Position, stat: StatDefinition): Component[] => {
  if (stat.components.length === 1) return stat.components;
  const core = CORE[pos].filter((c) => stat.components.includes(c));
  return core.length || stat.aggregate === "fantasy" ? core : stat.components;
};
/** Inputs worth showing for a position in editors. */
export const relevantComponents = (pos: Position): Component[] => {
  if (pos === "QB") return ["passYds", "passTD", "comp", "att", "int", "rushYds", "rushTD", "car", "longRush", "fumLost"];
  if (pos === "RB") return ["rushYds", "rushTD", "car", "recYds", "recTD", "rec", "tgt", "longRush", "longRec", "fumLost"];
  if (pos === "WR" || pos === "TE") return ["recYds", "recTD", "rec", "tgt", "longRec", "rushYds", "rushTD", "car", "fumLost"];
  if (pos === "K") return ["fg", "xp"];
  if (pos === "DST") return [];
  return ["tackles", "sacks"];
};
