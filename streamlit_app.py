"""Optional Streamlit frontend for the existing ArteryVision FastAPI service.

This is a thin client: authentication, records, model inference, and reports
remain owned by the existing FastAPI app. Configure ARTERY_API_URL to a backend
reachable from the Streamlit process; never put credentials in this source file.
"""
from __future__ import annotations

import os
from typing import Any

import requests
import streamlit as st

DEFAULT_API_URL = os.getenv("ARTERY_API_URL", "http://127.0.0.1:8082/api").rstrip("/")
REQUEST_TIMEOUT = (5, 120)

st.set_page_config(page_title="ArteryVision", page_icon="🫀", layout="wide")


def api_request(path: str, *, method: str = "GET", payload: dict | None = None, params: dict | None = None) -> Any:
    token = st.session_state.get("token")
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    response = requests.request(
        method,
        f"{st.session_state.api_url}{path}",
        headers=headers,
        json=payload,
        params=params,
        timeout=REQUEST_TIMEOUT,
    )
    if response.status_code >= 400:
        try:
            details = response.json().get("detail", response.text)
        except (ValueError, AttributeError):
            details = response.text
        raise RuntimeError(f"API returned HTTP {response.status_code}: {details}")
    if not response.content:
        return None
    return response.json()


def show_login() -> None:
    st.title("ArteryVision")
    st.caption("Streamlit frontend connected to the existing ArteryVision FastAPI service.")
    with st.form("login"):
        api_url = st.text_input("FastAPI base URL", value=st.session_state.get("api_url", DEFAULT_API_URL), help="This must be reachable from the machine running Streamlit.")
        email = st.text_input("Email")
        password = st.text_input("Password", type="password")
        submitted = st.form_submit_button("Sign in", type="primary")
    if submitted:
        st.session_state.api_url = api_url.rstrip("/")
        try:
            result = api_request("/auth/login", method="POST", payload={"email": email, "password": password})
            st.session_state.token = result["token"]
            st.session_state.user = result["user"]
            st.rerun()
        except Exception as exc:  # Display expected connection/auth failures in UI.
            st.error(str(exc))
    st.info("For remote hosting, configure ARTERY_API_URL to a secured, publicly reachable HTTPS API. Streamlit Community Cloud cannot reach a backend bound only to your computer's localhost.")


def load_dashboard() -> tuple[dict, list, dict]:
    return (
        api_request("/dashboard/summary"),
        api_request("/cases").get("cases", []),
        api_request("/model/status"),
    )


def page_dashboard(summary: dict, cases: list, model: dict) -> None:
    st.header("Clinical workspace overview")
    st.caption(f"Live SQLite and model-runtime data · {summary.get('generatedAt', 'timestamp not provided')}")
    counts = summary.get("cases", {})
    reports = summary.get("reports", {})
    cols = st.columns(4)
    for col, label, value in zip(cols, ("Patients", "Cases", "Pending analysis", "Completed"), (
        summary.get("patients"), counts.get("total"), counts.get("pending"), counts.get("completed")
    )):
        col.metric(label, value if value is not None else "Not reported")
    cols = st.columns(4)
    for col, label, value in zip(cols, ("Needs review", "Pending reports", "Approved reports", "Active appointments"), (
        counts.get("needs_review"), reports.get("pending_review"), reports.get("approved"), summary.get("activeAppointments")
    )):
        col.metric(label, value if value is not None else "Not reported")
    st.subheader("Model runtime")
    st.write({"segmentation_model": model.get("segmentation_model"),
              "deep_segmentation_loaded": model.get("deep_segmentation_loaded"),
              "cadica_detector_loaded": model.get("cadica_lesion_detector_loaded"),
              "status": model.get("status")})
    st.subheader("Recent real cases")
    if cases:
        st.dataframe([{key: case.get(key) for key in ("id", "patientId", "scanDate", "modality", "anatomicalRegion", "status", "modelVersion")} for case in cases[:20]], use_container_width=True, hide_index=True)
    else:
        st.info("The API returned no case records.")


def page_model_comparison() -> None:
    st.header("U-Net / U-Net++ held-out comparison")
    st.caption("Runs the existing saved checkpoints on one manifest-listed held-out test scan. It does not train or replace models.")
    gallery = api_request("/model/segmentation-gallery", params={"split": "test", "offset": 0, "limit": 12})
    samples = gallery.get("samples", [])
    if not samples:
        st.warning(gallery.get("message", "No held-out image/mask pairs are available."))
        return
    by_id = {sample["caseId"]: sample for sample in samples}
    case_id = st.selectbox("Held-out sample", list(by_id), format_func=lambda key: f"{key} · {by_id[key].get('split', 'test')}")
    if st.button("Compare saved checkpoints", type="primary"):
        with st.spinner("Running both saved segmentation models on the selected held-out case…"):
            result = api_request(f"/models/segmentation-ensemble/{case_id}")
        st.session_state.ensemble_result = result
    result = st.session_state.get("ensemble_result")
    if not result or result.get("caseId") != case_id:
        st.info("Select a case and run the paired comparison to calculate actual checkpoint outputs.")
        return
    st.caption(f"Case {result['caseId']} · {result['split']} split · {result.get('inferenceSeconds')} seconds")
    metrics = result.get("metricsAgainstReference", {})
    st.dataframe([{"model": name, **{key: value for key, value in values.items() if key != "confusion"}, **values.get("confusion", {})} for name, values in metrics.items()], use_container_width=True, hide_index=True)
    image_sources = [("Original", result["images"].get("original")), ("Reference mask", result["images"].get("groundTruth"))]
    image_sources += [(name, source) for name, source in result["images"].get("predictions", {}).items()]
    image_sources += [(f"{name} vs reference (TP/FP/FN)", source) for name, source in result["images"].get("overlays", {}).items()]
    image_sources.append(("U-Net vs U-Net++ binary disagreement", result["disagreement"].get("visualization")))
    cols = st.columns(3)
    for index, (label, source) in enumerate(image_sources):
        if source:
            with cols[index % len(cols)]:
                st.image(source, caption=label, use_container_width=True)
    disagreement = result.get("disagreement", {})
    st.warning(f"{result.get('notice', '')} Disagreement: {disagreement.get('pixels', 'not reported')} / {disagreement.get('totalPixels', 'not reported')} pixels ({disagreement.get('fraction', 'not reported')}); not calibrated uncertainty.")


def page_cases(cases: list) -> None:
    st.header("Case registry")
    query = st.text_input("Filter by case ID, patient key, modality, or anatomy")
    filtered = [item for item in cases if query.lower() in " ".join(str(item.get(key) or "") for key in ("id", "patientId", "modality", "anatomicalRegion")).lower()]
    st.dataframe([{key: case.get(key) for key in ("id", "patientId", "scanDate", "modality", "anatomicalRegion", "status", "modelVersion")} for case in filtered], use_container_width=True, hide_index=True)


def main() -> None:
    st.sidebar.title("ArteryVision")
    st.sidebar.caption("Optional Streamlit client · existing FastAPI backend")
    if not st.session_state.get("token"):
        show_login()
        return
    user = st.session_state.get("user", {})
    st.sidebar.write(f"Signed in: {user.get('name', user.get('email', 'clinician'))} · {user.get('role', 'role not reported')}")
    if st.sidebar.button("Sign out"):
        st.session_state.clear()
        st.rerun()
    if str(user.get("role", "")).lower() == "patient":
        try:
            timeline = api_request("/patient/timeline")
            st.header("My health timeline")
            st.caption(timeline.get("notice", "Only approved reports and your appointments are shown."))
            st.dataframe(timeline.get("events", []), use_container_width=True, hide_index=True)
        except Exception as exc:
            st.error(str(exc))
        return

    try:
        summary, cases, model = load_dashboard()
    except Exception as exc:
        st.error(f"Could not load ArteryVision data: {exc}")
        return
    page = st.sidebar.radio("Workspace", ("Dashboard", "Cases", "Model comparison", "DICOM/PACS readiness", "Model monitoring"))
    try:
        if page == "Dashboard":
            page_dashboard(summary, cases, model)
        elif page == "Cases":
            page_cases(cases)
        elif page == "Model comparison":
            page_model_comparison()
        elif page == "DICOM/PACS readiness":
            st.header("DICOM and PACS readiness")
            st.json(api_request("/imaging/advanced-summary"))
            st.json(api_request("/pacs/status"))
        elif page == "Model monitoring":
            st.header("Model and database monitoring")
            st.json(api_request("/models/monitoring"))
    except Exception as exc:
        st.error(str(exc))


if __name__ == "__main__":
    main()
