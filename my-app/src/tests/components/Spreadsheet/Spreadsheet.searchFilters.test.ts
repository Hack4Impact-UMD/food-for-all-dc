import fs from "fs";
import path from "path";
import { describe, expect, it } from "@jest/globals";

describe("Spreadsheet search filter regression guards", () => {
  const sourcePath = path.resolve(__dirname, "../../../components/Spreadsheet/Spreadsheet.tsx");
  const source = fs.readFileSync(sourcePath, "utf8");

  it("loads remaining pages before applying a user sort", () => {
    expect(source).toContain("if (hasMore && !loadingMore) {");
    expect(source).toContain("void loadAllRemaining();");
  });

  it("supports multi-value key:value filters for the Clients page search", () => {
    expect(source).toContain("splitFilterValues(searchValue)");
    expect(source).toContain("matchesAnySearchValue");
    expect(source).toContain("normalizeSearchKeyword(keyword)");
  });

  it("keeps client autocomplete suggestions aligned with visible header labels", () => {
    expect(source).toContain("const tableFieldLabels = fields");
    expect(source).toContain("const fieldKeysAndAliases = Object.entries(clientFieldMappings)");
    expect(source).toContain("const visibleCustomFieldLabels = customColumns");
    expect(source).toContain("return Array.from(new Set([...tableFieldLabels, ...fieldKeysAndAliases, ...visibleCustomFieldLabels]));");
    expect(source).toContain('"deliveryDetails.dietaryRestrictions": ["dietary restrictions", "dietary"]');
    expect(source).toContain('lifeChallenges: ["lifestyle challenges", "life challenges"]');
    expect(source).toContain('lifeChallenges: "Lifestyle Challenges"');
    expect(source).toContain('lifeChallenges: client.lifeChallenges || ""');
    expect(source).toContain("tefapCertDate: [...TEFAP_CERT_DATE_SEARCH_ALIASES]");
    expect(source).toContain("isMappedSearchFieldVisible(keyword, visibleFieldKeys");
    expect(source).toContain('case "tefapcertdate":');
  });

  it("shows multi-value examples in the Clients page search placeholder", () => {
    expect(source).toContain(
      'placeholder=\'Search clients (e.g., smith; name:john,jane; address:"123 Main St NE"; gender:female,male)\''
    );
  });

  it("searches the complete displayed client address", () => {
    expect(source).toContain("formatAddressWithQuadrantAndUnit(");
    expect(source).toContain('`${formattedAddress}${row.zipCode ? ` ${row.zipCode}` : ""}`');
  });
});
