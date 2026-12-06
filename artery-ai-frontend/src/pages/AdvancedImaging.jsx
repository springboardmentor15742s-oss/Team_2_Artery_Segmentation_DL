import React, { useEffect, useState } from 'react';
import { Activity, Boxes, ClipboardList, Database, FileSearch, HeartPulse, Layers3, Network, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { getAdvancedImagingSummary } from '../services/api';

const cards = [
  { to: '/visualization-3d', title: '3D vessel visualization', icon: Boxes, text: 'Inspect the real segmentation as a rotatable illustrative extrusion. It is not a volumetric reconstruction.' },
  { to: '/qca', title: 'Quantitative coronary review', icon: Activity, text: 'Record clinician-entered reference and minimum lumen diameters; calibrated millimetres require a calibration note.' },
  { to: '/imaging-comparison', title: 'Multi-view and examination comparison', icon: Layers3, text: 'Compare existing cases side by side. Patient grouping does not establish vessel correspondence.' },
  { to: '/clinical-decision-support', title: 'Clinical decision-support review', icon: HeartPulse, text: 'Review the saved analysis, quality, candidates, provenance, and limitations without an automated diagnosis.' },
  { to: '/explainability', title: 'Explainability and uncertainty', icon: FileSearch, text: 'View available Grad-CAM/segmentation outputs and whether calibrated per-scan confidence exists.' },
  { to: '/patient-timeline', title: 'Patient health timeline', icon: ClipboardList, text: 'Patients see only their approved reports and own appointments.' },
  { to: '/dicom-pacs', title: 'DICOM and PACS readiness', icon: Database, text: 'Inspect local DICOM support and configured PACS status; no hospital server is assumed.' },
  { to: '/model-monitoring', title: 'Model and system monitoring', icon: Network, text: 'Inspect live local model status, database counts, saved evaluation dates, and audit events.' },
];

export default function AdvancedImaging() {
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    getAdvancedImagingSummary()
      .then(setSummary)
      .catch(cause => setError(cause.message || 'Could not load the local imaging capability inventory.'));
  }, []);
  const studies = summary?.studies || {};
  return <main className="mx-auto max-w-7xl space-y-6">
    <header className="rounded-2xl bg-gradient-to-r from-slate-950 via-slate-900 to-sky-950 p-6 text-white sm:p-8"><p className="text-xs font-bold uppercase tracking-widest text-sky-300">ArteryVision · workspace extensions</p><h1 className="mt-2 text-3xl font-bold">Advanced imaging and clinical workflow</h1><p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-300">New workspaces reuse the current cases, authenticated API, model artifacts and approved-report workflows. Capability status is based on local inputs, not fabricated studies or predictions.</p></header>
    {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[
      ['Registered cases', summary?.studies?.uploadedCasesWithFileMetadata ?? '—'],
      ['Patients with multiple scans', studies.patientsWithMultipleScans ?? '—'],
      ['Local DICOM cases', studies.localDicomCases ?? '—'],
      ['3D volume inputs', studies.threeDimensionalVolumeInputs ?? '—'],
    ].map(([label, value]) => <article key={label} className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-[10px] font-semibold uppercase text-slate-500">{label}</p><p className="mt-1 text-2xl font-bold text-slate-900">{value}</p></article>)}</section>
    <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{cards.map(({ to, title, icon: Icon, text }) => <Link key={to} to={to} className="group rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-sky-300 hover:shadow-md"><span className="inline-flex rounded-xl bg-sky-50 p-3 text-sky-800"><Icon size={21}/></span><h2 className="mt-4 font-bold text-slate-900 group-hover:text-sky-800">{title}</h2><p className="mt-2 text-sm leading-relaxed text-slate-600">{text}</p><span className="mt-4 inline-block text-xs font-bold text-sky-800">Open workspace →</span></Link>)}</section>
    <section className="rounded-xl border border-amber-200 bg-amber-50 p-4"><h2 className="flex items-center gap-2 text-sm font-bold text-amber-950"><ShieldCheck size={17}/>Current data and deployment limits</h2><ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-amber-950"><li>Current benchmark contains 2D scans and reference masks, not a spatially calibrated coronary volume.</li><li>Cross-view vessel matching, treatment outcomes, calibrated confidence and population drift have no validated data source configured.</li><li>Local single-file DICOM parsing is available; PACS networking requires an administrator-configured server and approved credentials.</li><li>PACS endpoint: {summary?.capabilities?.pacsConnection || 'status not reported'}.</li></ul></section>
  </main>;
}
