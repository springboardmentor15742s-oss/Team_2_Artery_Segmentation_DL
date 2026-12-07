import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Activity, Calculator, CheckCircle2, Info, Save } from 'lucide-react';
import { caseScanUrl, createQcaMeasurement, getCases, getQcaMeasurementHistory, reviewQcaMeasurement } from '../services/api';

export default function QcaWorkbench() {
  const [searchParams] = useSearchParams();
  const [cases, setCases] = useState([]);
  const [caseId, setCaseId] = useState('');
  const [history, setHistory] = useState([]);
  const [reference, setReference] = useState('');
  const [minimum, setMinimum] = useState('');
  const [unit, setUnit] = useState('px');
  const [calibrationNote, setCalibrationNote] = useState('');
  const [comment, setComment] = useState('');
  const [reviewComment, setReviewComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => { getCases().then(result => { const items = result.cases || []; setCases(items); const requested=searchParams.get('caseId'); setCaseId(items.some(item=>item.id===requested)?requested:(items[0]?.id||'')); }).catch(e => setError(e.message)); }, [searchParams]);
  useEffect(() => { if (caseId) getQcaMeasurementHistory(caseId).then(result => setHistory(result.measurements || [])).catch(e => setError(e.message)); else setHistory([]); }, [caseId]);
  const selected = cases.find(item => item.id === caseId);
  const value = (reference && minimum && Number(reference) > 0 && Number(minimum) <= Number(reference))
    ? (100 * (Number(reference) - Number(minimum)) / Number(reference)) : null;
  const save = async event => {
    event.preventDefault(); setError(''); setMessage('');
    if (value == null) { setError('Enter a positive reference diameter and a minimum diameter no larger than the reference.'); return; }
    if (unit === 'mm' && !calibrationNote.trim()) { setError('A calibration source is required before recording millimetres.'); return; }
    setBusy(true);
    try {
      const record = await createQcaMeasurement(caseId, { referenceVesselDiameter: Number(reference), minimumLumenDiameter: Number(minimum), unit, calibrationNote, comment });
      setHistory(current => [record, ...current]); setMessage(`Measurement ${record.id} saved at ${record.diameterStenosisPercent}% diameter difference.`);
      setReference(''); setMinimum(''); setComment('');
    } catch (e) { setError(e.message || 'Could not save QCA measurement.'); }
    finally { setBusy(false); }
  };
  const statusLabel = useMemo(() => unit === 'mm' ? 'operator-calibrated input (calibration note required)' : 'uncalibrated pixel input', [unit]);
  const review = async (item, decision) => { setError(''); setMessage(''); try { const updated=await reviewQcaMeasurement(caseId,item.id,{referenceVesselDiameter:item.referenceVesselDiameter,minimumLumenDiameter:item.minimumLumenDiameter,unit:item.unit,calibrationNote:item.calibrationNote||'',comment:reviewComment||item.comment||'',status:decision}); setHistory(rows=>rows.map(row=>row.id===updated.id?updated:row)); setMessage(`Measurement ${item.id} ${decision}.`); setReviewComment(''); } catch(e) { setError(e.message||'Could not save QCA review.'); } };

  return <main className="mx-auto max-w-6xl space-y-5">
    <header><p className="text-xs font-bold uppercase tracking-widest text-sky-800">Advanced quantitative coronary review</p><h1 className="mt-1 text-2xl font-bold text-slate-900">QCA measurement workbench</h1><p className="mt-1 max-w-3xl text-sm text-slate-600">Record operator measurements against an existing case. This page does not infer vessel diameters from image pixels; physical calibration and clinical interpretation remain the reviewer’s responsibility.</p></header>
    {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}{message && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{message}</p>}
    <section className="grid gap-5 lg:grid-cols-[.85fr_1.15fr]">
      <form onSubmit={save} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="flex items-center gap-2 font-bold text-slate-900"><Calculator size={18} className="text-sky-800"/>Record clinician measurement</h2>
        <label className="block text-xs font-semibold text-slate-700">Existing case<select value={caseId} onChange={e => setCaseId(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm">{cases.map(item => <option key={item.id} value={item.id}>{item.id} · {item.patientId} · {item.scanDate || 'date not recorded'}</option>)}</select></label>
        <div className="grid gap-3 sm:grid-cols-2"><label className="text-xs font-semibold text-slate-700">Reference vessel diameter<input required min="0.0001" step="any" type="number" value={reference} onChange={e => setReference(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"/></label><label className="text-xs font-semibold text-slate-700">Minimum lumen diameter<input required min="0" step="any" type="number" value={minimum} onChange={e => setMinimum(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"/></label></div>
        <label className="block text-xs font-semibold text-slate-700">Units<select value={unit} onChange={e => setUnit(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"><option value="px">Pixels (uncalibrated)</option><option value="mm">Millimetres (calibration note required)</option></select></label>
        {unit === 'mm' && <label className="block text-xs font-semibold text-slate-700">Calibration provenance<input required maxLength={500} value={calibrationNote} onChange={e => setCalibrationNote(e.target.value)} placeholder="Calibration object / DICOM spacing / operator method" className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"/></label>}
        <p className="rounded-lg border border-sky-100 bg-sky-50 p-3 text-xs text-sky-950">New entries are saved as drafts. A separate reviewer must approve or reject them after checking the source image.</p>
        <label className="block text-xs font-semibold text-slate-700">Comment<textarea maxLength={2000} value={comment} onChange={e => setComment(e.target.value)} rows={3} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"/></label>
        <div className="rounded-lg bg-sky-50 p-3"><p className="text-[10px] font-semibold uppercase text-sky-900">Calculated from entered values only</p><p className="mt-1 text-2xl font-bold text-slate-900">{value == null ? '—' : `${value.toFixed(2)}%`}</p><p className="text-[10px] text-slate-600">((reference − minimum) / reference) × 100 · {statusLabel}</p></div>
        <button disabled={busy || !caseId} className="inline-flex items-center gap-2 rounded-lg bg-sky-800 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"><Save size={16}/>{busy ? 'Saving…' : 'Save measurement with audit event'}</button>
      </form>
      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"><div><h2 className="font-bold text-slate-900">Selected case and recorded measurement history</h2><p className="mt-1 text-xs text-slate-600">{selected ? `${selected.id} · patient key ${selected.patientId} · ${selected.modality} · ${selected.anatomicalRegion}` : 'No case selected'}</p></div>
        {selected && <div className="rounded-lg border border-slate-200 bg-slate-950 p-2"><img src={caseScanUrl(selected.id)} alt={`Existing scan ${selected.id}`} className="max-h-[360px] w-full object-contain" onError={event=>{event.currentTarget.hidden=true;event.currentTarget.nextElementSibling.hidden=false}}/><p hidden className="p-5 text-center text-xs text-slate-300">No source image is locally accessible for this case.</p><p className="p-2 text-[10px] text-slate-300">Original scan preview ? measurements below are reviewer-entered.</p></div>}
        {history.length ? <div className="space-y-2">{history.map(item => <article key={item.id} className="rounded-lg border border-slate-200 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><b className="font-mono text-xs">{item.id}</b><span className={`rounded-full px-2 py-1 text-[10px] capitalize ${item.status==='approved'?'bg-emerald-50 text-emerald-800':item.status==='rejected'?'bg-rose-50 text-rose-800':'bg-amber-50 text-amber-800'}`}>{item.status}</span></div><p className="mt-2 text-sm font-semibold">Reference {item.referenceVesselDiameter} {item.unit} ? Minimum {item.minimumLumenDiameter} {item.unit}</p><p className="mt-1 text-xs text-slate-700">Diameter difference {item.diameterStenosisPercent}% · {item.calibrated ? 'Independently calibrated' : item.calibrationRecorded ? 'Calibration note recorded; not independently verified' : 'uncalibrated pixels'}</p><p className="mt-1 text-[10px] text-slate-500">Entered by {item.author} ? {new Date(item.createdAt).toLocaleString()} ? {item.calibrationNote || 'No calibration note'} · {item.comment}</p>{item.status==='draft'&&<div className="mt-3 flex flex-wrap gap-2"><input aria-label="Reviewer comment" value={reviewComment} onChange={e=>setReviewComment(e.target.value)} placeholder="Reviewer comment (optional)" className="min-w-48 flex-1 rounded border border-slate-300 px-2 py-1.5 text-xs"/><button type="button" onClick={()=>review(item,'approved')} className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-1.5 text-xs font-semibold text-white"><CheckCircle2 size={13}/>Approve</button><button type="button" onClick={()=>review(item,'rejected')} className="rounded border border-rose-300 px-2.5 py-1.5 text-xs font-semibold text-rose-800">Reject</button></div>}{item.reviewer&&<p className="mt-2 text-[10px] text-slate-600">Reviewed by {item.reviewer} ? {item.reviewedAt?new Date(item.reviewedAt).toLocaleString():'time unavailable'}</p>}</article>)}</div> : <p className="rounded-lg border border-dashed border-slate-300 p-5 text-sm text-slate-500">No manual QCA entries are saved for this case.</p>}
        <p className="flex gap-2 rounded-lg bg-amber-50 p-3 text-xs leading-relaxed text-amber-950"><Info size={16} className="shrink-0"/>This is a review record, not model output. Pixel measurements are not physical diameters. An operator-provided calibration note does not itself establish clinical validation.</p>
      </section>
    </section>
  </main>;
}
