import React from "react";
import { FormControlLabel, Checkbox, TextField, Box } from "@mui/material";

interface HealthCheckboxProps {
  checked: boolean;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  name: string;
  label: string;
  showOtherText?: boolean;
  otherTextValue?: string;
  placeholder?: string;
  isEditing?: boolean;
}

const checkboxStyles = {
  "&:focus": { outline: "none" },
  "&.Mui-focusVisible": {
    outline: "none",
    "& .MuiSvgIcon-root": {
      color: "var(--color-primary)",
      filter:
        "drop-shadow(0 0 8px rgba(37, 126, 104, 0.4)) drop-shadow(0 0 16px rgba(37, 126, 104, 0.2))",
    },
  },
  "& input:focus + .MuiSvgIcon-root": {
    color: "var(--color-primary)",
    filter:
      "drop-shadow(0 0 8px rgba(37, 126, 104, 0.4)) drop-shadow(0 0 16px rgba(37, 126, 104, 0.2))",
  },
};

const textFieldStyles = {
  width: "100%",
  "& .MuiOutlinedInput-root": {
    padding: 0,
    "&.Mui-focused fieldset": {
      borderColor: "var(--color-primary)",
      border: "2px solid var(--color-primary)",
      boxShadow: "0 0 8px rgba(37, 126, 104, 0.4), 0 0 16px rgba(37, 126, 104, 0.2)",
    },
  },
  // Match the box of the single-line inputs, whose global styles exclude multiline ones. The global
  // 56px min-height must go: MUI's hidden measuring copy inherits it, padding out short values.
  "& .MuiInputBase-inputMultiline": {
    minHeight: "0 !important",
    padding: "16px 14px 16px 12px",
    border: "1px solid var(--color-border-light)",
  },
};

const HealthCheckbox: React.FC<HealthCheckboxProps> = ({
  checked,
  onChange,
  name,
  label,
  showOtherText = false,
  otherTextValue = "",
  placeholder = "Please specify",
  isEditing = true,
}) => {
  // Only change color in read-only mode, keep default style
  const checkboxProps = !isEditing
    ? {
        disabled: true,
      }
    : {
        sx: checkboxStyles,
        disabled: false,
      };
  if (name === "other" && showOtherText) {
    return (
      <Box
        sx={{
          display: "flex",
          flexDirection: "column",
          alignItems: "flex-start",
          gap: 1,
          width: "100%",
        }}
      >
        <FormControlLabel
          control={
            <Checkbox checked={checked} onChange={onChange} name={name} {...checkboxProps} />
          }
          label={<span style={{ color: "var(--color-black)" }}>{label}</span>}
        />
        {checked && (
          isEditing ? (
            <TextField
              name="otherText"
              value={otherTextValue}
              onChange={onChange}
              placeholder={placeholder}
              variant="outlined"
              size="small"
              multiline
              sx={textFieldStyles}
            />
          ) : (
            <Box
              sx={{
                color: "var(--color-black)",
                fontWeight: 600,
                textAlign: "left",
                width: "100%",
                whiteSpace: "pre-wrap",
                overflowWrap: "anywhere",
              }}
            >
              {otherTextValue || "(No value provided)"}
            </Box>
          )
        )}
      </Box>
    );
  }

  return (
    <FormControlLabel
      control={<Checkbox checked={checked} onChange={onChange} name={name} {...checkboxProps} />}
      label={<span style={{ color: "var(--color-black)" }}>{label}</span>}
    />
  );
};

export default HealthCheckbox;
