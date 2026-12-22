import React, { useState } from 'react';
import {
  ShieldCheck,
  ExternalLink,
  X,
  ChevronRight,
} from 'lucide-react';
import { endpoints } from '../lib/api';
import AIComposer from './ui/ai-composer';
import { AegisLogo } from './AegisLogo';

const SUGGESTED_QUERIES = [
  "What are the mandatory requirements for boundary protection under NIST SC-7?",
  "Explain Cisco IOS SSH hardening requirements under CIS Benchmark 4.1.",
  "What does PCI-DSS v4.0 require for administrative network access and encryption?",
  "What are the ISO/IEC 27001:2022 requirements for network segregation in A.8.22?",
];

const FRAMEWORKS = [
  { value: '',               label: 'All Frameworks' },
  { value: 'NIST_800_53_R5', label: 'NIST SP 800-53 R5' },
  { value: 'CIS_v8',         label: 'CIS Controls v8' },
  { value: 'ISO27001_2022',  label: 'ISO 27001:2022' },
  { value: 'PCI_DSS_4.0',    label: 'PCI-DSS v4.0' },
];

const REGULATORY_MODELS = [
  {
    id: 'quick',
    name: 'Quick Lookup',
    note: 'Fast regulatory control retrieval',
    icon: 'quick',
  },
  {
    id: 'balanced',
    name: 'Mistral-7B Q4',
    note: 'Citation-grounded compliance reasoning',
    icon: 'balanced',
  },
  {
    id: 'deep',
    name: 'Deep Audit',
    note: 'Cross-framework gap & evidence analysis',
    icon: 'deep',
  },
];

export function AuditQuery() {
  const [activeProvenance, setActiveProvenance] = useState(null);
  const [latestSources, setLatestSources] = useState([]);

  const handleComposerSend = async ({ text }) => {
    const res = await endpoints.complianceQuery({
      query: text,
    });
    const data = res.data;
    setLatestSources(Array.isArray(data.sources) ? data.sources : []);

    const isSilence =
      !data.sources ||
      data.sources.length === 0 ||
      data.answer?.toLowerCase().includes('insufficient verified') ||
      data.confidence < 0.2;

    if (isSilence) {
      return (
        data.answer ||
        'Insufficient verified intelligence in the sovereign repository to answer this query. No unsupported inference was generated.'
      );
    }
    return data.answer;
  };

  return (
    <div className="flex flex-col h-[calc(100vh-8rem)] min-h-[420px] w-full gap-3">
      {/* ── AI Composer Workspace (Full Width) ── */}
      <div className="flex-1 min-h-0 w-full flex flex-col">
        <AIComposer
          placeholder="Ask any compliance query (e.g. NIST SC-7 boundary protection requirements)..."
          models={REGULATORY_MODELS}
          suggestions={SUGGESTED_QUERIES}
          onSend={handleComposerSend}
          sound={false}
          className="h-full w-full max-w-none border border-slate-200"
        />
      </div>

      {/* ── Verified Evidence Citation Chips (Latest Response) ── */}
      {latestSources.length > 0 && (
        <div className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-brand-600" />
              Verified Evidence Citations ({latestSources.length})
            </span>
            <span className="text-[10px] text-slate-400">Click a chip to inspect provenance</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {latestSources.map((s, idx) => (
              <button
                key={idx}
                onClick={() => setActiveProvenance(s)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-brand-50 hover:bg-brand-100 border border-brand-200 text-brand-800 transition-colors shadow-2xs"
              >
                <span className="font-mono">{s.control_id}</span>
                {s.citation_page && <span className="text-brand-600">· p.{s.citation_page}</span>}
                <ChevronRight className="w-3 h-3 text-brand-400" />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Provenance Right-Side Slide-Out Drawer ── */}
      {activeProvenance && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-md bg-white border-l border-slate-200 shadow-drawer h-full flex flex-col justify-between p-6 overflow-y-auto">
            <div className="space-y-5">
              <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-brand-600" />
                  <div>
                    <h3 className="text-sm font-bold text-slate-950">Verified Provenance Detail</h3>
                    <span className="text-[11px] text-slate-500 font-mono">Control: {activeProvenance.control_id}</span>
                  </div>
                </div>
                <button
                  onClick={() => setActiveProvenance(null)}
                  className="p-1 rounded text-slate-400 hover:text-slate-700"
                  aria-label="Close Provenance Drawer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-4 text-xs">
                <div>
                  <span className="text-slate-400 block font-semibold uppercase tracking-wider text-[11px]">
                    Framework & Standard
                  </span>
                  <span className="font-bold text-slate-900 text-sm mt-0.5 block">
                    {activeProvenance.framework || 'NIST SP 800-53 Rev 5'}
                  </span>
                </div>

                <div>
                  <span className="text-slate-400 block font-semibold uppercase tracking-wider text-[11px]">
                    Control Identifier & Title
                  </span>
                  <span className="font-bold text-slate-900 font-mono text-sm mt-0.5 block">
                    {activeProvenance.control_id}: {activeProvenance.title}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div>
                    <span className="text-slate-400 block font-medium uppercase text-[10px]">Section</span>
                    <span className="font-semibold text-slate-800">{activeProvenance.citation_section || 'N/A'}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block font-medium uppercase text-[10px]">Page Reference</span>
                    <span className="font-semibold text-slate-800">Page {activeProvenance.citation_page || 'N/A'}</span>
                  </div>
                </div>

                {activeProvenance.citation_source && (
                  <div>
                    <span className="text-slate-400 block font-semibold uppercase tracking-wider text-[11px] mb-1">
                      Source Excerpt / Standard Text
                    </span>
                    <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 leading-relaxed font-sans">
                      {activeProvenance.citation_source}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="pt-6 border-t border-slate-200 mt-6 space-y-3">
              {activeProvenance.citation_url && (
                <a
                  href={activeProvenance.citation_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold uppercase tracking-wider shadow-sm transition-colors"
                >
                  Open Official Source <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              <button
                onClick={() => setActiveProvenance(null)}
                className="w-full py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 rounded-lg border border-slate-200 hover:bg-slate-50"
              >
                Close Drawer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
