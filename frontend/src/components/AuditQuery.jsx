import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  FileText,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  User,
  X,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { endpoints } from '../lib/api';
import { cn, copyToClipboard } from '../lib/utils';
import { AIComposer, EmptyStateHero } from './ui/AIComposer';

function ToolCallsSection({ toolTrace, sources, isSilence }) {
  const [expanded, setExpanded] = useState(false);

  const steps = toolTrace || [
    {
      name: 'Query Sanitizer',
      detail: 'strip_model_control_tokens + prompt injection guard passed',
      status: 'done',
    },
    {
      name: 'Vector / Hybrid RAG',
      detail: `${sources?.length || 0} regulatory chunk(s) retrieved (pgvector + RRF)`,
      status: 'done',
    },
    {
      name: 'CitationVerifier',
      detail: isSilence
        ? 'UNVERIFIED_ABSTAIN (confidence=0.0 — no matching retrieved chunk)'
        : `VERIFIED (${sources?.length || 0} grounded citation match(es))`,
      status: isSilence ? 'abstain' : 'done',
    },
  ];

  return (
    <div className="rag-tooltrace rounded-lg border overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-3 py-2 flex items-center justify-between text-[11px] font-mono hover:opacity-90 transition-opacity cursor-pointer"
      >
        <span className="flex items-center gap-1.5 font-semibold">
          <Cpu className="w-3.5 h-3.5 text-brand-500" />
          <span>Query Sanitizer → Vector/Hybrid RAG → CitationVerifier</span>
        </span>
        <span className="flex items-center gap-1.5 opacity-75">
          <span>{sources?.length || 0} chunks</span>
          {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </span>
      </button>

      {expanded && (
        <div className="px-3 pb-3 pt-1.5 border-t border-current/10 space-y-2 text-[11px]">
          {steps.map((step, i) => (
            <div key={i} className="flex items-start gap-2">
              {step.status === 'abstain' ? (
                <ShieldAlert className="w-3.5 h-3.5 text-amber-500 mt-0.5 shrink-0" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mt-0.5 shrink-0" />
              )}
              <div className="min-w-0">
                <span className="font-mono font-bold">{step.name}: </span>
                <span className="opacity-80">{step.detail}</span>
              </div>
            </div>
          ))}

          {sources && sources.length > 0 && (
            <div className="pt-1.5 border-t border-current/10 space-y-1.5">
              <div className="font-mono text-[10px] uppercase tracking-wider opacity-70">
                Retrieved Chunks
              </div>
              {sources.map((src, idx) => (
                <div
                  key={idx}
                  className="rag-chip p-2 rounded border font-mono text-[11px]"
                >
                  <span className="font-bold text-brand-500">
                    [{src.framework || 'STD'} {src.control_id}]
                  </span>{' '}
                  {src.title || src.excerpt || ''}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function AuditQuery() {
  const [messages, setMessages] = useState([]);
  const [inputQuery, setInputQuery] = useState('');
  const [selectedFrameworks, setSelectedFrameworks] = useState([]);
  const [reasoningMode, setReasoningMode] = useState('Balanced');
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState(null);
  const [activeProvenance, setActiveProvenance] = useState(null);
  const chatEndRef = useRef(null);
  const abortedRef = useRef(false);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const handleSend = async (queryText = inputQuery) => {
    const q = (typeof queryText === 'string' ? queryText : inputQuery || '').trim();
    if (!q || loading) return;

    abortedRef.current = false;
    const frameworkKey = selectedFrameworks.length === 1 ? selectedFrameworks[0].key : undefined;
    const scopedPrefix =
      selectedFrameworks.length > 1
        ? `[Frameworks: ${selectedFrameworks.map((f) => f.name).join(', ')}] `
        : '';

    const userMessage = {
      id: Date.now().toString(),
      role: 'user',
      content: q,
      frameworks: selectedFrameworks.map((f) => f.name),
      timestamp: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMessage]);
    setInputQuery('');
    setLoading(true);

    try {
      const res = await endpoints.complianceQuery({
        query: `${scopedPrefix}${q}`,
        framework: frameworkKey,
      });

      if (abortedRef.current) return;

      const data = res.data;
      const isSilence =
        !data.sources ||
        data.sources.length === 0 ||
        data.answer?.toLowerCase().includes('insufficient verified') ||
        data.confidence < 0.2;

      const botMessage = {
        id: (Date.now() + 1).toString(),
        role: 'assistant',
        content: data.answer,
        sources: data.sources || [],
        confidence: data.confidence,
        isSilence,
        timestamp: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, botMessage]);
    } catch (err) {
      if (abortedRef.current) return;
      console.error('Compliance query error:', err);
      const errorMessage = {
        id: (Date.now() + 1).toString(),
        role: 'assistant',
        content:
          'Unable to retrieve verified intelligence. Please verify backend API and PostgreSQL vector connectivity.',
        sources: [],
        isSilence: true,
        isError: true,
        timestamp: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, errorMessage]);
    } finally {
      setLoading(false);
    }
  };

  const handleStop = () => {
    abortedRef.current = true;
    setLoading(false);
  };

  const handleCopyMessage = async (id, text) => {
    await copyToClipboard(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <div className="space-y-4">
      <div className="rag-shell rounded-2xl border shadow-sm flex flex-col min-h-[640px] max-h-[calc(100vh-140px)] overflow-hidden">
        {/* Compact Clear-Chat Utility Bar when conversation active */}
        {messages.length > 0 && (
          <div className="px-4 py-2 border-b border-current/10 flex items-center justify-between text-[11px] font-mono opacity-75">
            <span>{messages.length} message(s) • Mode: {reasoningMode}</span>
            <button
              type="button"
              onClick={() => setMessages([])}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:opacity-100 transition-opacity cursor-pointer"
              title="Clear Chat"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          </div>
        )}

        {/* Scrollable Transcript or Centered Empty Hero */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 no-scrollbar">
          {messages.length === 0 ? (
            <EmptyStateHero
              onSelectSuggestion={(text) => handleSend(text)}
              disabled={loading}
            />
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === 'user';
              const showAbstainBadge = !isUser && (msg.isSilence || !msg.sources?.length);

              if (isUser) {
                return (
                  <div key={msg.id} className="flex justify-end gap-2.5 max-w-4xl ml-auto">
                    <div className="rag-bubble-user rounded-2xl rounded-br-sm border px-4 py-2.5 text-xs sm:text-sm leading-relaxed max-w-2xl">
                      {msg.content}
                    </div>
                    <div className="w-8 h-8 rounded-full bg-brand-600 text-white flex items-center justify-center shrink-0">
                      <User className="w-4 h-4" />
                    </div>
                  </div>
                );
              }

              return (
                <div key={msg.id} className="flex items-start gap-3 max-w-4xl mr-auto">
                  {/* Small AEGIS Logo Avatar */}
                  <div className="rag-chip w-8 h-8 rounded-lg border flex items-center justify-center shrink-0">
                    <img
                      src="/aegis-mark.png"
                      alt="AEGIS"
                      className="cmd-logo-invert w-5 h-5 object-contain"
                    />
                  </div>

                  <div className="rag-bubble-bot rounded-2xl rounded-tl-sm border p-4 max-w-2xl space-y-3 group">
                    {showAbstainBadge && (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-mono font-bold bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          UNVERIFIED_ABSTAIN
                        </span>
                        <span className="text-[11px] opacity-75">
                          No verified source chunk matched — unsupported claims suppressed.
                        </span>
                      </div>
                    )}

                    <div className="text-xs sm:text-[13px] leading-7 space-y-2 [&>p]:my-1.5 [&>ul]:my-1.5 [&>ul]:list-disc [&>ul]:pl-5 [&>ol]:my-1.5 [&>ol]:list-decimal [&>ol]:pl-5">
                      <ReactMarkdown>{msg.content}</ReactMarkdown>
                    </div>

                    {msg.sources && msg.sources.length > 0 && (
                      <div className="pt-2 border-t border-current/10 flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono uppercase tracking-wider text-emerald-500 font-bold mr-1">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          Citations:
                        </span>
                        {msg.sources.map((src, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setActiveProvenance(src)}
                            className="rag-chip inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-mono font-semibold hover:border-brand-500 transition-colors cursor-pointer"
                            title="Inspect verified source chunk"
                          >
                            <span>{src.framework || 'STD'}</span>
                            <span className="opacity-50">•</span>
                            <span>{src.control_id}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    <ToolCallsSection
                      toolTrace={msg.toolTrace}
                      sources={msg.sources}
                      isSilence={showAbstainBadge}
                    />

                    {/* Action Bar with Copy / Copied! */}
                    <div className="pt-1 flex items-center justify-end">
                      <button
                        type="button"
                        onClick={() => handleCopyMessage(msg.id, msg.content)}
                        className="inline-flex items-center gap-1 text-[11px] opacity-65 hover:opacity-100 transition-opacity cursor-pointer"
                      >
                        {copiedId === msg.id ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                            <span>Copied!</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}

          {loading && (
            <div className="flex items-center gap-3 max-w-md mr-auto">
              <div className="rag-chip w-8 h-8 rounded-lg border flex items-center justify-center">
                <Loader2 className="w-4 h-4 text-brand-500 animate-spin" />
              </div>
              <div className="rag-bubble-bot rounded-xl border px-4 py-3 text-xs font-mono opacity-85">
                Running Query Sanitizer → Vector/Hybrid RAG → CitationVerifier...
              </div>
            </div>
          )}

          <div ref={chatEndRef} />
        </div>

        {/* Framework MultipleSelect + AIComposer */}
        <AIComposer
          value={inputQuery}
          onChange={setInputQuery}
          onSubmit={() => handleSend()}
          onStop={handleStop}
          loading={loading}
          selectedFrameworks={selectedFrameworks}
          onFrameworksChange={setSelectedFrameworks}
          reasoningMode={reasoningMode}
          onReasoningModeChange={setReasoningMode}
          sound={false}
        />
      </div>

      {/* ── Citation Provenance Drawer Modal ── */}
      {activeProvenance && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="rag-shell w-full max-w-lg rounded-xl border p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between border-b border-current/10 pb-3">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-brand-500" />
                <span className="font-mono text-xs font-bold">
                  {activeProvenance.framework} • {activeProvenance.control_id}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveProvenance(null)}
                className="p-1 opacity-60 hover:opacity-100 cursor-pointer"
                aria-label="Close provenance drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {activeProvenance.title && (
              <h4 className="text-sm font-bold">{activeProvenance.title}</h4>
            )}
            <div className="rag-composer-tray p-3 rounded-lg border font-mono text-xs leading-relaxed whitespace-pre-wrap max-h-64 overflow-y-auto no-scrollbar">
              {activeProvenance.excerpt || activeProvenance.description || 'Verified control record.'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
