"""Promote sandbox client/referral data into production collections.

This script copies all documents from the sandbox collections

    - temp-profile2  (clients)
    - temp-referral  (case workers)

into the production collections

    - client-profile2
    - referral

using the same document IDs, removes stale production documents that are
not present in the sandbox collections, then optionally deletes the
sandbox collections' documents.

**WARNING: DESTRUCTIVE OPERATION**

- Existing documents in `client-profile2` and `referral` whose IDs are
  not present in the sandbox data will be deleted after the sandbox data
  is copied in.
- Run this ONLY after you have thoroughly validated the data in
  `temp-profile2` and `temp-referral`.
- Consider creating an external backup (e.g., Firestore export) of the
  current production collections before running this.

Run from the repo root with the venv activated:

    .\\venv\\Scripts\\python.exe ETL\\promote_temp_clients_and_referrals.py
"""

import os
import logging
from typing import Set

from firebase_admin import firestore
from etl_config import PROJECT_ID, SERVICE_ACCOUNT_PATH, initialize_firebase


PROD_CLIENTS_COLLECTION = "client-profile2"
PROD_REFERRAL_COLLECTION = "referral"
TEMP_CLIENTS_COLLECTION = "temp-profile2"
TEMP_REFERRAL_COLLECTION = "temp-referral"
TAGS_COLLECTION = "tags"
ALLOWED_CLIENT_TAGS = ("Saturday Delivery", "TEFAPOnFile")
PRODUCTION_ONLY_DELETE_CONFIRMATION = "DELETE PRODUCTION-ONLY CLIENTS"
TARGET_CONFIRMATION = f"PROMOTE TO {PROJECT_ID}"


# Per-step error log configuration for this ETL phase.
_etl_root = os.path.join("ETL")
_error_log_dir = os.path.join(_etl_root, "error_logs")
os.makedirs(_error_log_dir, exist_ok=True)
_error_log_path = os.path.join(_error_log_dir, "promote-temp-clients-and-referrals-errors.log")

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)

_has_step_handler = any(
    isinstance(h, logging.FileHandler)
    and getattr(h, "_ffa_error_log_path", None) == _error_log_path
    for h in logger.handlers
)

if not _has_step_handler:
    _step_handler = logging.FileHandler(_error_log_path, mode="w", encoding="utf-8")
    _step_handler.setLevel(logging.WARNING)
    _step_handler.setFormatter(logging.Formatter("%(asctime)s - %(levelname)s - %(message)s"))
    _step_handler._ffa_error_log_path = _error_log_path  # type: ignore[attr-defined]
    logger.addHandler(_step_handler)


def _init_firestore() -> firestore.Client:
    """Initialize Firebase Admin SDK and return a Firestore client."""

    return initialize_firebase()


def _delete_all_docs(db: firestore.Client, collection_name: str) -> int:
    """Delete all documents from the given collection.

    Returns the number of documents deleted.
    """

    col_ref = db.collection(collection_name)
    snaps = list(col_ref.stream())
    deleted = 0

    print(f"🗑️ Deleting {len(snaps)} docs from '{collection_name}'...")

    # Use a Rich progress bar when available for a clean, per-doc status.
    try:
        from rich.progress import Progress, BarColumn, TextColumn, TimeElapsedColumn
        use_progress = True
    except Exception:
        use_progress = False

    if use_progress and snaps:
        with Progress(
            BarColumn(),
            TextColumn("[progress.percentage]{task.percentage:>3.0f}%"),
            TextColumn("• {task.completed}/{task.total}"),
            TimeElapsedColumn(),
            TextColumn(" | {task.fields[current_label]}"),
        ) as progress:
            task = progress.add_task(
                f"Deleting {collection_name}",
                total=len(snaps),
                current_label="Starting...",
            )
            for snap in snaps:
                label = snap.id
                snap.reference.delete()
                deleted += 1
                progress.update(
                    task,
                    advance=1,
                    current_label=f"Deleted: {label}",
                )
    else:
        for snap in snaps:
            snap.reference.delete()
            deleted += 1

    print(f"🗑️ Deleted {deleted} docs from '{collection_name}'.")
    return deleted


def _copy_collection(
    db: firestore.Client, source_collection: str, target_collection: str
) -> int:
    """Copy all documents from source_collection into target_collection.

    Documents are written with the same document IDs.
    Returns the number of documents written.
    """

    source_ref = db.collection(source_collection)
    target_ref = db.collection(target_collection)

    snaps = list(source_ref.stream())
    print(
        f"📤 Copying {len(snaps)} docs from '{source_collection}' to "
        f"'{target_collection}'..."
    )

    # Use a Rich progress bar when available for a clean, per-doc status.
    try:
        from rich.progress import Progress, BarColumn, TextColumn, TimeElapsedColumn
        use_progress = True
    except Exception:
        use_progress = False

    written = 0
    if use_progress and snaps:
        with Progress(
            BarColumn(),
            TextColumn("[progress.percentage]{task.percentage:>3.0f}%"),
            TextColumn("• {task.completed}/{task.total}"),
            TimeElapsedColumn(),
            TextColumn(" | {task.fields[current_label]}"),
        ) as progress:
            task = progress.add_task(
                f"Copying {source_collection}",
                total=len(snaps),
                current_label="Starting...",
            )
            for snap in snaps:
                data = snap.to_dict() or {}
                target_ref.document(snap.id).set(data)
                written += 1
                label = snap.id
                progress.update(
                    task,
                    advance=1,
                    current_label=f"Copied: {label}",
                )
    else:
        for snap in snaps:
            data = snap.to_dict() or {}
            target_ref.document(snap.id).set(data)
            written += 1

    print(
        f"✅ Copied {written} docs from '{source_collection}' into "
        f"'{target_collection}'."
    )
    return written


def _delete_docs_not_in_ids(
    db: firestore.Client, collection_name: str, keep_ids: Set[str]
) -> int:
    """Delete documents whose IDs are not present in keep_ids."""

    col_ref = db.collection(collection_name)
    snaps = list(col_ref.stream())
    deleted = 0

    print(f"🧹 Deleting stale docs from '{collection_name}'...")
    for snap in snaps:
        if snap.id in keep_ids:
            continue
        snap.reference.delete()
        deleted += 1

    print(f"🧹 Deleted {deleted} stale docs from '{collection_name}'.")
    return deleted


def _clean_master_tags(db: firestore.Client) -> int:
    """Restrict the app's master tag metadata to ETL-owned client tags."""
    allowed = set(ALLOWED_CLIENT_TAGS)
    updated = 0
    for snapshot in db.collection(TAGS_COLLECTION).stream():
        data = snapshot.to_dict() or {}
        tags = list(ALLOWED_CLIENT_TAGS)
        tag_colors = {
            tag: color
            for tag, color in (data.get("tagColors") or {}).items()
            if tag in allowed
        }
        if data.get("tags") != tags or data.get("tagColors", {}) != tag_colors:
            snapshot.reference.set(
                {
                    **data,
                    "tags": tags,
                    "tagColors": tag_colors,
                }
            )
            updated += 1
    return updated


def _confirm_production_only_client_removals(
    db: firestore.Client,
    temp_client_ids: set[str],
) -> None:
    """Require explicit approval before deleting app-created client records."""
    production_ids = {
        snapshot.id for snapshot in db.collection(PROD_CLIENTS_COLLECTION).stream()
    }
    production_only_ids = sorted(production_ids - temp_client_ids)
    print(f"Clients: {len(temp_client_ids - production_ids)} new, "
          f"{len(temp_client_ids & production_ids)} overwritten, {len(production_only_ids)} deleted.")
    if not production_only_ids:
        return

    print(
        f"⚠️ {len(production_only_ids)} production-only client document(s) are absent "
        "from the workbook-derived staging set."
    )
    print("First affected IDs:", ", ".join(production_only_ids[:25]))
    for attempt in range(3):
        response = input(
            f"Type {PRODUCTION_ONLY_DELETE_CONFIRMATION} to delete them during promotion "
            f"or press Enter to cancel (attempt {attempt + 1}/3): "
        ).strip()
        if response == PRODUCTION_ONLY_DELETE_CONFIRMATION:
            return
        if not response or response.lower() in {"no", "n", "cancel"}:
            break
        print("Confirmation did not match.")
    raise RuntimeError(
        "Promotion cancelled: production-only client removals were not confirmed."
    )


def _confirm_target() -> None:
    """Require explicit target confirmation, retrying simple typos."""
    print(f"Target Firebase project: {PROJECT_ID}")
    for attempt in range(3):
        response = input(
            f"Type {TARGET_CONFIRMATION} to promote into this project: "
        ).strip()
        if response == TARGET_CONFIRMATION:
            return
        if response.lower() in {"", "no", "n", "cancel"}:
            break
        print(
            f"Confirmation did not match {TARGET_CONFIRMATION!r}. "
            f"Try again ({attempt + 1}/3)."
        )
    raise RuntimeError(f"Promotion cancelled for target project {PROJECT_ID}.")


def _run() -> None:
    db = _init_firestore()

    temp_client_ids = {snap.id for snap in db.collection(TEMP_CLIENTS_COLLECTION).stream()}
    temp_referral_ids = {snap.id for snap in db.collection(TEMP_REFERRAL_COLLECTION).stream()}
    production_referrals = {snap.id for snap in db.collection(PROD_REFERRAL_COLLECTION).stream()}
    print("Planned production changes (matching records will lose app edits):")
    print(f"Referrals: {len(temp_referral_ids - production_referrals)} new, "
          f"{len(temp_referral_ids & production_referrals)} overwritten, "
          f"{len(production_referrals - temp_referral_ids)} deleted.")
    _confirm_production_only_client_removals(db, temp_client_ids)
    _confirm_target()

    # 1. Copy sandbox docs into production collections using the same IDs.
    print("🔁 Step 1/4: Copy sandbox docs into production collections...")
    _copy_collection(db, TEMP_CLIENTS_COLLECTION, PROD_CLIENTS_COLLECTION)
    _copy_collection(db, TEMP_REFERRAL_COLLECTION, PROD_REFERRAL_COLLECTION)
    print()

    # 2. Remove stale production docs after all replacement writes succeed.
    print("🧹 Step 2/4: Delete stale production docs (client-profile2, referral)...")
    _delete_docs_not_in_ids(db, PROD_CLIENTS_COLLECTION, temp_client_ids)
    _delete_docs_not_in_ids(db, PROD_REFERRAL_COLLECTION, temp_referral_ids)
    print()

    print("🧹 Step 3/4: Clean master client tags...")
    cleaned_tag_docs = _clean_master_tags(db)
    print(f"✅ Cleaned {cleaned_tag_docs} master tag document(s).")
    print()

    # 4. Optionally, clear sandbox collections so there is no confusion
    # between old and new.
    print("🧹 Step 4/4: Delete sandbox docs from temp-profile2 and temp-referral...")
    _delete_all_docs(db, TEMP_CLIENTS_COLLECTION)
    _delete_all_docs(db, TEMP_REFERRAL_COLLECTION)

    print("🎉 Promotion completed.")


def main() -> None:
    """Entry point with error logging to a per-step log file.

    Any unhandled exception during this promotion phase will be logged to
    ETL/error_logs/promote-temp-clients-and-referrals-errors.log before
    being re-raised.
    """

    logger.info("Starting promote_temp_clients_and_referrals ETL step.")
    try:
        _run()
        logger.info("Completed promote_temp_clients_and_referrals ETL step.")
    except Exception:
        logger.exception("Unhandled error during promote_temp_clients_and_referrals ETL step.")
        raise
    finally:
        try:
            if os.path.exists(_error_log_path) and os.path.getsize(_error_log_path) > 0:
                print(f"⚠️ Detailed warnings/errors for this step were written to {_error_log_path}.")
        except Exception:
            logger.debug("Unable to inspect promote-temp-clients-and-referrals error log.")


if __name__ == "__main__":
    main()
