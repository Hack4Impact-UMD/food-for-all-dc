"""Fill missing sandbox referral contacts without deleting referrals or client links.

Keep the historical command name for existing ETL operators.
"""

from etl_config import initialize_firebase


def missing_contact_fields(data: dict) -> dict[str, str]:
    return {
        field: placeholder
        for field, placeholder in (("phone", "NO PHONE"), ("email", "NO EMAIL"))
        if str(data.get(field) or "").strip().lower() in {"", "nan", "<na>"}
    }


def main() -> None:
    db = initialize_firebase()
    updated = 0
    for snapshot in db.collection("temp-referral").stream():
        changes = missing_contact_fields(snapshot.to_dict())
        if changes:
            snapshot.reference.update(changes)
            updated += 1
    print(f"Filled missing contact fields on {updated} sandbox referrals.")


if __name__ == "__main__":
    main()
