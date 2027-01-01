import React from "react";
import { describe, expect, it, jest } from "@jest/globals";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CaseWorker, ClientProfile } from "../../../types";
import BasicInfoForm, { filterReferralEntityOptions } from "./BasicInfoForm";

const options: CaseWorker[] = [
  { id: "edit_list", name: "Edit Case Worker List", organization: "", phone: "", email: "" },
  { id: "peter-1", name: "Peter Adams", organization: "Agency One", phone: "", email: "" },
  { id: "peter-2", name: "Peter Brown", organization: "Agency Two", phone: "", email: "" },
  { id: "alice", name: "Alice Jones", organization: "Peter Foundation", phone: "", email: "" },
  { id: "robin", name: "Robin Smith", organization: "Other Agency", phone: "", email: "" },
];

const filterState = (inputValue: string) => ({ inputValue });

const renderAutocomplete = (
  selectedCaseWorker: CaseWorker | null = null,
  handleCaseWorkerChange: (caseWorker: CaseWorker | null) => void = jest.fn()
) => {
  render(
    <BasicInfoForm
      clientProfile={{ headOfHousehold: "Adult" } as any}
      onPhoneTypeChange={jest.fn()}
      isEditing
      errors={{}}
      renderField={() => null}
      fieldLabelStyles={{}}
      selectedCaseWorker={selectedCaseWorker}
      caseWorkers={options.filter(({ id }) => id !== "edit_list")}
      setShowCaseWorkerModal={() => undefined}
      handleCaseWorkerChange={handleCaseWorkerChange}
    />
  );

  return screen.getByRole("combobox", { name: "" }) as HTMLInputElement;
};

const renderReferralDisplay = (
  selectedCaseWorker: CaseWorker | null = null,
  referralEntity: ClientProfile["referralEntity"] = null
) => {
  render(
    <BasicInfoForm
      clientProfile={{ headOfHousehold: "Adult", referralEntity } as any}
      onPhoneTypeChange={jest.fn()}
      isEditing={false}
      errors={{}}
      renderField={() => null}
      fieldLabelStyles={{}}
      selectedCaseWorker={selectedCaseWorker}
      caseWorkers={options.filter(({ id }) => id !== "edit_list")}
      setShowCaseWorkerModal={() => undefined}
      handleCaseWorkerChange={() => undefined}
    />
  );
};

describe("filterReferralEntityOptions", () => {
  it.each([
    ["Peter", ["peter-1", "peter-2"]],
    ["rob", ["robin"]],
    ["JONES", ["alice"]],
    ["not-a-case-worker", []],
  ])("filters arbitrary input %s against names", (searchText, expectedIds) => {
    expect(
      filterReferralEntityOptions(options, filterState(searchText)).map(({ id }) => id)
    ).toEqual(expectedIds);
  });

  it("matches case-insensitively and ignores surrounding spaces", () => {
    expect(filterReferralEntityOptions(options, filterState("  pEtEr  "))).toHaveLength(2);
  });

  it("shows all options, including list management, before searching", () => {
    expect(filterReferralEntityOptions(options, filterState(""))).toEqual(options);
  });

  it("does not match text found only in an organization", () => {
    expect(filterReferralEntityOptions(options, filterState("Foundation"))).toEqual([]);
  });
});

describe("BasicInfoForm referral entity autocomplete", () => {
  const referralOptions = () =>
    within(screen.getByRole("listbox")).getAllByRole("option").map((option) => option.textContent);

  it("renders only the matching name for arbitrary typed text on the Client Profile page", async () => {
    const input = renderAutocomplete();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "peter" } });

    await waitFor(() => {
      expect(referralOptions()).toEqual([
        "Peter Adams, Agency One",
        "Peter Brown, Agency Two",
      ]);
    });

    fireEvent.change(input, { target: { value: "rob" } });

    await waitFor(() => {
      expect(referralOptions()).toEqual([
        "Robin Smith, Other Agency",
      ]);
    });
    expect(screen.queryByText("Peter Adams, Agency One")).toBeNull();
    expect(screen.queryByText("Peter Brown, Agency Two")).toBeNull();
    expect(screen.queryByText("Alice Jones, Peter Foundation")).toBeNull();
    expect(screen.queryByText("Edit Case Worker List")).toBeNull();
  });

  it("shows every choice when opening a saved referral", () => {
    renderAutocomplete(options[1]);

    fireEvent.click(screen.getByTitle("Open"));

    expect(referralOptions()).toEqual([
      "Edit Case Worker List",
      "Peter Adams, Agency One",
      "Peter Brown, Agency Two",
      "Alice Jones, Peter Foundation",
      "Robin Smith, Other Agency",
    ]);
  });

  it("restores the saved referral when typed text is abandoned", () => {
    const handleCaseWorkerChange = jest.fn();
    const input = renderAutocomplete(options[1], handleCaseWorkerChange);

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "rob" } });
    fireEvent.blur(input);

    expect(input.value).toBe("Peter Adams, Agency One");
    expect(handleCaseWorkerChange).not.toHaveBeenCalled();
  });
});

describe("BasicInfoForm spacing", () => {
  it("reserves DOB spacing only while editing", () => {
    const props = {
      onPhoneTypeChange: jest.fn(),
      clientProfile: {} as any,
      errors: {},
      renderField: () => null,
      fieldLabelStyles: {},
      selectedCaseWorker: null,
      caseWorkers: [],
      setShowCaseWorkerModal: () => undefined,
      handleCaseWorkerChange: () => undefined,
    };
    const { rerender } = render(<BasicInfoForm {...props} isEditing={false} />);
    const dateOfBirthSection = screen.getByText("DATE OF BIRTH").parentElement!;

    expect(getComputedStyle(dateOfBirthSection).minHeight).toBe("");

    rerender(<BasicInfoForm {...props} isEditing />);

    expect(getComputedStyle(dateOfBirthSection).minHeight).toBe("130px");
  });
});

describe("BasicInfoForm contact fields", () => {
  const props = {
    onPhoneTypeChange: jest.fn(),
    clientProfile: {} as any,
    errors: {},
    renderField: () => null,
    fieldLabelStyles: {},
    selectedCaseWorker: null,
    caseWorkers: [],
    setShowCaseWorkerModal: () => undefined,
    handleCaseWorkerChange: () => undefined,
    addressError: "This suggestion has no house number.",
  };

  it("offers Voice only for a valid confirmed cell, including an alternative number", () => {
    const clientProfile = {
      phone: "202-555-0100",
      phoneType: "Landline",
      alternativePhone: "+1 (202) 555-0101",
      alternativePhoneType: "Cell",
    } as ClientProfile;
    const { rerender } = render(
      <BasicInfoForm {...props} clientProfile={clientProfile} isEditing={false} />
    );
    const link = screen.getByRole("link", { name: /view text history/i });
    expect(link.textContent).toBe("");
    expect(screen.getByRole("img", { name: "Primary phone: Landline" }).textContent).toBe("L");
    expect(link.getAttribute("href")).toBe("https://voice.google.com/u/0/messages?itemId=t.%2B12025550101");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    rerender(
      <BasicInfoForm {...props} clientProfile={{ ...clientProfile, alternativePhone: "bad" }} isEditing={false} />
    );
    expect(screen.queryByRole("link", { name: /view text history/i })).toBeNull();
  });

  it("marks unclassified numbers with U and skips empty numbers", () => {
    render(<BasicInfoForm {...props} clientProfile={{ phone: "2025550100" } as ClientProfile} isEditing={false} />);
    expect(screen.getByRole("img", { name: "Primary phone: Unknown" }).textContent).toBe("U");
    expect(screen.queryByRole("img", { name: /alternative phone/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /view text history/i })).toBeNull();
  });

  it("defaults unclassified numbers to Unknown and disables the missing number selector", () => {
    render(<BasicInfoForm {...props} clientProfile={{ phone: "2025550100" } as ClientProfile} isEditing />);
    const primary = screen.getByRole("combobox", { name: "Primary phone type" });
    expect(primary).toHaveProperty("value", "Unknown");
    expect(screen.getByRole("combobox", { name: "Alternative phone type" })).toHaveProperty("disabled", true);
    fireEvent.change(primary, { target: { value: "Cell" } });
    expect(props.onPhoneTypeChange).toHaveBeenCalledTimes(1);
  });

  it("shows the address error while editing", () => {
    render(<BasicInfoForm {...props} isEditing />);

    expect(screen.getByRole("alert").textContent).toBe("This suggestion has no house number.");
  });

  it("hides the address error when not editing", () => {
    render(<BasicInfoForm {...props} isEditing={false} />);

    expect(screen.queryByRole("alert")).toBeNull();
  });
});
