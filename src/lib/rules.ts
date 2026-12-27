/**
 * Plain English: the food-safety rulebook.
 * - Which dishes each diet may eat (veg, Jain, eggetarian, non-veg).
 * - Which dishes contain something the user is allergic to.
 * - Tidying up what people type ("Peanuts", "nuts", "non-veg") into standard words.
 * These checks run in code on the server, so no AI model and no hidden text in
 * restaurant data can switch them off.
 */

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPES)[number];

/** The allergens that appear in the dataset. */
export const KNOWN_ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"] as const;

export const DIET_LABELS: Record<Diet, string> = {
  veg: "vegetarian (no meat, fish or egg)",
  jain: "Jain (vegetarian and Jain-friendly dishes only)",
  eggetarian: "eggetarian (vegetarian plus egg)",
  nonveg: "non-vegetarian (eats everything)",
};

const DIET_ALIASES: Record<string, Diet> = {
  veg: "veg",
  vegetarian: "veg",
  "pure veg": "veg",
  "pure-veg": "veg",
  jain: "jain",
  eggetarian: "eggetarian",
  eggitarian: "eggetarian",
  "ovo vegetarian": "eggetarian",
  "ovo-vegetarian": "eggetarian",
  egg: "eggetarian",
  nonveg: "nonveg",
  "non-veg": "nonveg",
  "non veg": "nonveg",
  non_veg: "nonveg",
  "non-vegetarian": "nonveg",
  "non vegetarian": "nonveg",
  nonvegetarian: "nonveg",
  omnivore: "nonveg",
};

/** "Non-Veg" -> "nonveg". Returns null if we can't tell. */
export function normalizeDiet(input: unknown): Diet | null {
  if (typeof input !== "string") return null;
  const key = input.trim().toLowerCase().replace(/\s+/g, " ");
  return DIET_ALIASES[key] ?? null;
}

const ALLERGEN_ALIASES: Record<string, string[]> = {
  peanut: ["peanut"],
  peanuts: ["peanut"],
  groundnut: ["peanut"],
  groundnuts: ["peanut"],
  nut: ["peanut", "tree_nut"],
  nuts: ["peanut", "tree_nut"],
  tree_nut: ["tree_nut"],
  tree_nuts: ["tree_nut"],
  treenut: ["tree_nut"],
  treenuts: ["tree_nut"],
  cashew: ["tree_nut"],
  cashews: ["tree_nut"],
  almond: ["tree_nut"],
  almonds: ["tree_nut"],
  walnut: ["tree_nut"],
  walnuts: ["tree_nut"],
  pistachio: ["tree_nut"],
  pistachios: ["tree_nut"],
  dairy: ["dairy"],
  milk: ["dairy"],
  lactose: ["dairy"],
  cheese: ["dairy"],
  paneer: ["dairy"],
  ghee: ["dairy"],
  butter: ["dairy"],
  curd: ["dairy"],
  gluten: ["gluten"],
  wheat: ["gluten"],
  maida: ["gluten"],
  soy: ["soy"],
  soya: ["soy"],
  soybean: ["soy"],
  soybeans: ["soy"],
  egg: ["egg"],
  eggs: ["egg"],
  shellfish: ["shellfish"],
  prawn: ["shellfish"],
  prawns: ["shellfish"],
  shrimp: ["shellfish"],
  shrimps: ["shellfish"],
  crab: ["shellfish"],
  crabs: ["shellfish"],
  lobster: ["shellfish"],
  seafood: ["shellfish", "fish"],
};

/**
 * Accepts a list (or a comma-separated string) and returns clean, de-duplicated
 * allergen words. Known names are mapped to the dataset's words; anything else
 * is kept (e.g. "fish", "mushroom") and matched against dish names instead.
 */
export function normalizeAllergens(input: unknown): string[] {
  const raw: unknown[] = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(/[,;]/)
      : [];
  const out = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const cleaned = item
      .trim()
      .toLowerCase()
      .replace(/[-\s]+/g, "_")
      .replace(/[^a-z_]/g, "")
      .replace(/^_+|_+$/g, "")
      .slice(0, 30);
    if (!cleaned || cleaned === "none" || cleaned === "no" || cleaned === "nil") continue;
    for (const canonical of ALLERGEN_ALIASES[cleaned] ?? [cleaned]) out.add(canonical);
    if (out.size >= 20) break;
  }
  return [...out];
}

export interface DishFacts {
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  allergens: string[];
}

export interface SafetyProfile {
  diet: Diet;
  allergens: string[];
}

/** Does this diet allow this dish? */
export function dietAllows(diet: Diet, dish: Pick<DishFacts, "veg_type" | "jain_friendly">): boolean {
  switch (diet) {
    case "veg":
      return dish.veg_type === "veg";
    case "jain":
      return dish.veg_type === "veg" && dish.jain_friendly;
    case "eggetarian":
      return dish.veg_type === "veg" || dish.veg_type === "egg";
    case "nonveg":
      return true;
    default:
      return false; // unknown diet: be safe and allow nothing
  }
}

/** True if the allergen word appears as a word in the dish name (e.g. "egg" in "Egg Fried Rice"). */
function nameMentions(dishName: string, allergen: string): boolean {
  const word = allergen.replace(/_/g, " ").trim();
  if (word.length < 3) return false;
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${escaped}(s|es)?\\b`, "i").test(dishName);
}

/**
 * Returns the reasons a dish is NOT safe for this person (empty list = safe).
 * Checks the diet first, then each allergen against the dish's allergen list
 * and its name.
 */
export function dishViolations(profile: SafetyProfile, dish: DishFacts): string[] {
  const reasons: string[] = [];
  if (!dietAllows(profile.diet, dish)) {
    if (profile.diet === "jain" && dish.veg_type === "veg") {
      reasons.push("not Jain-friendly");
    } else {
      reasons.push(`it is ${dish.veg_type === "nonveg" ? "non-vegetarian" : "made with egg"}, which a ${profile.diet} diet excludes`);
    }
  }
  const dishAllergens = dish.allergens.map((a) => a.toLowerCase());
  for (const allergen of profile.allergens) {
    if (dishAllergens.includes(allergen) || nameMentions(dish.name, allergen)) {
      reasons.push(`contains ${allergen.replace(/_/g, " ")}, which you are allergic to`);
    }
  }
  return reasons;
}

export function isDishSafe(profile: SafetyProfile, dish: DishFacts): boolean {
  return dishViolations(profile, dish).length === 0;
}
