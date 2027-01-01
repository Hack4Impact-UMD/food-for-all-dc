import React from "react";
import { Box, IconButton, Tooltip } from "@mui/material";
import PhoneIcon from "@mui/icons-material/Phone";
import type { PhoneType } from "../types/client-types";
import { googleVoiceUrl, phoneTypeFor } from "../utils/clientPhone";

interface PhoneProps {
  phone?: string;
  phoneType?: PhoneType;
}

const badgeStyles = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: "var(--phone-badge-size, 20px)",
  height: "var(--phone-badge-size, 20px)",
  flexShrink: 0,
  borderRadius: "50%",
  bgcolor: "var(--color-primary)",
  color: "white",
  fontSize: "calc(var(--phone-badge-size, 20px) * 0.6)",
  lineHeight: 1,
  fontWeight: 700,
};

export function PhoneBadge({ phone, phoneType, label = "Primary" }: PhoneProps & { label?: string }) {
  const number = String(phone ?? "").trim();
  if (!number) return null;
  const type = phoneTypeFor(number, phoneType);
  const url = googleVoiceUrl(number, type);
  if (!url) {
    const description = type === "Cell" ? "Cell: invalid number" : type;
    return (
      <Tooltip title={description} arrow>
        <Box component="span" role="img" aria-label={`${label} phone: ${description}`} sx={badgeStyles}>
          {type[0]}
        </Box>
      </Tooltip>
    );
  }
  return (
    <Tooltip title="Cell: view text history in Google Voice (new tab). Check that you're in the FFA account." arrow>
      <IconButton
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(event) => event.stopPropagation()}
        aria-label={`View text history for ${label.toLowerCase()} phone ${number} in Google Voice (new tab)`}
        sx={{
          ...badgeStyles,
          p: 0,
          "&::after": {
            content: '""',
            position: "absolute",
            width: 24,
            height: 24,
          },
          bgcolor: "#137333",
          "&:hover": { bgcolor: "#0d5626" },
          "&.Mui-focusVisible": { outline: "2px solid var(--color-primary)", outlineOffset: 2 },
        }}
      >
        <PhoneIcon sx={{ fontSize: "calc(var(--phone-badge-size, 20px) * 0.7)" }} />
      </IconButton>
    </Tooltip>
  );
}

export function ClientPhoneCell({ phone, phoneType }: PhoneProps) {
  const number = String(phone ?? "").trim();
  if (!number) return <>N/A</>;
  return (
    <Box
      component="span"
      sx={{
        // The status icon's visible circle spans 20 of its 24 viewBox units.
        "--phone-badge-size": "calc(1.1rem * 20 / 24)",
        '& [role="img"]': { cursor: "default" },
        display: "inline-flex",
        alignItems: "center",
        gap: 0.5,
        maxWidth: "100%",
        whiteSpace: "normal",
      }}
    >
      <Box component="span" sx={{ minWidth: 0, overflowWrap: "anywhere" }}>{number}</Box>
      <PhoneBadge phone={number} phoneType={phoneType} />
    </Box>
  );
}
