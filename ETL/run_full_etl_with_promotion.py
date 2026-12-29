"""Run full ETL into sandbox, clean referrals, then promote to production.

Pipeline steps (in order):

1. Run firebase_migration_v2.main(), which is currently configured to
   write clients into "temp-profile2" and case workers into
   "temp-referral".
2. Run prune_temp_referrals_no_contact.main() to fill missing sandbox
   contact fields without deleting referrals or resetting client links.
3. Run cleanup_temp_referrals_name_from_org.main() to apply any
   name/organization cleanup heuristics to the sandbox "temp-referral"
   collection.
4. Run promote_temp_clients_and_referrals.main() to:
   - Preview replacements and deletions and require typed confirmation.
   - Copy all docs from "temp-profile2" -> "client-profile2" and
     from "temp-referral" -> "referral" using the same IDs.
   - Delete production clients and referrals absent from staging.
   - Remove non-ETL tags from client tag metadata, retaining only
     "Saturday Delivery" and "TEFAPOnFile".
   - Delete all docs from the sandbox collections.
5. Preserve existing documents in "events" and "clusters" unless the
   operator explicitly enters the route-data deletion confirmation phrase.

**WARNING: FINAL STEP IS DESTRUCTIVE**

- The last step permanently deletes all existing documents in
  "client-profile2" and "referral" and replaces them with the sandbox
  data.
- Master client tags are cleaned to "Saturday Delivery" and
  "TEFAPOnFile"; obsolete tag-color entries are removed.
- If explicitly requested, the final cleanup permanently deletes all
  documents in both "events" and "clusters". Otherwise they are preserved.
- Use this only after you have validated the sandbox output of
  firebase_migration_v2 and are ready to refresh production.

Run from the repo root with the venv activated:

    .\\venv\\Scripts\\python.exe ETL\\run_full_etl_with_promotion.py

"""

from __future__ import annotations

import os

from rich import print as rprint
from rich.panel import Panel
from rich.console import Console
from firebase_admin import firestore
from google.auth.exceptions import DefaultCredentialsError, RefreshError

import firebase_migration_v2
import prune_temp_referrals_no_contact
import cleanup_temp_referrals_name_from_org
import promote_temp_clients_and_referrals
from etl_config import PROJECT_ID, PRODUCTION_PROJECT_ID, SERVICE_ACCOUNT_PATH, initialize_firebase


ROUTE_EVENTS_COLLECTION = "events"
ROUTE_CLUSTERS_COLLECTION = "clusters"
ROUTE_DATA_COLLECTIONS = (ROUTE_CLUSTERS_COLLECTION, ROUTE_EVENTS_COLLECTION)
ROUTE_DELETE_CONFIRMATION = "DELETE FULL ETL ROUTE DATA"


def _prompt_delete_routes(console: Console, *, add_only: bool = False) -> bool:
  """Return whether the operator explicitly opted into route-data deletion."""
  if add_only:
    console.print(
      "\n[bold green]Add-only mode:[/bold green] Existing production data in "
      f"[bold]{ROUTE_EVENTS_COLLECTION}[/bold] and "
      f"[bold]{ROUTE_CLUSTERS_COLLECTION}[/bold] will be kept. "
      "Route-data deletion is disabled."
    )
    return False

  console.print(
    f"\n[bold red]FULL ETL TARGET: {PROJECT_ID}[/bold red]"
  )
  console.print(
    "[bold yellow]OPTIONAL FULL ETL CLEANUP:[/bold yellow] Existing route data in "
    f"[bold]{ROUTE_EVENTS_COLLECTION}[/bold] and "
    f"[bold]{ROUTE_CLUSTERS_COLLECTION}[/bold] will be preserved unless you "
    "explicitly request deletion."
  )
  console.print(
    "[yellow]Do not delete this data when adding selected new workbook rows. "
    "Exit this full ETL and use add_client_rows.py for add-only imports.[/yellow]"
  )
  console.print(
    "[dim]To delete existing route data after promotion, type "
    f"'[bold]{ROUTE_DELETE_CONFIRMATION}[/bold]' exactly. "
    "Press Enter or enter anything else to preserve route data and continue "
    "the ETL.[/dim]"
  )
  response = input(
    "Optional route-data deletion confirmation: "
  ).strip()
  return response == ROUTE_DELETE_CONFIRMATION


def _delete_collection_documents(collection_name: str, console: Console) -> int:
  """Delete all documents in a Firestore collection and return count."""
  db = firestore.client()
  deleted = 0
  docs = db.collection(collection_name).stream()
  for doc in docs:
    doc.reference.delete()
    deleted += 1
  console.print(
    f"[green]✅ Deleted[/green] {deleted} document(s) from "
    f"[bold]{collection_name}[/bold]."
  )
  return deleted


def _delete_route_data(console: Console) -> dict[str, int]:
  """Delete route events and their corresponding cluster assignments."""
  return {
    collection_name: _delete_collection_documents(collection_name, console)
    for collection_name in ROUTE_DATA_COLLECTIONS
  }


def main() -> None:
  console = Console()

  rprint(Panel.fit("🚀 [bold]Food For All DC ETL[/bold]", subtitle="temp → cleaned → production"))

  if PROJECT_ID != PRODUCTION_PROJECT_ID:
    raise RuntimeError(f"Full ETL requires {PRODUCTION_PROJECT_ID}; configured project is {PROJECT_ID!r}.")
  if not SERVICE_ACCOUNT_PATH:
    rprint("[cyan]Checking Google Cloud login...[/cyan]")
  try:
    db = initialize_firebase(SERVICE_ACCOUNT_PATH, verify_login=True)
  except (DefaultCredentialsError, RefreshError) as error:
    if SERVICE_ACCOUNT_PATH:
      raise
    raise SystemExit(
      "ETL stopped: Google Cloud credentials are missing or could not be refreshed.\n"
      "Run this command in PowerShell:\n\n"
      "    gcloud auth application-default login\n\n"
      "Complete the browser login with your authorized account, then rerun the ETL."
    ) from error
  if db.project != PRODUCTION_PROJECT_ID:
    raise RuntimeError(f"Full ETL requires {PRODUCTION_PROJECT_ID}; Firestore client targets {db.project!r}.")
  delete_routes = _prompt_delete_routes(console)
  if delete_routes:
    rprint(
      "[yellow]ℹ️ Route events and clusters will be deleted as the final step "
      "after successful promotion from "
      f"[bold]{ROUTE_EVENTS_COLLECTION}[/bold] and "
      f"[bold]{ROUTE_CLUSTERS_COLLECTION}[/bold].[/yellow]\n"
    )
  else:
    rprint(
      "[green]ℹ️ Existing route events and clusters will be preserved.[/green]\n"
    )

  rprint("[cyan]Step 1/4[/cyan] ▶️ ETL into [bold]temp-profile2[/bold] / [bold]temp-referral[/bold]...")
  if os.getenv("MIGRATION_LIMIT_RECORDS"):
    raise RuntimeError("Refusing production promotion while MIGRATION_LIMIT_RECORDS is set.")
  migration_stats = firebase_migration_v2.main()
  if migration_stats is None:
    raise RuntimeError("ETL did not complete; refusing production promotion.")
  intended_imports = (
    migration_stats.total_records
    - migration_stats.skipped_inactive
    - migration_stats.skipped_duplicates
  )
  if migration_stats.failed_imports or migration_stats.successful_imports != intended_imports:
    raise RuntimeError(
      "ETL imported only "
      f"{migration_stats.successful_imports}/{intended_imports} intended records "
      f"({migration_stats.skipped_inactive} inactive and "
      f"{migration_stats.skipped_duplicates} duplicate skipped; "
      f"{migration_stats.failed_imports} failed); "
      "refusing production promotion."
    )
  rprint("[green]✅ Completed[/green] firebase_migration_v2.\n")

  rprint("[cyan]Step 2/4[/cyan] Filling missing sandbox referral contacts (temp-referral)...")
  prune_temp_referrals_no_contact.main()
  rprint("[green]✅ Completed[/green] prune_temp_referrals_no_contact.\n")

  rprint("[cyan]Step 3/4[/cyan] 🧩 Cleaning sandbox case worker name/organization fields (temp-referral)...")
  cleanup_temp_referrals_name_from_org.main()
  rprint("[green]✅ Completed[/green] cleanup_temp_referrals_name_from_org.\n")

  rprint("[cyan]Step 4/4[/cyan] 🔁 Promoting sandbox clients/referrals into production collections...")
  promote_temp_clients_and_referrals.main()

  if delete_routes:
    rprint(
      "[yellow]🗑️ Deleting production route data from "
      f"[bold]{ROUTE_EVENTS_COLLECTION}[/bold] and "
      f"[bold]{ROUTE_CLUSTERS_COLLECTION}[/bold]...[/yellow]"
    )
    _delete_route_data(console)
  else:
    rprint("[green]✅ Preserved existing production route data.[/green]")

  rprint("[bold green]🎉 Full ETL + cleanup + promotion pipeline completed.[/bold green]")


if __name__ == "__main__":  # pragma: no cover
    main()
