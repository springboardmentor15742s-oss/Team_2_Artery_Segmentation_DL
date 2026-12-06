import React, { useEffect, useState } from 'react';
import { ArrowLeftRight, CalendarDays, CircleAlert, Image as ImageIcon, Search } from 'lucide-react';
import { caseScanUrl, getCases, getImageComparison, getMultiViewCases } from '../services/api';

export default function ImagingComparison() {
  const treatmentMode = window.location.pathname === '/treatment-comparison';
  const [cases, setCases] = useState([]);
  const [groups, setGroups] = useState([]);
  const [selected, setSelected] = useState([]);
  const [comparison, setComparison] = useState(null);
  const [zoom, setZoom] = useState(100);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    Promise.all([getCases(), getMultiViewCases()]).then(([result, multi]) => {
      const available = result.cases || [];
      setCases(available);
      setGroups(multi.groups || []);
      setSelected(available.slice(0, 2).map(item => item.id));
    }).catch(cause => setError(cause.message || 'Could not load existing cases.')).finally(() => setLoading(false));
  }, []);
  const filtered = cases.filter(item => `${item.id} ${item.patientId} ${item.modality} ${item.anatomicalRegion}`.toLowerCase().includes(search.toLowerCase()));
  const choose = (index, value) => setSelected(current => { const next=[...current]; next[index]=value; return next.filter(Boolean); });
  const compare = async () => {
    setError(''); setComparison(null);
    try { setComparison(await getImageComparison(selected)); }
    catch (cause) { setError(cause.message || 'Could not compare selected cases.'); }
  };
  const imagingCases = comparison?.cases || selected.map(id => cases.find(item => item.id === id)).filter(Boolean);
  return <main className="mx-auto max-w-7xl space-y-5">
    <header><p className="text-xs font-bold uppercase tracking-widest text-sky-800">{treatmentMode ? 'Examination history' : 'Same-patient study review'}</p><h1 className="mt-1 text-2xl font-bold text-slate-900">{treatmentMode ? 'Before-and-after examination comparison' : 'Multi-view angiography comparison'}</h1><p className="mt-1 max-w-4xl text-sm text-slate-600">Choose actual records and compare their available scans. Same-patient records may be different examinations or views; no anatomical registration or treatment benefit is inferred.</p></header>
    {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><label className="relative block max-w-xl"><Search size={15} className="absolute left-3 top-3 text-slate-400"/><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Filter real cases by ID, patient key, modality…" className="w-full rounded-lg border border-slate-300 py-2.5 pl-9 pr-3 text-sm"/></label>
      <div className="grid gap-3 md:grid-cols-2"><label className="text-xs font-semibold text-slate-700">Examination / view A<select value={selected[0] || ''} onChange={event => choose(0,event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm">{filtered.map(item=><option key={item.id} value={item.id}>{item.id} · {item.patientId} · {item.scanDate || 'date unavailable'}</option>)}</select></label><label className="text-xs font-semibold text-slate-700">Examination / view B<select value={selected[1] || ''} onChange={event => choose(1,event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm"><option value="">Select another record</option>{filtered.filter(item=>item.id!==selected[0]).map(item=><option key={item.id} value={item.id}>{item.id} · {item.patientId} · {item.scanDate || 'date unavailable'}</option>)}</select></label></div>
      <div className="flex flex-wrap items-center gap-3"><button type="button" disabled={selected.length<2} onClick={compare} className="inline-flex items-center gap-2 rounded-lg bg-sky-800 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"><ArrowLeftRight size={15}/>Load comparison metadata</button><label className="text-xs font-medium">Synchronized zoom <input type="range" min="50" max="200" step="5" value={zoom} onChange={e=>setZoom(Number(e.target.value))} className="mx-2 align-middle"/>{zoom}%</label></div>
    </section>
    {loading ? <p className="rounded-lg bg-white p-5 text-sm text-slate-500">Loading case registry…</p> : imagingCases.length ? <section className="grid gap-4 lg:grid-cols-2">{imagingCases.map((item,index)=><article key={item.id} className="overflow-hidden rounded-xl border border-slate-200 bg-white"><header className="flex flex-wrap items-center justify-between gap-2 border-b p-3"><div><h2 className="font-mono text-sm font-bold text-slate-900">{item.id}</h2><p className="text-xs text-slate-500">{item.patientId} · {item.modality} · {item.scanDate || 'date not recorded'}</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px]">{item.status}</span></header><div className="grid min-h-64 place-items-center overflow-auto bg-slate-950 p-3"><img src={caseScanUrl(item.id)} alt={`Existing scan for ${item.id}`} style={{transform:`scale(${zoom/100})`,transformOrigin:'center center'}} className="max-h-[65vh] max-w-full object-contain" onError={event=>{event.currentTarget.hidden=true;event.currentTarget.nextElementSibling.hidden=false;}}/><p hidden className="p-6 text-center text-xs text-slate-300"><ImageIcon className="mx-auto mb-2"/>No locally accessible source image for this record.</p></div><div className="p-3 text-xs text-slate-600"><p>{item.anatomicalRegion}</p><p className="mt-1">No view angle or registered vessel correspondence is asserted.</p></div></article>)}</section> : <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">{cases.length ? 'Select two existing records to compare.' : 'No case records are available.'}</div>}
    {comparison && <section className="rounded-xl border border-amber-200 bg-amber-50 p-4"><h2 className="flex items-center gap-2 text-sm font-bold text-amber-950"><CircleAlert size={16}/>Comparison scope</h2><p className="mt-1 text-xs leading-relaxed text-amber-950">{comparison.notice} Same patient key: {comparison.samePatient ? 'yes' : 'no'}. The record pairs shown above come from the application database; the tool does not auto-align vessels or interpret treatment effect.</p></section>}
    <section className="rounded-xl border border-slate-200 bg-white p-4"><h2 className="flex items-center gap-2 text-sm font-bold text-slate-900"><CalendarDays size={16}/>Patients with multiple recorded scans</h2><p className="mt-1 text-xs text-slate-500">Groups are database-patient associations only, not matched angiographic views.</p><div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{groups.slice(0,12).map(group=><article key={group.patientId} className="rounded-lg border border-slate-200 p-3"><b className="font-mono text-xs">{group.patientId}</b><p className="mt-1 text-[10px] text-slate-500">{group.cases.length} stored cases · correspondence not established</p><button type="button" onClick={()=>setSelected([group.cases[0]?.caseId,group.cases[1]?.caseId].filter(Boolean))} className="mt-2 text-xs font-semibold text-sky-800">Select first two</button></article>)}</div>{!groups.length&&<p className="mt-2 text-xs text-slate-500">The current database contains no patients with multiple cases.</p>}</section>
  </main>;
}
