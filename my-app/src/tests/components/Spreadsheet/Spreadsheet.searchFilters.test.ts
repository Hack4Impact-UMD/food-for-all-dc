import fs from "fs";
import path from "path";
import { describe, expect, it, jest } from "@jest/globals";
import { renderHook } from "@testing-library/react";
import { useCompleteSort } from "../../../components/Spreadsheet/sortPagination";

describe("Spreadsheet search filter regression guards", () => {
  const sourcePath = path.resolve(__dirname, "../../../components/Spreadsheet/Spreadsheet.tsx");
  const source = fs.readFileSync(sourcePath, "utf8");

  it("loads all pages on user sort and again after a refresh without a second click", () => {
    const loadAllRemaining = jest.fn(() => Promise.resolve());
    const { rerender } = renderHook(
      ({ sorted, more, loading }) => useCompleteSort(sorted, more, loading, null, loadAllRemaining),
      { initialProps: { sorted: false, more: true, loading: false } }
    );
    expect(loadAllRemaining).not.toHaveBeenCalled();
    rerender({ sorted: true, more: true, loading: false });
    rerender({ sorted: true, more: false, loading: false });
    rerender({ sorted: true, more: false, loading: true });
    expect(loadAllRemaining).toHaveBeenCalledTimes(1);
    rerender({ sorted: true, more: true, loading: false });
    expect(loadAllRemaining).toHaveBeenCalledTimes(2);
  });

  it.each([true, false])("waits for a pending page or refresh (hasMore=%s)", (more) => {
    const loadAllRemaining = jest.fn(() => Promise.resolve());
    const { rerender } = renderHook(
      ({ loading, hasMore, failed }) =>
        useCompleteSort(true, hasMore, loading, failed, loadAllRemaining),
      { initialProps: { loading: true, hasMore: more, failed: false } }
    );
    expect(loadAllRemaining).not.toHaveBeenCalled();
    rerender({ loading: false, hasMore: true, failed: false });
    rerender({ loading: true, hasMore: true, failed: false });
    rerender({ loading: false, hasMore: true, failed: true });
    expect(loadAllRemaining).toHaveBeenCalledTimes(1);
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
