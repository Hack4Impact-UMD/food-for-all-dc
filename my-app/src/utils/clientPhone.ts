import type { PhoneType } from "../types/client-types";
import { formatPhoneNumberForSave, normalizePhoneInput } from "./format";

export const phoneTypes: PhoneType[] = ["Unknown", "Cell", "Landline"];

export const phoneTypeFor = (phone: string | undefined, type: unknown): PhoneType =>
  String(phone ?? "").trim() && (type === "Cell" || type === "Landline") ? type : "Unknown";

export const phoneTypeLabel = (phone: string | undefined, type: unknown) =>
  String(phone ?? "").trim() ? phoneTypeFor(phone, type) : "";

export const displayClientPhone = (phone: string | undefined, type: unknown) => {
  const number = String(phone ?? "").trim();
  if (!number) return "N/A";
  const classification = phoneTypeFor(number, type);
  return classification === "Unknown" ? number : `${number} (${classification})`;
};

export const googleVoiceUrl = (phone: string, type: unknown): string | null => {
  if (type !== "Cell") return null;
  const formatted = formatPhoneNumberForSave(normalizePhoneInput(phone));
  if (!formatted) return null;
  return `https://voice.google.com/u/0/messages?itemId=t.%2B1${formatted.replace(/\D/g, "")}`;
};
