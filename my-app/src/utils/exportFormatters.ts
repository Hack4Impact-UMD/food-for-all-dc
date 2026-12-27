const DIETARY_RESTRICTION_LABELS: Array<[string, string]> = [
  ["halal", "Halal"],
  ["kidneyFriendly", "Kidney Friendly"],
  ["lowSodium", "Low Sodium"],
  ["lowSugar", "Low Sugar"],
  ["microwaveOnly", "Microwave Only"],
  ["softFood", "Soft Food"],
  ["vegan", "Vegan"],
  ["vegetarian", "Vegetarian"],
  ["heartFriendly", "Heart Friendly"],
];

const DISPLAY_LABELS = [
  ...DIETARY_RESTRICTION_LABELS,
  ["noCookingEquipment", "No Cooking Equipment"],
  ["glutenFree", "Gluten Free"],
  ["nutFree", "Nut Free"],
  ["dairyFree", "Dairy Free"],
  ["kosher", "Kosher"],
];

export const deliveryRestrictionLabels = (data?: Record<string, unknown>): string[] => {
  if (!data) return [];
  const labels = DISPLAY_LABELS.filter(([key]) => data[key] === true).map(([, label]) => label);
  if (Array.isArray(data.foodAllergens)) {
    for (const item of data.foodAllergens) {
      if (typeof item === "string" && item.trim()) labels.push(`Allergy: ${item.trim()}`);
    }
  }
  const other = Array.isArray(data.other) ? data.other : [data.other];
  for (const item of [...other, data.otherText]) {
    if (typeof item === "string" && item.trim()) labels.push(`Other: ${item.trim()}`);
  }
  if (data.other === true && !labels.some((label) => label.startsWith("Other: "))) {
    labels.push("Other");
  }
  return labels;
};

export const formatDietaryRestrictionsForExport = (
  dietaryRestrictions:
    | {
        foodAllergens?: string[];
        other?: boolean;
        otherText?: string;
        dietaryPreferences?: string;
        [key: string]: unknown;
      }
    | undefined
): string => {
  if (!dietaryRestrictions) {
    return "None";
  }

  const values = DIETARY_RESTRICTION_LABELS.filter(
    ([key]) => dietaryRestrictions[key] === true
  ).map(([, label]) => label);

  if ((dietaryRestrictions.foodAllergens ?? []).length > 0) {
    values.push(...(dietaryRestrictions.foodAllergens ?? []));
  }

  if (dietaryRestrictions.other === true) {
    values.push("Other");
  }

  if (
    typeof dietaryRestrictions.otherText === "string" &&
    dietaryRestrictions.otherText.trim() !== ""
  ) {
    values.push(dietaryRestrictions.otherText.trim());
  }

  if (
    typeof dietaryRestrictions.dietaryPreferences === "string" &&
    dietaryRestrictions.dietaryPreferences.trim() !== ""
  ) {
    values.push(dietaryRestrictions.dietaryPreferences.trim());
  }

  return values.length > 0 ? values.join(", ") : "None";
};
