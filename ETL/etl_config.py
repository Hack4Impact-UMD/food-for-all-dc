import os
from typing import Optional

import firebase_admin
from firebase_admin import credentials, firestore


PROJECT_ID = os.getenv("ETL_FIREBASE_PROJECT_ID", "food-for-all-dc-ffa")
SERVICE_ACCOUNT_PATH: Optional[str] = (
    os.getenv("ETL_FIREBASE_SERVICE_ACCOUNT_PATH", "").strip() or None
)


def initialize_firebase() -> firestore.Client:
    """Initialize Firestore for the configured ETL target."""
    if firebase_admin._apps:
        existing_project = firebase_admin.get_app().project_id
        if existing_project and existing_project != PROJECT_ID:
            raise RuntimeError(
                f"Firebase is already initialized for {existing_project}, "
                f"but the ETL target is {PROJECT_ID}."
            )
    else:
        credential = (
            credentials.Certificate(SERVICE_ACCOUNT_PATH)
            if SERVICE_ACCOUNT_PATH
            else credentials.ApplicationDefault()
        )
        firebase_admin.initialize_app(credential, {"projectId": PROJECT_ID})
    return firestore.client()
