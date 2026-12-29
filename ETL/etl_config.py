import os
from typing import Optional

import firebase_admin
from dotenv import load_dotenv
from firebase_admin import credentials, firestore


load_dotenv(os.path.join(os.path.dirname(__file__), "..", "my-app", ".env"))
PRODUCTION_PROJECT_ID = "food-for-all-dc-ffa"
PROJECT_ID = os.getenv("ETL_FIREBASE_PROJECT_ID", PRODUCTION_PROJECT_ID)
SERVICE_ACCOUNT_PATH: Optional[str] = (
    os.getenv("ETL_FIREBASE_SERVICE_ACCOUNT_PATH", "").strip() or None
)


def initialize_firebase(
    service_account_path: Optional[str] = SERVICE_ACCOUNT_PATH,
    *,
    verify_login: bool = False,
) -> firestore.Client:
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
            credentials.Certificate(service_account_path)
            if service_account_path
            else credentials.ApplicationDefault()
        )
        firebase_admin.initialize_app(credential, {"projectId": PROJECT_ID})
    if verify_login and not service_account_path:
        # Surface reauthentication errors before Firestore starts retrying RPCs.
        firebase_admin.get_app().credential.get_access_token()
    return firestore.client()
