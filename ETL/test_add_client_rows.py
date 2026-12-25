from unittest import TestCase
from unittest.mock import MagicMock, patch

import pandas as pd
from datetime import datetime

from add_client_rows import (
    find_existing_client_ids,
    get_row_numbers,
    parse_row_numbers,
    select_rows,
)
from firebase_migration_v2 import (
    FirestoreMigration,
    GeocodingQuotaError,
    MigrationStats,
    _make_json_safe,
    duplicate_client_ids,
    geocode_address_google,
    is_saturday_delivery_row,
    normalize_client_database_dataframe,
    normalize_tefap_cert_date,
)


class WorkbookSectionTests(TestCase):
    def test_normalizes_december_tefap_header(self) -> None:
        dataframe = pd.DataFrame([{"TEFAP FY27": True}])

        normalized = normalize_client_database_dataframe(dataframe)

        self.assertTrue(normalized.loc[0, "TEFAP_FY25"])
        self.assertEqual(str(normalize_tefap_cert_date(True)), "2027-03-15")

    def test_removes_spacer_and_embedded_header_rows(self) -> None:
        dataframe = pd.DataFrame(
            [
                {"ID": "ID-3392", "FIRST": ""},
                {"ID": "ID-3393", "FIRST": ""},
                {"ID": None, "FIRST": ""},
                {"ID": "SATURDAY CLIENTS BELOW HERE", "FIRST": ""},
                {"ID": None, "FIRST": ""},
                {"ID": None, "FIRST": ""},
                {"ID": None, "FIRST": ""},
                {"ID": "client_id", "FIRST": "firstname"},
                {"ID": "ID-4000", "FIRST": "Toye"},
            ],
            index=range(3341, 3350),
        )

        normalized = normalize_client_database_dataframe(dataframe)

        self.assertEqual(normalized["ID"].tolist(), ["ID-4000"])

    def test_saturday_section_starts_after_embedded_header(self) -> None:
        self.assertFalse(is_saturday_delivery_row(3350))
        self.assertTrue(is_saturday_delivery_row(3351))
        self.assertTrue(is_saturday_delivery_row(3565))
        self.assertFalse(is_saturday_delivery_row(None))

    def test_reports_duplicate_client_ids_and_excel_rows(self) -> None:
        duplicates = duplicate_client_ids(
            [
                {"ID": "ID-1", "_excel_row_num": 2},
                {"ID": "ID-2", "_excel_row_num": 3},
                {"ID": "ID-1", "_excel_row_num": 9},
            ]
        )

        self.assertEqual(duplicates, {"ID-1": [2, 9]})


class CoordinateReuseTests(TestCase):
    def _build_migration(self) -> FirestoreMigration:
        migration = FirestoreMigration.__new__(FirestoreMigration)
        migration._coordinates_by_id = {}
        migration._geocode_cache = {}
        return migration

    def test_reuses_coordinate_for_unchanged_client_address(self) -> None:
        migration = self._build_migration()
        migration._coordinates_by_id["ID-1"] = {
            "address_key": "120 1st st ne washington dc",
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
            "address_key": "120 1st st ne washington dc",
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

    def test_reuses_cached_coordinate_for_new_client_at_known_address(self) -> None:
        migration = self._build_migration()
        migration._geocode_cache["120 1st st ne washington dc"] = {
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

    def test_fails_record_instead_of_returning_missing_coordinates(self) -> None:
        migration = self._build_migration()

        with (
            patch(
                "firebase_migration_v2.geocode_address_google",
                return_value=None,
            ),
            self.assertRaisesRegex(RuntimeError, "Could not geocode client NEW-1"),
        ):
            migration._resolve_geocode(
                "500 G St SE",
                "Washington",
                "DC",
                "NEW-1",
                "20003",
            )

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
                {"GEOCODING_QUOTA_RETRIES": "0"},
            ),
            patch(
                "firebase_migration_v2._paced_geocode_get",
                return_value=response,
            ),
            self.assertRaises(GeocodingQuotaError),
        ):
            geocode_address_google("500 G St SE, Washington, DC 20003")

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
        migration.create_only = True
        migration.stats = MigrationStats()
        migration.processed_names = set()
        migration.failed_geocoding_clients = []
        migration.load_referral_form = MagicMock(return_value=[])
        migration.check_recent_deliveries = MagicMock(return_value=False)
        migration._advance_progress = MagicMock()
        migration.transform_record = MagicMock(side_effect=transformed_records)
        return migration

    def test_contactless_referral_is_not_created_in_production(self) -> None:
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
        self.assertEqual(batch.create.call_count, 2)
        self.assertEqual(
            [call.args[0] for call in migration.db.collection.call_args_list],
            ["client-profile2", "client-profile2"],
        )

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
        self.assertEqual(writes[1]["referralEntity"]["organization"], "Community Center")
