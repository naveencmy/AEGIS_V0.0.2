import React, { useState } from 'react';
import { MotionConfig, motion } from 'framer-motion';
import { Check } from 'lucide-react';

export const AEGIS_FRAMEWORK_TAGS = [
  { key: 'NIST_800_53_R5', name: 'NIST SP 800-53' },
  { key: 'CIS_v8',         name: 'CIS v8' },
  { key: 'DISA_STIG',      name: 'DISA STIG' },
  { key: 'ISO27001_2022',  name: 'ISO 27001' },
  { key: 'PCI_DSS_4.0',    name: 'PCI-DSS v4.0' },
  { key: 'CERT_IN',        name: 'CERT-In' },
];

export function MultipleSelect({
  tags = AEGIS_FRAMEWORK_TAGS,
  value,
  defaultValue = [],
  onChange,
}) {
  const [internalSelected, setInternalSelected] = useState(defaultValue);
  const selected = value !== undefined ? value : internalSelected;

  const updateSelected = (next) => {
    if (value === undefined) {
      setInternalSelected(next);
    }
    onChange?.(next);
  };

  const toggleItem = (item) => {
    const exists = selected.some((s) => s.key === item.key);
    if (exists) {
      updateSelected(selected.filter((s) => s.key !== item.key));
    } else {
      updateSelected([...selected, item]);
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex w-full flex-wrap items-center gap-1.5">
        {tags.map((item) => {
          const isSelected = selected.some((s) => s.key === item.key);
          return (
            <motion.button
              key={item.key}
              type="button"
              layout
              whileTap={{ scale: 0.96 }}
              transition={{ type: 'spring', stiffness: 450, damping: 32 }}
              onClick={() => toggleItem(item)}
              aria-pressed={isSelected}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                isSelected ? 'rag-pill-selected' : 'rag-pill-idle'
              }`}
            >
              {isSelected && <Check className="h-3 w-3 shrink-0" />}
              <span>{item.name}</span>
            </motion.button>
          );
        })}
      </div>
    </MotionConfig>
  );
}

export default MultipleSelect;
