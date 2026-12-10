"""Optional Streamlit client for the existing ArteryVision FastAPI service.

Authentication, cases, model inference and reports remain owned by FastAPI.
For Streamlit Community Cloud, define ARTERY_API_URL in App settings > Secrets
as the public HTTPS origin plus `/api`; localhost refers to the Streamlit host.
"""
from __future__ import annotations

import os
from typing import Any

import requests
import streamlit as st
from streamlit.errors import StreamlitSecretNotFoundError

DEFAULT_API_URL = "http://127.0.0.1:8000/api"
REQUEST_TIMEOUT = (5, 120)

st.set_page_config(page_title="ArteryVision", page_icon="🫀", layout="wide")


def configured_api_url() -> tuple[str, str | None]:
    try:
        configured = st.secrets.get("ARTERY_API_URL", "")
    except StreamlitSecretNotFoundError:
        configured = ""
    configured = configured or os.getenv("ARTERY_API_URL", "")
    if configured:
        return str(configured).rstrip("/"), None
    return DEFAULT_API_URL, None


API_URL, _ = configured_api_url()


def api_request(
    path: str,
    *,
    method: str = "GET",
    payload: dict | None = None,
    params: dict | None = None,
    files: dict | None = None,
) -> Any:
    token = st.session_state.get("token")
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    try:
        response = requests.request(
            method,
            f"{st.session_state.api_url}{path}",
            headers=headers,
            json=payload,
            params=params,
            files=files,
            timeout=REQUEST_TIMEOUT,
        )
    except requests.RequestException as exc:
        raise RuntimeError(
            "Cannot reach the FastAPI backend. For Streamlit Cloud, configure ARTERY_API_URL "
            "to a public HTTPS API host reachable from Streamlit Cloud; a private PC localhost URL will fail. "
            f"Connection detail: {exc}"
        ) from exc
    if response.status_code >= 400:
        try:
            details = response.json().get("detail", response.text)
        except (ValueError, AttributeError):
            details = response.text
        raise RuntimeError(f"API returned HTTP {response.status_code}: {details}")
    if not response.content:
        return None
    try:
        return response.json()
    except ValueError as exc:
        raise RuntimeError(f"API returned non-JSON content for {path}.") from exc


def show_connection_panel() -> bool:
    st.caption(f"FastAPI endpoint: `{st.session_state.api_url}`")
    try:
        response = requests.get(f"{st.session_state.api_url}/health", timeout=(5, 15))
        response.raise_for_status()
        health = response.json()
        st.success(f"FastAPI connected · {health.get('service', 'service')} · {health.get('status', 'status unavailable')}")
        return True
    except requests.RequestException as exc:
        st.error(f"FastAPI is unreachable from Streamlit: {exc}")
        st.info(
            "For local use, start FastAPI on port 8000. For Streamlit Community Cloud, set "
            "`ARTERY_API_URL` in app Secrets to the public HTTPS API base URL ending in `/api`. "
            "A localhost URL on Streamlit Cloud points to its own server, not your PC."
        )
        return False
    except ValueError:
        st.error("FastAPI health endpoint did not return JSON. Check ARTERY_API_URL and the reverse-proxy configuration.")
        return False


def show_login() -> None:
    st.title("ArteryVision")
    st.caption("Streamlit client · authenticated FastAPI backend")
    connected = show_connection_panel()
    if not connected:
        return
    with st.form("login"):
        email = st.text_input("Email")
        password = st.text_input("Password", type="password")
        submitted = st.form_submit_button("Sign in", type="primary")
    if submitted:
        try:
            result = api_request("/auth/login", method="POST", payload={"email": email, "password": password})
            st.session_state.token = result["token"]
            st.session_state.user = result["user"]
            st.rerun()
        except RuntimeError as exc:
            st.error(str(exc))


def page_dashboard() -> None:
    st.header("Workspace dashboard")
    cases = api_request("/cases").get("cases", [])
    model = api_request("/model/status")
    statuses = [str(case.get("status", "")).lower() for case in cases]
    metrics = st.columns(4)
    metrics[0].metric("Patients", len({case.get("patientId") for case in cases if case.get("patientId")}))
    metrics[1].metric("Cases", len(cases))
    metrics[2].metric("Pending cases", sum(status in {"pending", "pending analysis"} for status in statuses))
    metrics[3].metric("Completed cases", sum(status in {"completed", "complete"} for status in statuses))
    st.subheader("Model runtime")
    st.write({
        "status": model.get("status"),
        "segmentation_model": model.get("segmentation_model"),
        "deep_segmentation_loaded": model.get("deep_segmentation_loaded"),
        "cadica_detector_loaded": model.get("cadica_lesion_detector_loaded"),
    })
    st.subheader("Recent cases")
    if cases:
        st.dataframe(
            [{key: case.get(key) for key in ("id", "patientId", "scanDate", "modality", "anatomicalRegion", "status", "modelVersion")} for case in cases[:20]],
            hide_index=True,
            alt="Most recent cases in the current hospital",
        )
    else:
        st.info("The API returned no cases for this hospital.")


def page_model_comparison() -> None:
    st.header("Segmentation comparison")
    st.caption("Shows the backend's saved comparison report. Refreshing starts the existing background evaluation.")
    if st.button("Recompute comparison report", type="primary"):
        result = api_request("/model/segmentation-comparison", method="POST")
        st.success(result.get("message", "Comparison evaluation started."))
    reports = api_request("/model/reports")
    report = reports.get("segmentation_comparison")
    if report:
        st.json(report)
    else:
        st.info("No comparison report is available yet. Start the evaluation above, then refresh this page.")


def page_cases() -> None:
    st.header("Case registry")
    cases = api_request("/cases").get("cases", [])
    query = st.text_input("Filter by case ID, patient key, modality, or anatomy")
    filtered = [item for item in cases if query.lower() in " ".join(str(item.get(key) or "") for key in ("id", "patientId", "modality", "anatomicalRegion")).lower()]
    st.dataframe(
        [{key: case.get(key) for key in ("id", "patientId", "scanDate", "modality", "anatomicalRegion", "status", "modelVersion")} for case in filtered],
        hide_index=True,
        alt="Cases visible to the signed-in clinician",
    )
    with st.form("create_case"):
        st.subheader("Create a case")
        patient_id = st.text_input("Patient ID")
        age = st.number_input("Patient age", min_value=1, max_value=120, value=55)
        gender = st.selectbox("Gender", ("Not Specified", "Female", "Male", "Other"))
        modality = st.selectbox("Modality", ("X-ray angiogram", "DICOM", "CT Angiography", "MRI"))
        anatomical_region = st.selectbox("Anatomical region", ("Coronary Arteries", "Left Anterior Descending", "Left Circumflex", "Right Coronary Artery"))
        clinical_notes = st.text_area("Clinical notes")
        create = st.form_submit_button("Create case")
    if create:
        result = api_request(
            "/cases",
            method="POST",
            payload={
                "patientId": patient_id,
                "age": int(age),
                "gender": gender,
                "modality": modality,
                "anatomicalRegion": anatomical_region,
                "clinicalNotes": clinical_notes,
            },
        )
        st.success(f"Created case {result.get('id')}.")
        st.rerun()

    if not cases:
        return
    case_id = st.selectbox("Case to review", [case["id"] for case in cases], key="case_workflow")
    uploaded_file = st.file_uploader(
        "Upload a scan",
        type=["dcm", "nii", "png", "jpg", "jpeg", "mp4", "avi", "mov"],
    )
    if uploaded_file and st.button("Upload scan", key="upload_case_scan"):
        result = api_request(
            f"/cases/{case_id}/upload",
            method="POST",
            files={"file": (uploaded_file.name, uploaded_file.getvalue(), uploaded_file.type or "application/octet-stream")},
        )
        st.success(result.get("message", "Scan uploaded."))
    if st.button("Run analysis", type="primary", key="analyze_case"):
        result = api_request(f"/cases/{case_id}/analyze", method="POST")
        st.success(f"Analysis completed for case {result.get('caseId')}.")
        st.json({key: value for key, value in result.get("analysis", {}).items() if key not in {"visualizations", "mask", "overlay"}})


def page_reports(patient: bool = False) -> None:
    st.header("My reports" if patient else "Reports")
    reports = api_request("/patient/reports" if patient else "/reports")
    st.dataframe(
        [{
            "id": report.get("id"),
            "caseId": report.get("caseId"),
            "patientId": report.get("patientId"),
            "date": report.get("date"),
            "modality": report.get("modality"),
            "region": report.get("region"),
            "status": report.get("status", "Approved" if patient else None),
            "severity": report.get("severity"),
            "narrowing": report.get("narrowing_percentage", report.get("narrowingPercentage")),
        } for report in reports],
        hide_index=True,
        alt="Reports available to the signed-in account",
    )
    if not reports:
        st.info("No reports are available.")


def page_pacs() -> None:
    st.header("DICOM and PACS")
    status = api_request("/pacs/status")
    st.write(status.get("message", "PACS status returned."))
    st.json(status)
    if not status.get("configured"):
        st.info(f"Configure the backend variables with prefix `{status.get('requiredEnvironmentPrefix', 'ARTERY_PACS_HOSP_DEFAULT')}` before searching.")
        return

    with st.form("pacs_search"):
        patient_id = st.text_input("Patient ID filter")
        limit = st.number_input("Maximum studies", min_value=1, max_value=100, value=50)
        submitted = st.form_submit_button("Search studies", type="primary")
    if submitted:
        result = api_request("/pacs/studies", method="POST", payload={"patientId": patient_id, "limit": int(limit)})
        st.session_state.pacs_studies = result.get("studies", [])
    studies = st.session_state.get("pacs_studies", [])
    if not studies:
        st.info("No studies to display. Search the configured DICOMweb endpoint.")
        return

    st.dataframe(studies, hide_index=True, alt="Studies returned by the configured DICOMweb PACS")
    for study in studies:
        uid = study.get("studyInstanceUID")
        if uid and st.button(f"Import study {uid}", key=f"import_pacs_{uid}"):
            result = api_request("/pacs/import", method="POST", payload={"studyInstanceUID": uid})
            st.success(f"Study imported as case {result.get('caseId', 'created')}.")


def page_hospital_management() -> None:
    st.header("Hospital management")
    access = api_request("/enterprise/access")
    if not access.get("canManageHospitals"):
        st.error("Hospital administration is restricted to enterprise administrators.")
        return
    hospitals = api_request("/enterprise/hospitals")
    if hospitals:
        st.dataframe(hospitals, hide_index=True, alt="Hospitals and tenant record counts")
    else:
        st.info("No hospital tenants are available.")

    with st.form("create_hospital"):
        name = st.text_input("Hospital name")
        address = st.text_input("Hospital address")
        create = st.form_submit_button("Create hospital")
    if create:
        result = api_request("/enterprise/hospitals", method="POST", payload={"name": name, "address": address})
        st.success(f"Created {result.get('name')} ({result.get('id')}). Refresh the page to manage it.")
        st.rerun()

    if not hospitals:
        return
    hospital_id = st.selectbox("Hospital", [hospital["id"] for hospital in hospitals], format_func=lambda value: next((f"{item['name']} ({item['id']})" for item in hospitals if item["id"] == value), value))
    members = api_request(f"/enterprise/hospitals/{hospital_id}/members")
    st.subheader("Members")
    st.dataframe(members, hide_index=True, alt="Members of the selected hospital")

    with st.form("create_hospital_invite"):
        role = st.selectbox("Invitation role", ("Patient", "Doctor", "Radiologist / Clinician", "Medical Researcher", "Data Scientist / ML Engineer"))
        expires_in_days = st.number_input("Invitation validity in days", min_value=1, max_value=30, value=7)
        invite = st.form_submit_button("Create invitation")
    if invite:
        result = api_request(
            f"/enterprise/hospitals/{hospital_id}/invites",
            method="POST",
            payload={"role": role, "expiresInDays": int(expires_in_days)},
        )
        st.session_state.new_hospital_invite = result
    invite_result = st.session_state.get("new_hospital_invite")
    if invite_result and invite_result.get("hospitalId") == hospital_id:
        st.warning(invite_result.get("warning", "Copy this invitation code and share it securely."))
        st.code(invite_result.get("inviteCode", ""))
    st.subheader("Invitations")
    invitations = api_request(f"/enterprise/hospitals/{hospital_id}/invites")
    st.dataframe(invitations, hide_index=True, alt="Invitations issued for the selected hospital")


def page_security(include_audit: bool) -> None:
    st.header("Security and audit")
    st.caption("Local/demo security controls; this is not a compliance certification.")
    st.subheader("Security status")
    st.json(api_request("/security/status"))
    st.subheader("Active sessions")
    sessions = api_request("/security/sessions")
    st.dataframe(sessions, hide_index=True, alt="Login sessions for the signed-in account")
    if st.button("Revoke other sessions", type="primary"):
        result = api_request("/security/sessions/revoke-others", method="POST")
        st.success(f"Revoked {result.get('revoked', 0)} other session(s).")
    if include_audit:
        st.subheader("Hospital audit events")
        events = api_request("/security/audit", params={"limit": 100})
        st.dataframe(events, hide_index=True, alt="Recent audit events in the current hospital")


def page_model_monitoring() -> None:
    st.header("Model monitoring")
    st.subheader("Runtime status")
    st.json(api_request("/model/status"))
    registry = api_request("/model/registry")
    st.subheader("Model registry")
    st.caption(registry.get("note", "Artifact availability does not imply clinical validation."))
    st.dataframe(registry.get("models", []), hide_index=True, alt="Model artifact availability and runtime load state")


def page_operations() -> None:
    st.header("Deployment and operations")
    st.caption("This page checks the connected API; it does not deploy or scale infrastructure.")
    health = api_request("/health")
    st.success(f"API status: {health.get('status', 'unknown')}")
    st.json(health)
    st.info("The FastAPI service, database, uploads, and backups must be hosted separately from Streamlit. The current SQLite setup is intended for a single API instance.")


def main() -> None:
    st.sidebar.title("ArteryVision")
    st.sidebar.caption("Authenticated Streamlit client")
    st.session_state.api_url = API_URL
    logout_error = st.session_state.pop("logout_error", None)
    if logout_error:
        st.error(logout_error)
    if not st.session_state.get("token"):
        show_login()
        return
    user = st.session_state.get("user", {})
    st.sidebar.write(f"Signed in: {user.get('name', user.get('email', 'clinician'))} · {user.get('role', 'role not reported')}")
    if st.sidebar.button("Sign out"):
        logout_error = None
        try:
            api_request("/auth/logout", method="POST")
        except RuntimeError as exc:
            logout_error = f"Could not notify the API to revoke this session: {exc}"
        st.session_state.clear()
        if logout_error:
            st.session_state.logout_error = logout_error
        st.rerun()
    is_patient = str(user.get("role", "")).lower() == "patient"
    try:
        if is_patient:
            page = st.sidebar.radio("Workspace", ("My reports", "Security"))
        else:
            access = api_request("/enterprise/access")
            pages = ["Dashboard", "Cases", "Reports", "Model comparison", "DICOM/PACS", "Model monitoring", "Security and audit", "Deployment and operations"]
            if access.get("canManageHospitals"):
                pages.insert(6, "Hospital management")
            page = st.sidebar.radio("Workspace", pages)
        if page == "Dashboard":
            page_dashboard()
        elif page == "Cases":
            page_cases()
        elif page in ("Reports", "My reports"):
            page_reports(patient=is_patient)
        elif page == "Model comparison":
            page_model_comparison()
        elif page == "DICOM/PACS":
            page_pacs()
        elif page == "Hospital management":
            page_hospital_management()
        elif page in ("Security", "Security and audit"):
            page_security(include_audit=not is_patient)
        elif page == "Model monitoring":
            page_model_monitoring()
        elif page == "Deployment and operations":
            page_operations()
    except RuntimeError as exc:
        st.error(str(exc))


if __name__ == "__main__":
    main()
