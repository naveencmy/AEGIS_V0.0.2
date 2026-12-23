import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowUp,
  GitCompare,
  Lock,
  Paperclip,
  ShieldAlert,
  Square,
  Terminal,
  X,
} from 'lucide-react';
import { MultipleSelect } from './MultipleSelect';

export const AEGIS_SUGGESTION_CHIPS = [
  {
    text: 'Which devices allow Telnet or HTTP?',
    icon: ShieldAlert,
  },
  {
    text: 'Map weak IPsec ciphers to DISA STIG',
    icon: Lock,
  },
  {
    text: 'Summarize P0 remediation steps',
    icon: Terminal,
  },
  {
    text: 'Compare baseline vs active ACL drift',
    icon: GitCompare,
  },
];

const REASONING_MODES = ['Quick', 'Balanced', 'Deep'];

export function EmptyStateHero({ onSelectSuggestion, disabled }) {
  const depthStyles = [
    'opacity-100 scale-100 shadow-md',
    'opacity-95 scale-[0.985] shadow-sm',
    'opacity-90 scale-[0.97] shadow-sm',
    'opacity-85 scale-[0.955] shadow-none',
  ];

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="flex flex-col items-center justify-center text-center py-8 px-4 space-y-5"
    >
      <div className="relative flex items-center justify-center">
        <div
          className="absolute w-20 h-20 rounded-full blur-xl opacity-35 pointer-events-none"
          style={{
            background:
              'radial-gradient(circle, rgba(99,102,241,0.55) 0%, rgba(6,182,212,0.25) 60%, transparent 100%)',
          }}
        />
        <img
          src="/aegis-mark.png"
          alt="AEGIS"
          className="cmd-logo-invert relative w-12 h-12 object-contain"
        />
      </div>

      <p
        className="text-xl sm:text-2xl font-semibold tracking-tight"
        style={{ color: 'var(--cmd-ink-strong)' }}
      >
        Ask  Compliance Intelligence
      </p>

      <div className="flex flex-col items-center gap-2.5 w-full max-w-md pt-1">
        {AEGIS_SUGGESTION_CHIPS.map((chip, idx) => {
          const Icon = chip.icon;
          const depthCls = depthStyles[idx] || depthStyles[depthStyles.length - 1];
          return (
            <motion.button
              key={idx}
              type="button"
              disabled={disabled}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, delay: idx * 0.05 }}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => onSelectSuggestion(chip.text)}
              className={`rag-chip inline-flex items-center justify-center gap-2.5 px-5 py-2.5 rounded-full border text-xs sm:text-[13px] font-medium transition-all cursor-pointer disabled:opacity-50 ${depthCls}`}
            >
              <Icon className="w-3.5 h-3.5 text-brand-500 shrink-0" />
              <span>{chip.text}</span>
            </motion.button>
          );
        })}
      </div>
    </motion.div>
  );
}

export function AIComposer({
  value,
  onChange,
  onSubmit,
  onStop,
  loading = false,
  selectedFrameworks = [],
  onFrameworksChange,
  reasoningMode = 'Balanced',
  onReasoningModeChange,
  sound = false,
}) {
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);
  const [attachedFileName, setAttachedFileName] = useState(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [value]);

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!loading && value.trim()) {
        onSubmit?.({ attachedFileName, sound });
      }
    }
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAttachedFileName(file.name);
    if (!value.trim()) {
      onChange?.(`Analyze attached configuration (${file.name}) for compliance gaps.`);
    }
    e.target.value = '';
  };

  return (
    <div className="rag-composer-tray border-t p-4 space-y-3">
      {/* Direct Toggle Framework Pills */}
      <div className="space-y-1.5">
        <div
          className="text-[10px] font-mono font-bold uppercase tracking-wider"
          style={{ color: 'var(--cmd-muted)' }}
        >
          Scope Frameworks
        </div>
        <MultipleSelect
          value={selectedFrameworks}
          onChange={onFrameworksChange}
        />
      </div>

      {/* Composer Box */}
      <div className="rag-composer-box rounded-2xl border shadow-sm p-3 space-y-2.5 focus-within:border-brand-500 transition-colors">
        {attachedFileName && (
          <div className="rag-pill-idle inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-mono">
            <Paperclip className="w-3 h-3" />
            <span>{attachedFileName}</span>
            <button
              type="button"
              onClick={() => setAttachedFileName(null)}
              className="hover:text-red-500 cursor-pointer"
              aria-label="Remove attachment"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        <textarea
          ref={textareaRef}
          rows={1}
          value={value}
          onChange={(e) => onChange?.(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={loading}
          placeholder="Ask about Telnet exposure, DISA STIG mappings, weak IPsec, or P0 remediation..."
          className="no-scrollbar w-full bg-transparent text-xs sm:text-sm placeholder:opacity-55 focus:outline-none resize-none leading-relaxed max-h-[140px]"
          style={{ color: 'var(--cmd-ink-strong)' }}
        />

        {/* Compact Bottom Toolbar */}
        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".cfg,.conf,.txt,.xml,.json"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={loading}
              className="rag-pill-idle inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50"
              title="Attach sanitized device config reference"
            >
              <Paperclip className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Attach Config</span>
            </button>

            <div className="rag-pill-idle inline-flex items-center rounded-lg border p-0.5">
              {REASONING_MODES.map((mode) => {
                const active = reasoningMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onReasoningModeChange?.(mode)}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                      active ? 'rag-pill-selected font-semibold' : 'opacity-75 hover:opacity-100'
                    }`}
                  >
                    {mode}
                  </button>
                );
              })}
            </div>
          </div>

          {loading ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="Stop generation"
              className="rag-pill-selected relative inline-flex h-8 w-8 items-center justify-center rounded-full cursor-pointer"
            >
              <span className="absolute inset-0 rounded-full border-2 border-brand-500 border-t-transparent animate-spin" />
              <Square className="h-3 w-3 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onSubmit?.({ attachedFileName, sound })}
              disabled={!value.trim()}
              aria-label="Send query"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-brand-600 hover:bg-brand-500 text-white transition-colors disabled:opacity-40 cursor-pointer"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default AIComposer;
