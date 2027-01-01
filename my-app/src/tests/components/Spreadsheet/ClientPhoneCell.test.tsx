import React from "react";
import { expect, it, jest } from "@jest/globals";
import { fireEvent, render, screen } from "@testing-library/react";
import { ClientPhoneCell } from "../../../components/ClientPhone";

it("opens Voice in a new tab without activating the spreadsheet row", () => {
  const selectRow = jest.fn();
  render(
    <div onClick={selectRow}>
      <ClientPhoneCell phone="(202) 555-0100" phoneType="Cell" />
    </div>
  );
  const link = screen.getByRole("link", { name: /\(202\) 555-0100 in google voice/i });
  expect(link.getAttribute("href")).toBe("https://voice.google.com/u/0/messages?itemId=t.%2B12025550100");
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  expect(fireEvent.click(link)).toBe(true);
  expect(selectRow).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("(202) 555-0100"));
  expect(selectRow).toHaveBeenCalledTimes(1);
});

it("keeps landline and unknown badges informational and omits badges for missing phones", () => {
  render(
    <>
      <ClientPhoneCell phone="202-555-0101" phoneType="Landline" />
      <ClientPhoneCell phone="202-555-0102" />
      <ClientPhoneCell phone="" phoneType="Cell" />
    </>
  );
  expect(screen.getByText("L")).toBeTruthy();
  expect(screen.getByText("U")).toBeTruthy();
  expect(screen.getByText("N/A")).toBeTruthy();
  expect(screen.queryByRole("link")).toBeNull();
});
