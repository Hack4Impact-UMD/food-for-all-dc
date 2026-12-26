import fs from "fs";
import path from "path";
import { describe, expect, it, jest } from "@jest/globals";
import { requestCompleteSort } from "../../../components/Spreadsheet/sortPagination";

describe("Spreadsheet search filter regression guards", () => {
  const sourcePath = path.resolve(__dirname, "../../../components/Spreadsheet/Spreadsheet.tsx");
  const source = fs.readFileSync(sourcePath, "utf8");

  it("loads remaining pages before applying a user sort", () => {
    const loadAllRemaining = jest.fn(() => Promise.resolve());
    const pendingRef = { current: false };

    requestCompleteSort(true, false, loadAllRemaining, pendingRef);

    expect(loadAllRemaining).toHaveBeenCalledTimes(1);
  });

  it("queues a complete sort load while a page is loading", () => {
    const loadAllRemaining = jest.fn(() => Promise.resolve());
    const pendingRef = { current: false };

    requestCompleteSort(true, true, loadAllRemaining, pendingRef);
    expect(loadAllRemaining).not.toHaveBeenCalled();
    expect(pendingRef.current).toBe(true);

    requestCompleteSort(true, false, loadAllRemaining, pendingRef);
    expect(loadAllRemaining).toHaveBeenCalledTimes(1);
    expect(pendingRef.current).toBe(false);
  });

  it("queues a complete sort during a refresh before hasMore is restored", () => {
    const loadAllRemaining = jest.fn(() => Promise.resolve());
    const pendingRef = { current: false };

    requestCompleteSort(false, true, loadAllRemaining, pendingRef);

    expect(loadAllRemaining).not.toHaveBeenCalled();
    expect(pendingRef.current).toBe(true);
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
