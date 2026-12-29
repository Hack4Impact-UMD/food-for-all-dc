from unittest import TestCase
from unittest.mock import MagicMock, patch
import traceback
import os
import runpy
from io import StringIO
from dotenv import load_dotenv
import etl_config
import prune_temp_referrals_no_contact as referral_contacts
import cleanup_temp_referrals_name_from_org as cleanup
import requests

import pandas as pd
from datetime import datetime

from add_client_rows import (
    main as add_rows,
    find_existing_client_ids,
    get_row_numbers,
    parse_row_numbers,
    select_rows,
)
from firebase_migration_v2 import (
    FirestoreMigration,
    GeocodingQuotaError,
    GeocodingServiceError,
    MigrationStats,
    _make_json_safe,
    _geocoding_source_from_row,
    _valid_coordinates,
    client_record_will_import,
    default_end_date_for_workbook,
    delete_temp_collections,
    duplicate_client_ids,
    geocode_address_google,
    is_saturday_delivery_row,
    normalize_client_database_dataframe,
    normalize_tefap_cert_date,
)
from etl_config import PROJECT_ID


class WorkbookSectionTests(TestCase):
    def test_staging_cleanup_failure_stops_the_import(self):
        with patch("firebase_migration_v2.firestore.client") as client:
            client.return_value.collection.return_value.stream.side_effect = [[], RuntimeError("clear failed")]
            with self.assertRaisesRegex(RuntimeError, "clear failed"):
                delete_temp_collections()

    def test_default_etl_target_matches_deployed_project(self) -> None:
        with patch.dict(os.environ), patch("dotenv.load_dotenv"):
            os.environ.pop("ETL_FIREBASE_PROJECT_ID", None)
            self.assertEqual(runpy.run_path(etl_config.__file__)["PROJECT_ID"], "food-for-all-dc-ffa")

    def test_env_file_loaded_before_target_selection_and_shell_wins(self) -> None:
        def load_test_env(path):
            self.assertTrue(os.path.normpath(path).endswith(os.path.join("my-app", ".env")))
            return load_dotenv(stream=StringIO(
                "ETL_FIREBASE_PROJECT_ID=file-test\nETL_FIREBASE_SERVICE_ACCOUNT_PATH=test.json"
            ))

        with patch.dict(os.environ), patch("dotenv.load_dotenv", side_effect=load_test_env):
            os.environ.pop("ETL_FIREBASE_PROJECT_ID", None)
            os.environ.pop("ETL_FIREBASE_SERVICE_ACCOUNT_PATH", None)
            config = runpy.run_path(etl_config.__file__)
            self.assertEqual(config["PROJECT_ID"], "file-test")
            self.assertEqual(config["SERVICE_ACCOUNT_PATH"], "test.json")
            os.environ["ETL_FIREBASE_PROJECT_ID"] = "shell-test"
            self.assertEqual(runpy.run_path(etl_config.__file__)["PROJECT_ID"], "shell-test")

    def test_normalizes_december_tefap_header(self) -> None:
        dataframe = pd.DataFrame(
            [
                {"ID": "ID-1", "FIRST": "Client", "TEFAP FY27": True},
                {"ID": "SATURDAY CLIENTS BELOW HERE"},
                {},
                {"ID": "client_id", "FIRST": "firstname"},
                {"ID": "ID-2", "FIRST": "Saturday"},
            ],
            index=range(3340, 3345),
        )

        normalized = normalize_client_database_dataframe(
            dataframe,
            require_tefap_fy27=False,
        )

        self.assertTrue(normalized.iloc[0]["TEFAP_FY27"])
        self.assertIsNone(normalize_tefap_cert_date(float("nan")))
        self.assertIsNone(normalize_tefap_cert_date(0))
        self.assertEqual(str(normalize_tefap_cert_date(True)), "2027-09-30")

    def test_normalizes_spaced_tefap_fy27_header(self) -> None:
        dataframe = pd.DataFrame(
            [
                {"ID": "ID-1", "FIRST": "Client", "TEFAP FY 27": True},
                {"ID": "SATURDAY CLIENTS BELOW HERE"},
                {},
                {"ID": "client_id", "FIRST": "firstname"},
                {"ID": "ID-2", "FIRST": "Saturday"},
            ],
            index=range(3340, 3345),
        )

        normalized = normalize_client_database_dataframe(dataframe)

        self.assertIn("TEFAP_FY27", normalized.columns)

    def test_removes_spacer_and_embedded_header_rows(self) -> None:
        dataframe = pd.DataFrame(
            [
                {"ID": "ID-3391", "FIRST": "Weekday", "ADDRESS": "1 A St NE"},
                {"ID": "ID-3392", "FIRST": ""},
                {"ID": "ID-3393", "FIRST": ""},
                {"ID": None, "FIRST": ""},
                {"ID": None, "FIRST": ""},
                {"ID": None, "FIRST": ""},
                {"ID": "SATURDAY CLIENTS BELOW HERE", "FIRST": ""},
                {"ID": None, "FIRST": ""},
                {"ID": "client_id", "FIRST": "firstname"},
                {"ID": "ID-4000", "FIRST": "Toye", "ADDRESS": "2 B St NE"},
            ],
            index=range(3340, 3350),
        )

        normalized = normalize_client_database_dataframe(
            dataframe,
            require_tefap_fy27=False,
        )

        self.assertEqual(normalized["ID"].tolist(), ["ID-3391", "ID-4000"])
        self.assertEqual(
            normalized["_is_saturday_delivery"].tolist(),
            [False, True],
        )

    def test_saturday_section_starts_after_embedded_header(self) -> None:
        self.assertFalse(is_saturday_delivery_row(3350))
        self.assertTrue(is_saturday_delivery_row(3351))
        self.assertTrue(is_saturday_delivery_row(3565))
        self.assertFalse(is_saturday_delivery_row(None))

    def test_missing_saturday_marker_fails_loudly(self) -> None:
        dataframe = pd.DataFrame([{"ID": "ID-1", "FIRST": "Client"}])

        with self.assertRaisesRegex(ValueError, "SATURDAY CLIENTS BELOW HERE"):
            normalize_client_database_dataframe(
                dataframe,
                require_tefap_fy27=False,
            )

    def test_older_tefap_columns_are_not_mapped_to_fy27(self) -> None:
        dataframe = pd.DataFrame(
            [
                {"ID": "ID-1", "FIRST": "Client", "TEFAP FY26": True},
                {"ID": "SATURDAY CLIENTS BELOW HERE"},
                {},
                {"ID": "client_id", "FIRST": "firstname"},
                {"ID": "ID-2", "FIRST": "Saturday"},
            ],
            index=range(3340, 3345),
        )

        normalized = normalize_client_database_dataframe(
            dataframe,
            require_tefap_fy27=False,
        )

        self.assertNotIn("TEFAP_FY27", normalized.columns)

    def test_full_etl_requires_fy27_tefap_column(self) -> None:
        dataframe = pd.DataFrame(
            [
                {"ID": "ID-1", "FIRST": "Client", "TEFAP FY26": True},
                {"ID": "SATURDAY CLIENTS BELOW HERE"},
                {},
                {"ID": "client_id", "FIRST": "firstname"},
                {"ID": "ID-2", "FIRST": "Saturday"},
            ],
            index=range(3340, 3345),
        )

        with self.assertRaisesRegex(ValueError, "TEFAP FY27"):
            normalize_client_database_dataframe(dataframe)

    def test_add_only_workbook_does_not_require_saturday_marker(self) -> None:
        dataframe = pd.DataFrame(
            [{"ID": "ID-1", "FIRST": "Client", "ADDRESS": "1 A St NE"}],
            index=[10],
        )

        normalized = normalize_client_database_dataframe(
            dataframe,
            require_saturday_marker=False,
            require_tefap_fy27=False,
        )

        self.assertEqual(normalized["ID"].tolist(), ["ID-1"])
        self.assertFalse(normalized.iloc[0]["_is_saturday_delivery"])

    def test_default_end_date_accepts_any_month_and_rejects_unknown_year(self) -> None:
        self.assertEqual(str(default_end_date_for_workbook("CLIENTS_DEC152026.xlsx")), "2027-06-30")
        self.assertEqual(
            str(default_end_date_for_workbook("FFA_CLIENT_DATABASE_JAN2027.xlsx")),
            "2028-06-30",
        )
        with self.assertRaisesRegex(ValueError, "workbook year"):
            default_end_date_for_workbook("client-export.xlsx")

    def test_add_only_needs_dated_filename_only_for_missing_end_dates(self) -> None:
        frame = pd.DataFrame([{"ID": "A", "End Date": "12/31/2027"}, {"ID": "B"}])
        with (
            patch("add_client_rows.Path.exists", return_value=True),
            patch("add_client_rows.pd.read_excel", return_value=frame),
            patch("add_client_rows.initialize_firebase"),
            patch("add_client_rows.find_existing_client_ids", return_value=[]),
            patch.dict("os.environ", {"REACT_APP_GOOGLE_MAPS_API_KEY": "test-key"}),
            patch("builtins.input", return_value="ADD ONLY"),
            patch("firebase_migration_v2.FirestoreMigration") as migration,
        ):
            migration.return_value.migrate_data.return_value = MigrationStats(successful_imports=1)
            args = ["--workbook", "new_clients.xlsx", "--rows"]
            self.assertEqual(add_rows(args + ["2"]), 0)
            self.assertEqual(add_rows(args + ["2-3"]), 2)
            migration.return_value.migrate_data.assert_called_once()

    def test_reports_duplicate_client_ids_and_excel_rows(self) -> None:
        duplicates = duplicate_client_ids(
            [
                {"ID": "ID-1", "_excel_row_num": 2},
                {"ID": "ID-2", "_excel_row_num": 3},
                {"ID": "ID-1", "_excel_row_num": 9},
            ]
        )

        self.assertEqual(duplicates, {"ID-1": [2, 9]})

    def test_duplicate_precheck_only_considers_rows_that_import(self) -> None:
        migration = MagicMock()
        migration.check_recent_deliveries.side_effect = lambda row: row.get("recent", False)
        records = [
            {"ID": "ID-1", "Active": "No"},
            {"ID": "ID-1", "Active": "Yes"},
            {"ID": "ID-2", "Active": "No", "recent": True},
        ]

        intended = [
            record
            for record in records
            if client_record_will_import(record, migration)
        ]

        self.assertEqual([record["ID"] for record in intended], ["ID-1", "ID-2"])


class ClientDetailsTests(TestCase):
    def setUp(self):
        with (
            patch("firebase_migration_v2.initialize_firebase"),
            patch.object(FirestoreMigration, "_load_existing_coordinates"),
        ):
            self.migration = FirestoreMigration(None, PROJECT_ID)

    def test_senior_classification_reassigns_one_adult_without_changing_household_size(self):
        for adults, notes, expected_seniors in [(3, "", 1), (1, "Senior", 1), (0, "", 0)]:
            with self.subTest(adults=adults):
                row = {
                    "Client's Main Vulnerability\n(Classification)": "Senior",
                    "# Adults": adults,
                    "# kids": 2,
                    "Notes": notes,
                }
                profile = self.migration.transform_record(row, [])
                self.assertEqual(profile["adults"], adults - expected_seniors)
                self.assertEqual(profile["seniors"], expected_seniors)
                self.assertEqual(profile["total"], adults + 2)

    def test_senior_labels_and_notes_with_decimal_adult_counts(self):
        for label, notes, expected in [
            ("Elderly", "", 1),
            ("", "Lives with an elderly parent", 1),
            ("Senior", "Elderly client", 1),
            ("Not a senior", "Not elderly", 0),
            ("", "Not a senior", 0),
            ("", "Seniority", 0),
        ]:
            with self.subTest(label=label, notes=notes):
                frame = pd.DataFrame([{
                    "Client's Main Vulnerability (Classification) ": label,
                    "# Adults": "2.0",
                    "Notes": notes,
                }])
                row = normalize_client_database_dataframe(
                    frame, require_saturday_marker=False, require_tefap_fy27=False
                ).iloc[0].to_dict()
                profile = self.migration.transform_record(row, [])
                self.assertEqual(profile["seniors"], expected)
                self.assertEqual(profile["adults"], 2 - expected)
                self.assertEqual(profile["total"], 2)

    def test_missing_end_date_uses_june_30_at_eastern_noon(self):
        from client_dates import normalize_client_dates, to_eastern_noon
        from datetime import date

        profile = self.migration.transform_record({}, [])
        self.assertEqual(normalize_client_dates(profile)["endDate"], to_eastern_noon(date(2027, 6, 30)))

    def test_restriction_context_and_instructions_survive_transformation(self):
        text = "Low sodium,  avoid X (except Y).\n" + "Keep this qualifier. " * 20 + "End."
        row = {
            "DietaryRestrictions": float("nan"),
            "Dietary Restrictions": text,
            "Dietary Preferences": "Pears",
            "Delivery Instructions": "Use side entrance.",
        }
        details = self.migration.transform_record(row, [])["deliveryDetails"]
        diet = details["dietaryRestrictions"]
        self.assertTrue(diet["lowSodium"])
        self.assertTrue(diet["other"])
        self.assertEqual(diet["otherText"], text)
        self.assertEqual(diet["foodAllergens"], [])
        self.assertEqual(diet["dietaryPreferences"], "Pears")
        self.assertEqual(details["deliveryInstructions"], row["Delivery Instructions"])

    def test_unrecognized_and_blank_restrictions(self):
        for value, expected in (("Avoid X", "Avoid X"), (float("nan"), ""), (pd.NA, ""), (None, "")):
            with self.subTest(value=value):
                diet = self.migration.parse_dietary_restrictions("Other", value)
                self.assertEqual(diet["otherText"], expected)
                self.assertEqual(diet["other"], bool(expected))

    def test_diet_placeholders_and_unmatched_diet_types(self):
        for value in (" No ", "none", "NO RESTRICTIONS", "nka", "-", "N/A", "NA"):
            row = {"Dietary Restrictions": value, "Dietary Preferences": value, "Diet type": "Other"}
            diet = self.migration.transform_record(row, [])["deliveryDetails"]["dietaryRestrictions"]
            self.assertFalse(diet["other"])
            self.assertNotIn("dietaryPreferences", diet)
        diet = self.migration.parse_dietary_restrictions("Vegan, Peanut allergy, Other, None", "No shellfish")
        self.assertTrue(diet["vegan"])
        self.assertEqual(diet["otherText"], "No shellfish, Peanut allergy")
        self.assertTrue(self.migration.parse_dietary_restrictions("Peanut allergy", "")["other"])

    def test_diet_type_qualifiers_are_preserved_but_standard_diets_are_not_other(self):
        phrase = "Low sodium and peanut allergy"
        diet = self.migration.parse_dietary_restrictions(phrase, "")
        self.assertTrue(diet["lowSodium"])
        self.assertEqual(diet["otherText"], phrase)
        for value in ("Regular", "No special diet", "Low sodium", "Heart healthy"):
            self.assertFalse(self.migration.parse_dietary_restrictions(value, "")["other"])

    def test_plain_diet_variants_set_only_their_named_flag(self):
        for value, flag in (("Kidney disease friendly", "kidneyFriendly"), ("Low-sodium", "lowSodium"),
                            ("Sugar free", "lowSugar"), ("Vegan diet", "vegan")):
            with self.subTest(value=value):
                diet = self.migration.parse_dietary_restrictions(value, "")
                self.assertTrue(diet[flag])
                self.assertFalse(diet["other"])
                self.assertEqual(diet["otherText"], "")

    def test_internet_keywords_are_whole_words(self):
        for value in ("Googled it", "Found on websites"):
            row = {"REFERRAL ENTITY": value}
            self.assertEqual(self.migration.parse_referral_entity(row)["organization"], "Internet Search")
        row = {"Name_case_manager": "Maria Webb", "Agency_name": "Research Institute", "EmailAddress": "worker@example.org"}
        self.assertEqual(self.migration.parse_referral_entity(row)["email"], row["EmailAddress"])
        source = self.migration.parse_referral_entity({"REFERRAL ENTITY": "Research Institute"})
        self.assertEqual(source["organization"], "Research Institute")

    def test_cleanup_preserves_agency_and_syncs_linked_clients_on_rename(self):
        db, agency, person, client = MagicMock(), MagicMock(), MagicMock(), MagicMock()
        agency.to_dict.return_value = {"organization": "Martha's Table"}
        person.to_dict.return_value = {"organization": "Miss Tyler"}
        db.collection.return_value.stream.return_value = [agency, person]
        db.collection.return_value.where.return_value.stream.return_value = [client]
        with patch.object(cleanup, "_init_firestore", return_value=db):
            cleanup._run()
        agency.reference.update.assert_not_called()
        person.reference.update.assert_called_once_with({"name": "Miss Tyler", "organization": ""})
        client.reference.update.assert_called_once_with({"referralEntity.name": "Miss Tyler", "referralEntity.organization": ""})

    def test_online_source_survives_empty_form_and_replaces_test_fields(self):
        row = {
            "FIRST": "Example", "LAST": "Client", "REFERRAL ENTITY": "Found Online Originally",
            "Dietary Restrictions": "Special occasion 1/15", "Eligibility": "Source detail",
        }
        form = [{"First Name": "Example", "Last Name": "Client", "Agency name": float("nan")}]
        profile = self.migration.transform_record(row, form)
        self.assertEqual(profile["referralEntity"]["organization"], "Internet Search")
        self.assertEqual(profile["deliveryDetails"]["dietaryRestrictions"]["otherText"], row["Dietary Restrictions"])
        self.assertEqual(profile["notes"], "")
        self.assertEqual(profile["lifestyleGoals"], "")
        self.assertEqual(profile["lifeChallenges"], "Source detail")

    def test_active_expired_date_is_flagged_not_extended(self):
        row = {"ID": "A", "Active": True, "End Date": "2001-01-01"}
        with self.assertLogs("firebase_migration_v2", level="WARNING") as logs:
            profile = self.migration.transform_record(row, [])
        self.assertIn("Review client A", " ".join(logs.output))
        self.assertEqual(profile["endDate"].isoformat(), "2001-01-01")
        self.assertFalse(profile["activeStatus"])


class CoordinateReuseTests(TestCase):
    def _build_migration(self) -> FirestoreMigration:
        migration = FirestoreMigration.__new__(FirestoreMigration)
        migration._coordinates_by_id = {}
        migration._geocode_cache = {}
        return migration

    def test_rejects_wrong_target_project(self) -> None:
        with self.assertRaisesRegex(ValueError, "configured target"):
            FirestoreMigration(
                service_account_path=None,
                project_id=f"{PROJECT_ID}-wrong",
                collection_name="temp-profile2",
            )

    def test_reuses_coordinate_for_unchanged_client_address(self) -> None:
        migration = self._build_migration()
        migration._coordinates_by_id["ID-1"] = {
            "address_key": "120 1st st ne washington dc 20002",
            "latitude": 38.9,
            "longitude": -77.0,
            "zip_code": "20002",
        }

        with patch(
            "firebase_migration_v2.geocode_address_google"
        ) as geocode_address:
            result = migration._resolve_geocode(
                "120 1st St NE",
                "Washington",
                "DC",
                "ID-1",
                "20002",
            )

        self.assertEqual(result["latitude"], 38.9)
        geocode_address.assert_not_called()

    def test_regeocodes_when_client_address_changed(self) -> None:
        migration = self._build_migration()
        migration._coordinates_by_id["ID-1"] = {
            "address_key": "120 1st st ne washington dc 20002",
            "latitude": 38.9,
            "longitude": -77.0,
        }

        with patch(
            "firebase_migration_v2.geocode_address_google",
            return_value={"latitude": 38.8, "longitude": -76.9},
        ) as geocode_address:
            result = migration._resolve_geocode(
                "500 G St SE",
                "Washington",
                "DC",
                "ID-1",
                "20003",
            )

        self.assertEqual(result["latitude"], 38.8)
        geocode_address.assert_called_once()

    def test_regeocodes_cached_coordinates_outside_dc(self) -> None:
        migration = self._build_migration()
        migration._coordinates_by_id["ID-1"] = {
            "address_key": "120 1st st ne washington dc 20002",
            "latitude": 51.5074,
            "longitude": -0.1278,
        }

        with patch(
            "firebase_migration_v2.geocode_address_google",
            return_value={"latitude": 38.9, "longitude": -77.0},
        ) as geocode_address:
            result = migration._resolve_geocode(
                "120 1st St NE",
                "Washington",
                "DC",
                "ID-1",
                "20002",
            )

        self.assertEqual(result["latitude"], 38.9)
        geocode_address.assert_called_once()

    def test_force_refresh_rechecks_valid_cached_coordinates(self) -> None:
        with (
            patch.dict("os.environ", {"GEOCODING_FORCE_REFRESH": "1"}),
            patch("firebase_migration_v2.initialize_firebase"),
            patch.object(FirestoreMigration, "_load_existing_coordinates") as preload,
            patch(
                "firebase_migration_v2.geocode_address_google",
                return_value={"latitude": 38.91, "longitude": -77.01},
            ) as geocode_address,
        ):
            migration = FirestoreMigration(None, PROJECT_ID)
            preload.assert_not_called()
            migration.preflight_geocoding([{"ID": "NEW-1", "ADDRESS": "120 1st St NE", "ZIP": "20002"}])
            result = migration._resolve_geocode(
                "120 1st St NE",
                "Washington",
                "DC",
                "NEW-1",
                "20002",
            )

        self.assertEqual(result["latitude"], 38.91)
        geocode_address.assert_called_once()

    def test_preflight_misses_are_reported_without_another_lookup_and_units_are_separate(self) -> None:
        for unit, result in (("#5", None), ("Apt 5", {"latitude": 39.08, "longitude": -77.15})):
            row = {"ID": "A", "ADDRESS": f"Fort Lincoln, 3400 Banneker Dr, {unit}", "Quadrant": "NE"}
            with (
                self.subTest(unit=unit),
                patch("firebase_migration_v2.initialize_firebase"),
                patch.dict("os.environ", {"GEOCODING_FORCE_REFRESH": "1"}),
                patch("firebase_migration_v2.geocode_address_google", return_value=result) as lookup,
            ):
                migration = FirestoreMigration(None, PROJECT_ID)
                migration.preflight_geocoding([row])
                profile = migration.transform_record(row, referral_form_records=[])
                self.assertIsNone(profile["coordinates"])
                self.assertEqual(profile["address"], "Fort Lincoln, 3400 Banneker Dr NE")
                self.assertEqual(profile["address2"], unit)
                self.assertEqual(migration.stats.failed_geocoding_records[0]["ID"], "A")
                lookup.assert_called_once()

    def test_request_urls_are_absent_from_logs_and_tracebacks(self) -> None:
        with (
            patch.dict("os.environ", {"GEOCODING_MAX_RETRIES": "1", "REACT_APP_GOOGLE_MAPS_API_KEY": "test-key"}),
            patch("firebase_migration_v2.time.sleep"),
            patch("firebase_migration_v2._paced_geocode_get", side_effect=requests.Timeout("url?key=test-key")),
            self.assertLogs("firebase_migration_v2", level="INFO") as logs,
        ):
            try:
                geocode_address_google("123 Main St")
            except GeocodingServiceError:
                trace = traceback.format_exc()
            else:
                self.fail("Timeout should stop geocoding")
        self.assertIn("Timeout", trace)
        self.assertNotIn("test-key", trace + "".join(logs.output))

    def test_reuses_cached_coordinate_for_new_client_at_known_address(self) -> None:
        migration = self._build_migration()
        migration._geocode_cache["120 1st st ne washington dc 20002"] = {
            "latitude": 38.9,
            "longitude": -77.0,
            "zip_code": "20002",
        }

        with patch(
            "firebase_migration_v2.geocode_address_google"
        ) as geocode_address:
            result = migration._resolve_geocode(
                " 120  1st St NE ",
                " Washington ",
                "DC",
                "NEW-1",
                "20002",
            )

        self.assertEqual(result["longitude"], -77.0)
        geocode_address.assert_not_called()

    def test_cache_key_includes_zip_code(self) -> None:
        migration = self._build_migration()
        migration._geocode_cache["120 1st st ne washington dc 20001"] = {
            "latitude": 38.9,
            "longitude": -77.0,
        }

        with patch(
            "firebase_migration_v2.geocode_address_google",
            return_value={"latitude": 38.8, "longitude": -77.1},
        ) as geocode_address:
            migration._resolve_geocode(
                "120 1st St NE",
                "Washington",
                "DC",
                "NEW-1",
                "20002",
            )

        geocode_address.assert_called_once()

    def test_rejects_zero_and_nonfinite_coordinates(self) -> None:
        self.assertFalse(_valid_coordinates([0, 0]))
        self.assertFalse(_valid_coordinates([float("nan"), -77.0]))
        self.assertFalse(_valid_coordinates([51.5074, -0.1278]))

    def test_named_building_address_remains_geocodable(self) -> None:
        address, city, state, zip_code, _, _ = _geocoding_source_from_row(
            {
                "ADDRESS": "Fort Lincoln, 3400 Banneker Dr",
                "Quadrant": "NE",
                "ZIPcode": "20019",
            }
        )

        self.assertEqual(address, "Fort Lincoln, 3400 Banneker Dr NE")
        self.assertEqual((city, state, zip_code), ("Washington", "DC", "20019"))

    def test_definite_geocode_miss_does_not_block_import(self) -> None:
        migration = self._build_migration()

        with patch(
            "firebase_migration_v2.geocode_address_google",
            return_value=None,
        ):
            result = migration._resolve_geocode(
                "500 G St SE",
                "Washington",
                "DC",
                "NEW-1",
                "20003",
            )

        self.assertIsNone(result)

    def test_non_address_status_does_not_call_geocoder(self) -> None:
        migration = self._build_migration()

        with patch(
            "firebase_migration_v2.geocode_address_google"
        ) as geocode_address:
            result = migration._resolve_geocode(
                "Moved out of the District",
                "",
                "",
                "ID-1",
                "",
            )

        self.assertIsNone(result)
        geocode_address.assert_not_called()

    def test_over_query_limit_raises_quota_error_after_cooldown_retries(self) -> None:
        response = MagicMock(status_code=200)
        response.json.return_value = {"status": "OVER_QUERY_LIMIT", "results": []}

        with (
            patch.dict(
                "os.environ",
                {
                    "GEOCODING_QUOTA_RETRIES": "0",
                    "GEOCODING_MAX_RETRIES": "0",
                    "REACT_APP_GOOGLE_MAPS_API_KEY": "test-key",
                },
            ),
            patch(
                "firebase_migration_v2._paced_geocode_get",
                return_value=response,
            ),
            self.assertRaises(GeocodingQuotaError),
        ):
            geocode_address_google("500 G St SE, Washington, DC 20003")

    def test_network_error_raises_service_error_after_retries(self) -> None:
        with (
            patch.dict(
                "os.environ",
                {
                    "GEOCODING_MAX_RETRIES": "0",
                    "REACT_APP_GOOGLE_MAPS_API_KEY": "test-key",
                },
            ),
            patch(
                "firebase_migration_v2._paced_geocode_get",
                side_effect=__import__("requests").RequestException("offline"),
            ),
            self.assertRaises(GeocodingServiceError),
        ):
            geocode_address_google("500 G St SE, Washington, DC 20003")

    def test_daily_limit_stops_immediately(self) -> None:
        response = MagicMock(status_code=200)
        response.json.return_value = {"status": "OVER_DAILY_LIMIT", "results": []}

        with (
            patch.dict(
                "os.environ",
                {"REACT_APP_GOOGLE_MAPS_API_KEY": "test-key"},
            ),
            patch(
                "firebase_migration_v2._paced_geocode_get",
                return_value=response,
            ),
            self.assertRaises(GeocodingQuotaError),
        ):
            geocode_address_google("500 G St SE, Washington, DC 20003")

    def test_invalid_request_is_fatal_instead_of_a_no_match(self) -> None:
        response = MagicMock(status_code=200)
        response.json.return_value = {"status": "INVALID_REQUEST", "results": []}

        with (
            patch.dict(
                "os.environ",
                {"REACT_APP_GOOGLE_MAPS_API_KEY": "test-key"},
            ),
            patch(
                "firebase_migration_v2._paced_geocode_get",
                return_value=response,
            ),
            self.assertRaises(GeocodingServiceError),
        ):
            geocode_address_google("500 G St SE, Washington, DC 20003")

    def test_http_403_is_fatal_instead_of_a_no_match(self) -> None:
        response = MagicMock(status_code=403)

        with (
            patch.dict(
                "os.environ",
                {"REACT_APP_GOOGLE_MAPS_API_KEY": "test-key"},
            ),
            patch(
                "firebase_migration_v2._paced_geocode_get",
                return_value=response,
            ),
            self.assertRaises(GeocodingServiceError),
        ):
            geocode_address_google("500 G St SE, Washington, DC 20003")

    def test_add_only_preflight_identifies_failing_client(self) -> None:
        migration = self._build_migration()
        migration.failed_geocoding_clients = []
        records = [
            {
                "ID": "ID-FAIL",
                "FIRST": "Ada",
                "LAST": "Client",
                "ADDRESS": "500 G St SE",
                "CITY": "Washington",
                "STATE": "DC",
                "ZIP": "20003",
            }
        ]

        with patch.object(
            migration,
            "_resolve_geocode",
            side_effect=GeocodingServiceError("offline"),
        ):
            with self.assertRaisesRegex(
                GeocodingServiceError,
                "ID-FAIL.*500 G St SE",
            ):
                migration.preflight_geocoding(records)

    def test_failure_report_values_are_json_serializable(self) -> None:
        value = {
            datetime(2026, 1, 2): [datetime(2026, 1, 3), float("nan")]
        }

        safe = _make_json_safe(value)

        self.assertEqual(
            safe,
            {"2026-01-02 00:00:00": ["2026-01-03T00:00:00", None]},
        )


class ParseRowNumbersTests(TestCase):
    def test_accepts_numbers_commas_and_ranges(self) -> None:
        self.assertEqual(
            parse_row_numbers(["12", "15,18", "20-22"]),
            [12, 15, 18, 20, 21, 22],
        )

    def test_removes_duplicate_rows_without_reordering(self) -> None:
        self.assertEqual(parse_row_numbers(["12,12", "11-12"]), [12, 11])

    def test_rejects_header_row(self) -> None:
        with self.assertRaisesRegex(ValueError, "row 1 contains headers"):
            parse_row_numbers(["1"])

    def test_rejects_descending_range(self) -> None:
        with self.assertRaisesRegex(ValueError, "must be ascending"):
            parse_row_numbers(["12-10"])

    def test_prompts_for_rows_when_cli_option_is_omitted(self) -> None:
        with patch("builtins.input", return_value="12,15-16") as prompt:
            result = get_row_numbers(None)

        self.assertEqual(result, [12, 15, 16])
        prompt.assert_called_once()

    def test_cli_rows_bypass_interactive_prompt(self) -> None:
        with patch("builtins.input") as prompt:
            result = get_row_numbers(["12", "15-16"])

        self.assertEqual(result, [12, 15, 16])
        prompt.assert_not_called()


class SelectRowsTests(TestCase):
    def test_preserves_requested_excel_row_order(self) -> None:
        dataframe = pd.DataFrame(
            [
                {"_excel_row_num": 8, "ID": "ID-8", "FIRST": "Eight"},
                {"_excel_row_num": 12, "ID": "ID-12", "FIRST": "Twelve"},
            ]
        )

        records = select_rows(dataframe, [12, 8])

        self.assertEqual([record["ID"] for record in records], ["ID-12", "ID-8"])

    def test_rejects_missing_rows(self) -> None:
        dataframe = pd.DataFrame([{"_excel_row_num": 8, "ID": "ID-8"}])

        with self.assertRaisesRegex(ValueError, "Workbook rows not found: 9"):
            select_rows(dataframe, [9])

    def test_rejects_rows_without_stable_ids(self) -> None:
        dataframe = pd.DataFrame([{"_excel_row_num": 8, "ID": None}])

        with self.assertRaisesRegex(ValueError, "Selected rows have no stable ID: 8"):
            select_rows(dataframe, [8])

    def test_normalizes_integral_excel_ids(self) -> None:
        dataframe = pd.DataFrame([{"_excel_row_num": 8, "ID": 2056.0}])

        records = select_rows(dataframe, [8])

        self.assertEqual(records[0]["ID"], "2056")

    def test_rejects_duplicate_client_ids(self) -> None:
        dataframe = pd.DataFrame(
            [
                {"_excel_row_num": 8, "ID": "ID-8"},
                {"_excel_row_num": 9, "ID": "ID-8"},
            ]
        )

        with self.assertRaisesRegex(ValueError, "duplicate IDs: ID-8"):
            select_rows(dataframe, [8, 9])


class ExistingClientTests(TestCase):
    def test_returns_only_existing_production_ids(self) -> None:
        database = MagicMock()
        existing = MagicMock(id="ID-8", exists=True)
        missing = MagicMock(id="ID-9", exists=False)
        database.get_all.return_value = [missing, existing]

        result = find_existing_client_ids(database, ["ID-8", "ID-9"])

        self.assertEqual(result, ["ID-8"])
        collection = database.collection
        collection.assert_any_call("client-profile2")


class CreateOnlyReferralTests(TestCase):
    def _build_migration(self, transformed_records: list[dict]) -> FirestoreMigration:
        migration = FirestoreMigration.__new__(FirestoreMigration)
        migration.db = MagicMock()
        migration.collection_name = "client-profile2"
        migration.referral_collection_name = "referral"
        migration.db.collection.return_value.document.return_value.get.return_value.exists = False
        migration.create_only = True
        migration.stats = MigrationStats()
        migration.processed_names = set()
        migration.failed_geocoding_clients = []
        migration.load_referral_form = MagicMock(return_value=[])
        migration.check_recent_deliveries = MagicMock(return_value=False)
        migration._advance_progress = MagicMock()
        migration.transform_record = MagicMock(side_effect=transformed_records)
        return migration

    def test_placeholder_sources_do_not_create_case_workers(self):
        sources = ["Self", "UNKNOWN", "TBD", "-"]
        migration = self._build_migration([{"referralEntity": {"organization": s}} for s in sources])
        self.assertEqual(migration.import_batch([{"ID": s, "Active": True} for s in sources]), (4, 0))
        writes = migration.db.batch.return_value.create.call_args_list
        self.assertEqual([w.args[1]["referralEntity"]["organization"] for w in writes], ["None"] * 4)

    def test_existing_renamed_internet_document_is_not_recreated(self):
        migration = self._build_migration([{"referralEntity": {"organization": "Internet Search"}}])
        ref = migration.db.collection.return_value.document.return_value
        ref.get.return_value.exists = True
        ref.id = "internet-search"
        self.assertEqual(migration.import_batch([{"ID": "A", "Active": True}]), (1, 0))
        create = migration.db.batch.return_value.create
        create.assert_called_once()
        self.assertEqual(create.call_args.args[1]["referralEntity"]["id"], "internet-search")

    def test_contact_details_merge_in_both_orders_and_import_modes(self):
        for create_only in (True, False):
            for contact_first in (True, False):
                with self.subTest(create_only=create_only, contact_first=contact_first):
                    records = [{"referralEntity": {"name": "Case Worker", "organization": "Agency"}} for _ in range(2)]
                    records[0 if contact_first else 1].update(_referralContactEmail="worker@example.org", _referralContactPhone="2025550123")
                    migration = self._build_migration(records)
                    migration.create_only = create_only
                    self.assertEqual(migration.import_batch([{"ID": i, "Active": True} for i in ("A", "B")]), (2, 0))
                    batch = migration.db.batch.return_value
                    if create_only:
                        self.assertEqual(batch.create.call_count, 3)
                    else:
                        migration.db.collection.return_value.document.return_value.set.assert_called_once()
                    if contact_first:
                        batch.update.assert_not_called()
                    else:
                        self.assertEqual(batch.update.call_args.args[1], {"email": "worker@example.org", "phone": "(202) 555-0123"})

    def test_existing_referral_only_gains_missing_contacts(self):
        migration = self._build_migration([{
            "referralEntity": {"name": "Case Worker", "organization": "Agency"},
            "_referralContactEmail": "worker@example.org",
            "_referralContactPhone": "2025550123",
        }])
        match = MagicMock()
        match.to_dict.return_value = {
            "name": "Case Worker", "organization": "Agency",
            "email": "NO EMAIL", "phone": "(202) 555-0100",
        }
        query = migration.db.collection.return_value.where.return_value
        query.stream.return_value = []
        query.where.return_value.stream.return_value = [match]
        self.assertEqual(migration.import_batch([{"ID": "A", "Active": True}]), (1, 0))
        migration.db.write_option.assert_called_once_with(last_update_time=match.update_time)
        migration.db.batch.return_value.update.assert_called_once_with(
            match.reference, {"email": "worker@example.org"}, option=migration.db.write_option.return_value
        )

    def test_shared_inbox_does_not_link_different_workers_or_poison_later_rows(self):
        migration = self._build_migration([])
        collection = migration.db.collection.return_value
        jane, bob = MagicMock(), MagicMock()
        jane.reference.id, bob.reference.id = "jane", "bob"
        jane.to_dict.return_value = {"name": "Jane Doe", "organization": "Unity", "email": "info@example.org", "phone": "NO PHONE"}
        bob.to_dict.return_value = {"name": "Bob Ray", "organization": "Unity", "email": "info@example.org", "phone": "NO PHONE"}
        collection.where.return_value.stream.return_value = [jane]
        collection.where.return_value.where.return_value.stream.return_value = [bob]
        cache, updates = {}, {}
        for email in ("info@example.org", ""):
            row = {"name": "Bob Ray", "organization": "Unity", "email": email, "phone": "2025550123"}
            self.assertEqual(migration._resolve_referral(row, cache, MagicMock(), updates), "bob")
        self.assertNotIn(jane.reference, updates)
        self.assertEqual(updates[bob.reference][1], {"phone": "2025550123"})

    def test_pending_shared_inbox_creates_separate_workers_and_reuses_swapped_identity(self):
        for create_only in (True, False):
            with self.subTest(create_only=create_only):
                migration = self._build_migration([])
                migration.create_only = create_only
                jane, bob = MagicMock(), MagicMock()
                jane.id, bob.id = "jane", "bob"
                migration.db.collection.return_value.document.side_effect = [jane, bob]
                cache, updates, batch = {}, {}, MagicMock()
                def resolve(name, org, email="", phone=""):
                    row = {"name": name, "organization": org, "email": email, "phone": phone}
                    return migration._resolve_referral(row, cache, batch, updates)

                self.assertEqual(resolve("Jane Doe", "Unity", "info@example.org"), "jane")
                self.assertEqual(resolve("Bob Ray", "Unity", "info@example.org"), "bob")
                self.assertEqual(resolve("Unity", "Bob Ray", phone="2025550123"), "bob")
                self.assertEqual(resolve("Bob Ray", "Unity"), "bob")
                self.assertNotIn(jane, updates)
                self.assertEqual(updates[bob][1], {"phone": "2025550123"})

    def test_conflicting_emails_stay_separate_in_cache_and_firestore(self):
        migration = self._build_migration([])
        collection = migration.db.collection.return_value
        existing = MagicMock()
        existing.reference.id = "first"
        existing.to_dict.return_value = {"name": "Worker", "organization": "Unity", "email": "one@example.org", "phone": "NO PHONE"}
        collection.where.return_value.where.return_value.stream.return_value = [existing]
        collection.document.return_value.id = "second"
        cache, updates, batch = {}, {}, MagicMock()
        for email, phone, expected in (("one", "", "first"), ("two", "2025550123", "second"), ("one", "", "first")):
            row = {"name": "Worker", "organization": "Unity", "email": f"{email}@example.org", "phone": phone}
            self.assertEqual(migration._resolve_referral(row, cache, batch, updates), expected)
        batch.create.assert_called_once()
        self.assertEqual(batch.create.call_args.args[1]["email"], "two@example.org")
        self.assertFalse(updates)

    def test_staging_lookup_respects_pending_contact_before_conflicting_email(self):
        migration = self._build_migration([])
        migration.create_only = False
        collection = migration.db.collection.return_value
        first, second = MagicMock(id="first"), MagicMock(id="second")
        collection.document.side_effect = [first, second]
        stored = {}
        first.set.side_effect = stored.update
        snapshot = MagicMock(reference=first)
        snapshot.to_dict.side_effect = stored.copy
        collection.where.return_value.where.return_value.stream.side_effect = lambda: [snapshot] if stored else []
        cache, updates, batch = {}, {}, MagicMock()

        def resolve(email="", phone=""):
            row = {"name": "Jane Doe", "organization": "Unity", "email": email, "phone": phone}
            return migration._resolve_referral(row, cache, batch, updates)

        self.assertEqual(resolve(), "first")
        self.assertEqual(resolve("jane@example.org", "2025550123"), "first")
        self.assertEqual(resolve("jdoe@example.org"), "second")
        self.assertEqual(updates[first][1], {"email": "jane@example.org", "phone": "2025550123"})
        self.assertEqual(second.set.call_args.args[0]["email"], "jdoe@example.org")

    def test_unnamed_agency_cannot_gain_personal_contacts(self):
        migration = self._build_migration([])
        agency = MagicMock()
        agency.to_dict.return_value = {"name": "", "organization": "Unity", "email": "NO EMAIL", "phone": "NO PHONE"}
        migration.db.collection.return_value.where.return_value.where.return_value.stream.return_value = [agency]
        updates, batch = {}, MagicMock()
        row = {"name": "", "organization": "Unity", "email": "worker@example.org", "phone": "2025550123"}
        migration._resolve_referral(row, {}, batch, updates)
        self.assertFalse(updates)
        batch.create.assert_called_once()

    def test_absent_referral_is_not_created_in_production(self) -> None:
        migration = self._build_migration(
            [
                {
                    "firstName": "No",
                    "lastName": "Referral",
                    "referralEntity": {"id": "", "name": "None", "organization": "None"},
                    "_referralContactEmail": "",
                    "_referralContactPhone": "",
                }
            ]
        )

        successful, failed = migration.import_batch(
            [{"ID": "NEW-1", "FIRST": "No", "LAST": "Referral", "Active": "Yes"}]
        )

        self.assertEqual((successful, failed), (1, 0))
        batch = migration.db.batch.return_value
        batch.create.assert_called_once()
        self.assertEqual(
            batch.create.call_args.args[1]["referralEntity"],
            {"id": "", "name": "", "organization": "None"},
        )
        self.assertEqual(
            [call.args[0] for call in migration.db.collection.call_args_list],
            ["client-profile2"],
        )

    def test_contactless_internet_search_rows_do_not_create_duplicate_referrals(self) -> None:
        migration = self._build_migration(
            [
                {
                    "firstName": first_name,
                    "lastName": "Client",
                    "referralEntity": {
                        "id": "",
                        "name": "",
                        "organization": "Internet Search",
                    },
                    "_referralContactEmail": "",
                    "_referralContactPhone": "",
                }
                for first_name in ("One", "Two")
            ]
        )

        successful, failed = migration.import_batch(
            [
                {"ID": "NEW-1", "FIRST": "One", "LAST": "Client", "Active": "Yes"},
                {"ID": "NEW-2", "FIRST": "Two", "LAST": "Client", "Active": "Yes"},
            ]
        )

        self.assertEqual((successful, failed), (2, 0))
        batch = migration.db.batch.return_value
        referral, first, second = [call.args[1] for call in batch.create.call_args_list]
        self.assertEqual(referral["organization"], "Internet Search")
        self.assertEqual(referral["phone"], "NO PHONE")
        self.assertEqual(referral["email"], "NO EMAIL")
        self.assertEqual(first["referralEntity"]["id"], batch.create.call_args_list[0].args[0].id)
        self.assertEqual(first["referralEntity"], second["referralEntity"])

    def test_staging_fills_missing_contacts_without_replacing_links(self):
        db = MagicMock()
        snapshots = [MagicMock() for _ in range(3)]
        snapshots[0].to_dict.return_value = {"organization": "Internet Search"}
        snapshots[1].to_dict.return_value = {"phone": "555-0100", "email": "nan"}
        snapshots[2].to_dict.return_value = {"phone": "555-0101", "email": "staff@example.org"}
        db.collection.return_value.stream.return_value = snapshots
        with patch.object(referral_contacts, "initialize_firebase", return_value=db):
            referral_contacts.main()
        db.collection.assert_called_once_with("temp-referral")
        snapshots[0].reference.update.assert_called_once_with({"phone": "NO PHONE", "email": "NO EMAIL"})
        snapshots[1].reference.update.assert_called_once_with({"email": "NO EMAIL"})
        snapshots[2].reference.update.assert_not_called()
        for snapshot in snapshots:
            snapshot.reference.delete.assert_not_called()

    def test_distinct_contactless_referrals_do_not_share_placeholder_email_as_id(self):
        migration = self._build_migration([
            {"referralEntity": {"name": name, "organization": "Agency"}, "_referralContactEmail": "NO EMAIL"}
            for name in ("First", "Second")
        ])
        self.assertEqual(migration.import_batch([{"ID": key, "Active": True} for key in ("A", "B")]), (2, 0))
        writes = [call.args[1] for call in migration.db.batch.return_value.create.call_args_list]
        self.assertEqual([doc["name"] for doc in writes if "organization" in doc], ["First", "Second"])

    def test_contactful_referral_is_created_with_its_client(self) -> None:
        migration = self._build_migration(
            [
                {
                    "firstName": "Has",
                    "lastName": "Referral",
                    "referralEntity": {
                        "id": "",
                        "name": "Case Worker",
                        "organization": "Community Center",
                    },
                    "_referralContactEmail": "worker@example.org",
                    "_referralContactPhone": "",
                }
            ]
        )

        successful, failed = migration.import_batch(
            [{"ID": "NEW-1", "FIRST": "Has", "LAST": "Referral", "Active": "Yes"}]
        )

        self.assertEqual((successful, failed), (1, 0))
        writes = [call.args[1] for call in migration.db.batch.return_value.create.call_args_list]
        self.assertEqual(len(writes), 2)
        self.assertEqual(writes[0]["email"], "worker@example.org")
        self.assertEqual(writes[0]["phone"], "NO PHONE")
        self.assertEqual(writes[1]["referralEntity"]["organization"], "Community Center")
