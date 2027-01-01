import React from "react";
import {
  Box,
  Typography,
  Select,
  MenuItem,
  Tooltip,
  Autocomplete,
  TextField,
  FilterOptionsState,
} from "@mui/material";
import InfoIcon from "@mui/icons-material/Info";
import { PhoneBadge } from "../../../components/ClientPhone";
import { ClientProfile } from "../../../types";
import { ClientProfileKey, InputType } from "../types";
import { CaseWorker } from "../../../types";
import { formatPhoneNumber } from "../../../utils";
import { formatPhoneNumberForSave } from "../../../utils/format";
import { phoneTypeFor, phoneTypes } from "../../../utils/clientPhone";

export interface BasicInfoFormProps {
  onPhoneTypeChange: React.ChangeEventHandler<HTMLSelectElement>;
  clientProfile: ClientProfile;
  isEditing: boolean;
  errors: { [key: string]: string };
  renderField: (
    fieldPath: ClientProfileKey,
    type?: InputType,
    addressInputRef?: React.RefObject<HTMLInputElement | null>
  ) => React.ReactNode;
  fieldLabelStyles: any;
  selectedCaseWorker: CaseWorker | null;
  caseWorkers: CaseWorker[];
  setShowCaseWorkerModal: React.Dispatch<React.SetStateAction<boolean>>;
  handleCaseWorkerChange: (cw: CaseWorker | null) => void;
  addressError?: string;
  addressInputRef?: React.RefObject<HTMLInputElement | null>;
}

export const filterReferralEntityOptions = (
  options: CaseWorker[],
  { inputValue }: Pick<FilterOptionsState<CaseWorker>, "inputValue">
): CaseWorker[] => {
  const searchText = inputValue.trim().toLowerCase();
  if (!searchText) return options;

  return options.filter(
    (option) => option.id !== "edit_list" && option.name.toLowerCase().includes(searchText)
  );
};

const PhoneActions = ({
  field, clientProfile, isEditing, onPhoneTypeChange,
}: Pick<BasicInfoFormProps, "clientProfile" | "isEditing" | "onPhoneTypeChange"> & {
  field: "phone" | "alternativePhone";
}) => {
  const phone = String(clientProfile[field] ?? "");
  const typeField = field === "phone" ? "phoneType" : "alternativePhoneType";
  const label = field === "phone" ? "Primary" : "Alternative";
  const type = phoneTypeFor(phone, clientProfile[typeField]);
  if (isEditing) {
    return (
      <Box component="label" sx={{ display: "flex", alignItems: "center", gap: 1, mt: 1 }}>
        Phone type
        <Box
          component="select"
          name={typeField}
          aria-label={`${label} phone type`}
          value={type}
          disabled={!formatPhoneNumberForSave(phone)}
          onChange={onPhoneTypeChange}
          sx={{ font: "inherit", p: 0.75, border: 1, borderColor: "divider", borderRadius: 1 }}
        >
          {phoneTypes.map((option) => <option key={option}>{option}</option>)}
        </Box>
      </Box>
    );
  }
  if (!phone.trim()) return null;
  return (
    <Box
      component="span"
      sx={{
        display: "inline-flex",
        marginTop: "-12px",
        // The Info icon's circle fills 20 of its 24 viewBox units.
        "--phone-badge-size": "calc(20px * 20 / 24)",
      }}
    >
      <PhoneBadge phone={phone} phoneType={type} label={label} />
    </Box>
  );
};

const BasicInfoForm: React.FC<BasicInfoFormProps> = ({
  onPhoneTypeChange,
  clientProfile,
  isEditing,
  errors,
  renderField,
  fieldLabelStyles,
  selectedCaseWorker,
  caseWorkers,
  setShowCaseWorkerModal,
  handleCaseWorkerChange,
  addressError,
  addressInputRef,
}) => {
  return (
    <Box
      sx={{
        display: "grid",
        gap: isEditing ? 4 : 6,
        gridTemplateColumns: {
          xs: "1fr",
          sm: "repeat(2, 1fr)",
          md: "repeat(3, 1fr)",
        },
        alignItems: "flex-start",
      }}
      className="info-grid"
    >
      {/* First Name */}
      <Box>
        <Typography className="field-descriptor" sx={fieldLabelStyles}>
          FIRST NAME <span className="required-asterisk">*</span>
        </Typography>
        {renderField("firstName", "text")}{" "}
        {isEditing && <Box sx={{ minHeight: "24px" }} />}
      </Box>
      {/* Last Name */}
      <Box>
        <Typography className="field-descriptor" sx={fieldLabelStyles}>
          LAST NAME <span className="required-asterisk">*</span>
        </Typography>
        {renderField("lastName", "text")}
      </Box>{" "}
      {/* Date of Birth */}{" "}
      <Box sx={isEditing ? { minHeight: "130px" } : undefined}>
        <Typography className="field-descriptor" sx={fieldLabelStyles}>
          DATE OF BIRTH
        </Typography>
        {renderField("dob", "date")}
        {isEditing && <Box sx={{ minHeight: "24px" }} />}
      </Box>
      {/* Address 1 */}
      <Box>
        <Typography className="field-descriptor" sx={fieldLabelStyles}>
          ADDRESS <span className="required-asterisk">*</span>
        </Typography>
        {renderField("address", "text", addressInputRef)}{" "}
        {isEditing && addressError ? (
          <Typography
            role="alert"
            variant="body2"
            sx={{
              color: "var(--color-error-text)",
              fontSize: "0.875rem",
              marginTop: "4px",
            }}
          >
            {addressError}
          </Typography>
        ) : (
          isEditing && <Box sx={{ minHeight: "24px" }} />
        )}
      </Box>
      {/* Address 2 */}
      <Box>
        <Typography className="field-descriptor" sx={fieldLabelStyles}>
          ADDRESS 2
        </Typography>
        {renderField("address2", "textarea")}
      </Box>
      {/* City */}
      <Box>
        <Typography className="field-descriptor" sx={fieldLabelStyles}>
          CITY <span className="required-asterisk">*</span>
        </Typography>
        {renderField("city", "text")}
      </Box>
      {/* State */}
      <Box>
        <Typography className="field-descriptor" sx={fieldLabelStyles}>
          STATE <span className="required-asterisk">*</span>
        </Typography>
        {renderField("state", "text")}
        {/* Add state warning for non-DC states */}
        {clientProfile.state && clientProfile.state !== "DC" && !errors.state && (
          <Typography
            variant="body2"
            sx={{
              color: "var(--color-error-text)",
              fontSize: "0.875rem",
              marginTop: "4px",
            }}
          >
            Warning: State is outside DC ({clientProfile.state})
          </Typography>
        )}
      </Box>
      {/* ZIP CODE */}
      <Box>
        <Typography className="field-descriptor" sx={fieldLabelStyles}>
          ZIP CODE <span className="required-asterisk">*</span>
        </Typography>
        {renderField("zipCode", "text")}
      </Box>
      {/* Quadrant */}
      <Box>
        <Typography className="field-descriptor" sx={fieldLabelStyles}>
          QUADRANT
        </Typography>
        {renderField("quadrant", "text")}
      </Box>
      {/* Ward */}
      <Box>
        <Typography className="field-descriptor" sx={fieldLabelStyles}>
          WARD
        </Typography>
        {isEditing ? (
          <Tooltip
            title="Ward will be automatically updated based on address when saved."
            placement="top"
          >
            <span>{renderField("ward", "textarea")}</span>
          </Tooltip>
        ) : (
          renderField("ward", "textarea")
        )}
      </Box>
      {/* Email */}
      <Box>
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
          <Typography className="field-descriptor" sx={fieldLabelStyles}>
            EMAIL
          </Typography>
          <Tooltip
            title={
              <React.Fragment>
                <Typography variant="subtitle2">Allowed formats:</Typography>
                <Typography variant="body2">name@example.com</Typography>
                <Typography variant="body2">name@domain.com</Typography>
                <Typography variant="body2">name@company.org</Typography>
              </React.Fragment>
            }
            arrow
          >
            <InfoIcon
              sx={{
                color: "var(--color-primary)",
                fontSize: "20px",
                cursor: "help",
                verticalAlign: "middle",
                marginTop: "-12px",
              }}
            />
          </Tooltip>
        </Box>
        {renderField("email", "email")}
        {errors.email && (
          <Typography color="error" variant="body2">
            {errors.email}
          </Typography>
        )}
      </Box>
      {/* Phone */}
      <Box>
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
          <Typography className="field-descriptor" sx={fieldLabelStyles}>
            PHONE <span className="required-asterisk">*</span>
          </Typography>
          <Tooltip
            title={
              <React.Fragment>
                <Typography variant="subtitle2">Allowed formats:</Typography>
                <Typography variant="body2">(123) 456-7890</Typography>
                <Typography variant="body2">123-456-7890</Typography>
                <Typography variant="body2">123.456.7890</Typography>
                <Typography variant="body2">123 456 7890</Typography>
                <Typography variant="body2">1234567890</Typography>
                <Typography variant="body2">+1 123-456-7890</Typography>
              </React.Fragment>
            }
            arrow
          >
            <InfoIcon
              sx={{
                color: "var(--color-primary)",
                fontSize: "20px",
                cursor: "help",
                verticalAlign: "middle",
                marginTop: "-12px",
              }}
            />
          </Tooltip>
          {!isEditing && <PhoneActions field="phone" {...{ clientProfile, isEditing, onPhoneTypeChange }} />}
        </Box>
        {renderField("phone", "text")}
        {isEditing && <PhoneActions field="phone" {...{ clientProfile, isEditing, onPhoneTypeChange }} />}
        {errors.phone && (
          <Typography color="error" variant="body2" sx={{ fontSize: "0.75rem", mt: 0.5 }}>
            {errors.phone}
          </Typography>
        )}
      </Box>
      {/* Alternative Phone */}
      <Box>
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
          <Typography className="field-descriptor" sx={fieldLabelStyles}>
            ALTERNATIVE PHONE
          </Typography>
          <Tooltip
            title={
              <React.Fragment>
                <Typography variant="subtitle2">Allowed formats:</Typography>
                <Typography variant="body2">(123) 456-7890</Typography>
                <Typography variant="body2">123-456-7890</Typography>
                <Typography variant="body2">123.456.7890</Typography>
                <Typography variant="body2">123 456 7890</Typography>
                <Typography variant="body2">1234567890</Typography>
                <Typography variant="body2">+1 123-456-7890</Typography>
              </React.Fragment>
            }
            arrow
          >
            <InfoIcon
              sx={{
                color: "var(--color-primary)",
                fontSize: "20px",
                cursor: "help",
                verticalAlign: "middle",
                marginTop: "-12px",
              }}
            />
          </Tooltip>
          {!isEditing && <PhoneActions field="alternativePhone" {...{ clientProfile, isEditing, onPhoneTypeChange }} />}
        </Box>
        {renderField("alternativePhone", "text")}
        {isEditing && <PhoneActions field="alternativePhone" {...{ clientProfile, isEditing, onPhoneTypeChange }} />}
        {errors.alternativePhone && (
          <Typography color="error" variant="body2" sx={{ fontSize: "0.75rem", mt: 0.5 }}>
            {errors.alternativePhone}
          </Typography>
        )}
      </Box>
      {/* Gender */}
      <Box>
        <Typography className="field-descriptor" sx={fieldLabelStyles}>
          GENDER <span className="required-asterisk">*</span>
        </Typography>
        {isEditing ? (
          renderField("gender", "text")
        ) : (
          <Typography sx={{ fontWeight: 600, fontSize: "1.15rem" }}>
            {clientProfile.gender || "N/A"}
          </Typography>
        )}
        {errors.gender && (
          <Typography color="error" variant="body2">
            {errors.gender}
          </Typography>
        )}
      </Box>
      {/* Ethnicity */}
      <Box>
        <Typography className="field-descriptor" sx={fieldLabelStyles}>
          ETHNICITY <span className="required-asterisk">*</span>
        </Typography>
        {isEditing ? (
          renderField("ethnicity", "text")
        ) : (
          <Typography sx={{ fontWeight: 600, fontSize: "1.15rem" }}>
            {clientProfile.ethnicity || "N/A"}
          </Typography>
        )}
        {isEditing && <Box sx={{ minHeight: "24px" }} />}
      </Box>
      {/* Language */}
      <Box>
        <Typography className="field-descriptor" sx={fieldLabelStyles}>
          LANGUAGE <span className="required-asterisk">*</span>
        </Typography>
        {isEditing ? (
          renderField("language", "text")
        ) : (
          <Typography sx={{ fontWeight: 600, fontSize: "1.15rem" }}>
            {clientProfile.language || "N/A"}
          </Typography>
        )}
        {isEditing && <Box sx={{ minHeight: "24px" }} />}
      </Box>
      {/* Adults */}
      <Box>
        <Typography className="field-descriptor" sx={fieldLabelStyles}>
          ADULTS (18-59) <span className="required-asterisk">*</span>
        </Typography>
        {renderField("adults", "number")}
        {errors.adults && (
          <Typography color="error" variant="body2">
            {errors.adults}
          </Typography>
        )}
      </Box>
      {/* Children */}
      <Box>
        <Typography className="field-descriptor" sx={fieldLabelStyles}>
          CHILDREN (0-17) <span className="required-asterisk">*</span>
        </Typography>
        {renderField("children", "number")}
        {errors.children && (
          <Typography color="error" variant="body2">
            {errors.children}
          </Typography>
        )}
      </Box>
      {/* Seniors */}
      <Box>
        <Typography className="field-descriptor" sx={fieldLabelStyles}>
          SENIORS (60+)
        </Typography>
        {renderField("seniors", "number")}
      </Box>
      {/* Total */}
      <Box>
        <Typography className="field-descriptor" sx={fieldLabelStyles}>
          TOTAL
        </Typography>
        {renderField("total", "text")}
      </Box>
      {/* Head of Household */}
      <Box>
        <Typography className="field-descriptor" sx={fieldLabelStyles}>
          HEAD OF HOUSEHOLD
        </Typography>
        {isEditing ? (
          renderField("headOfHousehold", "select")
        ) : (
          <Typography sx={{ fontWeight: 600, fontSize: "1.15rem" }}>
            {clientProfile.headOfHousehold || "N/A"}
          </Typography>
        )}
      </Box>
      {/* Referral Entity */}
      <Box sx={{ gridColumn: { md: "span 2" } }}>
        <Typography className="field-descriptor" sx={fieldLabelStyles}>
          REFERRAL ENTITY <span className="required-asterisk">*</span>
        </Typography>
        {isEditing ? (
          <>
            <Autocomplete
              value={selectedCaseWorker}
              onChange={(_, newValue) => {
                if (newValue && newValue.id === "edit_list") {
                  setShowCaseWorkerModal(true);
                } else {
                  handleCaseWorkerChange(newValue);
                }
              }}
              // creating an object for the edit list option, rest of array is case workers
              options={[
                { id: "edit_list", name: "Edit Case Worker List", organization: "" } as CaseWorker,
                ...caseWorkers,
              ]}
              filterOptions={filterReferralEntityOptions}
              getOptionKey={(option) => option.id}
              getOptionLabel={(option) =>
                option.id === "edit_list"
                  ? "Edit Case Worker List"
                  : `${option.name}, ${option.organization}`
              }
              sx={{
                width: "100%",
                position: "relative",
                // Ensure proper container bounds
                "& .MuiAutocomplete-clearIndicator": {
                  display: "none",
                },
                // Position the dropdown arrow inside the field bounds
                "& .MuiAutocomplete-popupIndicator": {
                  position: "absolute !important",
                  right: "12px !important",
                  top: "50% !important",
                  transform: "translateY(-50%) !important",
                  color: "var(--color-text-medium-alt) !important",
                  fontSize: "1.2rem !important",
                  padding: "4px !important",
                  zIndex: 10,
                  width: "24px",
                  height: "24px",
                },
                // Ensure the input container has proper bounds and padding
                "& .MuiOutlinedInput-root": {
                  paddingRight: "48px !important", // Adequate space for the arrow
                  overflow: "hidden",
                },
                // Make sure input text doesn't overlap arrow
                "& .MuiAutocomplete-input": {
                  paddingRight: "8px !important",
                },
              }}
              renderInput={(params) => (
                <TextField
                  {...params}
                  variant="outlined"
                  sx={{
                    backgroundColor: "var(--color-white)",
                    "& .MuiOutlinedInput-root": {
                      height: "56px",
                      padding: "var(--spacing-0-1) 0.5rem",
                      "& fieldset": {
                        border: ".1rem solid black",
                        borderRadius: "5px",
                      },
                      "&.Mui-focused fieldset": {
                        border: "2px solid var(--color-primary)",
                        boxShadow:
                          "0 0 8px rgba(37, 126, 104, 0.4), 0 0 16px rgba(37, 126, 104, 0.2)",
                      },
                    },
                    "& .MuiAutocomplete-input": {
                      padding: "1 !important",
                      fontWeight: 500,
                    },
                  }}
                />
              )}
              // specifying the render option for the edit case worker option
              renderOption={({ key, ...props }, option) => (
                <li
                  key={key}
                  {...props}
                  style={{
                    color: option.id === "edit_list" ? "var(--color-primary)" : "inherit",
                    fontWeight: option.id === "edit_list" ? "bold" : "normal",
                  }}
                >
                  {option.id === "edit_list"
                    ? "Edit Case Worker List"
                    : `${option.name}, ${option.organization}`}
                </li>
              )}
              // Enable the dropdown arrow
              forcePopupIcon={true}
            />
          </>
        ) : (
          <Typography variant="body1" sx={{ fontWeight: 600, textAlign: "left" }}>
            {selectedCaseWorker
              ? [selectedCaseWorker.name, selectedCaseWorker.organization, selectedCaseWorker.phone && formatPhoneNumber(selectedCaseWorker.phone)].filter(Boolean).join(', ')
              : "None"}
          </Typography>
        )}
        {errors.referralEntity && (
          <Typography color="error" variant="body2" sx={{ fontSize: "0.75rem", mt: 0.5 }}>
            {errors.referralEntity}
          </Typography>
        )}
      </Box>
    </Box>
  );
};

export default BasicInfoForm;
