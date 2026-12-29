import sys
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, call, patch

for module_name in (
  "firebase_migration_v2",
  "prune_temp_referrals_no_contact",
  "cleanup_temp_referrals_name_from_org",
):
  sys.modules.setdefault(module_name, Mock())

import run_full_etl_with_promotion as pipeline
import promote_temp_clients_and_referrals as promotion
import promote_temp_referrals_to_referral as referral_promotion


class DeleteRouteDataTests(TestCase):
  def test_google_login_failure_stops_before_route_prompt_or_import(self) -> None:
    for error in (pipeline.RefreshError("Reauthentication is needed"), pipeline.DefaultCredentialsError()):
      with (
        self.subTest(error=type(error).__name__),
        patch.object(pipeline, "PROJECT_ID", pipeline.PRODUCTION_PROJECT_ID),
        patch.object(pipeline, "SERVICE_ACCOUNT_PATH", None),
        patch("etl_config.firebase_admin.get_app") as get_app,
        patch("etl_config.firebase_admin._apps", {"default": Mock()}),
        patch("etl_config.firestore.client") as client,
        patch.object(pipeline, "_prompt_delete_routes") as prompt,
        patch.object(pipeline.firebase_migration_v2, "main") as migrate,
      ):
        get_app.return_value.project_id = pipeline.PRODUCTION_PROJECT_ID
        get_app.return_value.credential.get_access_token.side_effect = error
        with self.assertRaisesRegex(SystemExit, "gcloud auth application-default login"):
          pipeline.main()
        client.assert_not_called()
        prompt.assert_not_called()
        migrate.assert_not_called()

  def test_full_run_rejects_wrong_configuration_before_initializing(self) -> None:
    with (
      patch.object(pipeline, "PROJECT_ID", "wrong-project"),
      patch.object(pipeline, "initialize_firebase") as initialize,
      self.assertRaisesRegex(RuntimeError, "configured project"),
    ):
      pipeline.main()
    initialize.assert_not_called()

  def test_full_run_rejects_wrong_firestore_client_before_import(self) -> None:
    with (
      patch.object(pipeline, "PROJECT_ID", "food-for-all-dc-ffa"),
      patch.object(pipeline, "initialize_firebase", return_value=Mock(project="wrong-project")),
      patch.object(pipeline.firebase_migration_v2, "main") as migrate,
      self.assertRaisesRegex(RuntimeError, "Firestore client targets"),
    ):
      pipeline.main()
    migrate.assert_not_called()

  def test_add_only_mode_disables_route_deletion_without_prompting(self) -> None:
    console = Mock()

    with patch("builtins.input") as prompt:
      result = pipeline._prompt_delete_routes(console, add_only=True)

    self.assertFalse(result)
    prompt.assert_not_called()
    self.assertIn("Route-data deletion is disabled", console.print.call_args.args[0])

  def test_plain_yes_preserves_route_data_and_continues(self) -> None:
    with patch("builtins.input", return_value="yes"):
      result = pipeline._prompt_delete_routes(Mock())

    self.assertFalse(result)

  def test_blank_response_preserves_route_data_and_continues(self) -> None:
    with patch("builtins.input", return_value=""):
      result = pipeline._prompt_delete_routes(Mock())

    self.assertFalse(result)

  def test_exact_full_etl_phrase_enables_route_deletion(self) -> None:
    with patch("builtins.input", return_value=pipeline.ROUTE_DELETE_CONFIRMATION):
      result = pipeline._prompt_delete_routes(Mock())

    self.assertTrue(result)

  def test_deletes_events_and_clusters(self) -> None:
    console = Mock()

    with patch.object(
      pipeline,
      "_delete_collection_documents",
      side_effect=[4, 12],
    ) as delete_collection:
      result = pipeline._delete_route_data(console)

    self.assertEqual(result, {"events": 12, "clusters": 4})
    self.assertEqual(
      delete_collection.call_args_list,
      [call("clusters", console), call("events", console)],
    )

  def test_main_deletes_route_data_after_successful_promotion(self) -> None:
    migration_stats = SimpleNamespace(
      total_records=10,
      skipped_inactive=1,
      skipped_duplicates=1,
      failed_imports=0,
      successful_imports=8,
    )

    with (
      patch.dict("os.environ", {"MIGRATION_LIMIT_RECORDS": ""}),
      patch.object(pipeline, "PROJECT_ID", "food-for-all-dc-ffa"),
      patch.object(pipeline, "initialize_firebase", return_value=Mock(project="food-for-all-dc-ffa")),
      patch.object(pipeline, "_prompt_delete_routes", return_value=True),
      patch.object(pipeline.firebase_migration_v2, "main", return_value=migration_stats),
      patch.object(pipeline.prune_temp_referrals_no_contact, "main"),
      patch.object(pipeline.cleanup_temp_referrals_name_from_org, "main"),
      patch.object(pipeline.promote_temp_clients_and_referrals, "main"),
      patch.object(pipeline, "_delete_route_data") as delete_route_data,
      patch.object(pipeline, "rprint"),
    ):
      pipeline.main()

    delete_route_data.assert_called_once()

  def test_main_preserves_route_data_without_explicit_confirmation(self) -> None:
    migration_stats = SimpleNamespace(
      total_records=10,
      skipped_inactive=1,
      skipped_duplicates=1,
      failed_imports=0,
      successful_imports=8,
    )

    with (
      patch.dict("os.environ", {"MIGRATION_LIMIT_RECORDS": ""}),
      patch.object(pipeline, "PROJECT_ID", "food-for-all-dc-ffa"),
      patch.object(pipeline, "initialize_firebase", return_value=Mock(project="food-for-all-dc-ffa")),
      patch("builtins.input") as prompt,
      patch.object(pipeline, "_prompt_delete_routes", return_value=False),
      patch.object(pipeline.firebase_migration_v2, "main", return_value=migration_stats),
      patch.object(pipeline.prune_temp_referrals_no_contact, "main"),
      patch.object(pipeline.cleanup_temp_referrals_name_from_org, "main"),
      patch.object(pipeline.promote_temp_clients_and_referrals, "main") as promote,
      patch.object(pipeline, "_delete_route_data") as delete_route_data,
      patch.object(pipeline, "rprint"),
    ):
      pipeline.main()

    prompt.assert_not_called()
    promote.assert_called_once_with()
    delete_route_data.assert_not_called()


class CleanMasterTagsTests(TestCase):
  def test_keeps_only_allowed_tags_and_matching_colors(self) -> None:
    snapshot = Mock()
    snapshot.to_dict.return_value = {
      "tags": ["HFA", "TEFAPOnFile", "Saturday Delivery", "test"],
      "tagColors": {
        "HFA": "#111111",
        "TEFAPOnFile": "#257e68",
        "Saturday Delivery": "#177ade",
        "test": "#ffffff",
      },
      "tagColorPalette": ["#257e68"],
    }
    database = Mock()
    database.collection.return_value.stream.return_value = [snapshot]

    updated = promotion._clean_master_tags(database)

    self.assertEqual(updated, 1)
    snapshot.reference.set.assert_called_once_with(
      {
        "tags": ["Saturday Delivery", "TEFAPOnFile"],
        "tagColors": {
          "TEFAPOnFile": "#257e68",
          "Saturday Delivery": "#177ade",
        },
        "tagColorPalette": ["#257e68"],
      }
    )

  def test_adds_both_allowed_tags_when_master_metadata_lacks_them(self) -> None:
    snapshot = Mock()
    snapshot.to_dict.return_value = {"tags": ["HFA"], "tagColors": {"HFA": "#111111"}}
    database = Mock()
    database.collection.return_value.stream.return_value = [snapshot]

    promotion._clean_master_tags(database)

    snapshot.reference.set.assert_called_once_with(
      {
        "tags": ["Saturday Delivery", "TEFAPOnFile"],
        "tagColors": {},
      }
    )


class ProductionOnlyClientTests(TestCase):
  def test_retries_production_only_typo_but_never_accepts_three_misses(self) -> None:
    database = Mock()
    database.collection.return_value.stream.return_value = [Mock(id="ID-APP-ONLY")]
    with patch("builtins.input", side_effect=["typo", promotion.PRODUCTION_ONLY_DELETE_CONFIRMATION]):
      promotion._confirm_production_only_client_removals(database, {"ID-1"})
    with patch("builtins.input", side_effect=["typo"] * 3):
      with self.assertRaisesRegex(RuntimeError, "production-only"):
        promotion._confirm_production_only_client_removals(database, {"ID-1"})

  def test_requires_target_project_confirmation(self) -> None:
    with patch("builtins.input", return_value="PROMOTE TO wrong-project"):
      with self.assertRaisesRegex(RuntimeError, "Promotion cancelled"):
        promotion._confirm_target()

  def test_matching_clients_still_require_approval_before_writes(self):
    database = Mock()
    database.collection.return_value.stream.return_value = [SimpleNamespace(id="same")]
    with (
      patch.object(promotion, "_init_firestore", return_value=database),
      patch.object(promotion, "_copy_collection") as copy,
      patch("builtins.input", return_value=""),
      self.assertRaisesRegex(RuntimeError, "Promotion cancelled"),
    ):
      promotion._run()
    copy.assert_not_called()

  def test_requires_confirmation_before_removing_app_created_clients(self) -> None:
    database = Mock()
    database.collection.return_value.stream.return_value = [
      Mock(id="ID-WORKBOOK"),
      Mock(id="ID-APP-ONLY"),
    ]

    with patch("builtins.input", return_value="no"):
      with self.assertRaisesRegex(RuntimeError, "production-only"):
        promotion._confirm_production_only_client_removals(
          database,
          {"ID-WORKBOOK"},
        )

  def test_allows_exact_production_only_confirmation(self) -> None:
    database = Mock()
    database.collection.return_value.stream.return_value = [
      Mock(id="ID-WORKBOOK"),
      Mock(id="ID-APP-ONLY"),
    ]

    with patch(
      "builtins.input",
      return_value=promotion.PRODUCTION_ONLY_DELETE_CONFIRMATION,
    ):
      promotion._confirm_production_only_client_removals(
        database,
        {"ID-WORKBOOK"},
      )


class StandaloneReferralPromotionTests(TestCase):
  def test_refuses_to_replace_referrals_from_empty_staging(self) -> None:
    database = Mock()
    database.collection.return_value.stream.return_value = []

    with (
      patch.object(referral_promotion, "_init_firestore", return_value=database),
      patch.object(referral_promotion, "_confirm_target"),
      self.assertRaisesRegex(RuntimeError, "temp-new-referral.*empty"),
    ):
      referral_promotion.promote_temp_to_referral()

  def test_prints_target_and_requires_exact_confirmation(self) -> None:
    with (
      patch("builtins.input", side_effect=["wrong"] * 3) as prompt,
      patch("builtins.print") as output,
      self.assertRaisesRegex(RuntimeError, "Referral promotion cancelled"),
    ):
      referral_promotion._confirm_target()

    self.assertEqual(prompt.call_count, 3)
    self.assertIn("Target Firebase project", output.call_args_list[0].args[0])