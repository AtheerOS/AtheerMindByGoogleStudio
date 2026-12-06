import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { HelpCircle } from 'lucide-react';

interface TooltipProps {
  title?: string;
  content: string;
  dismissHint?: string;
  children: React.ReactElement;
  placement?: 'top' | 'bottom';
  delayMs?: number;
  className?: string;
}

export function Tooltip({
  title,
  content,
  dismissHint,
  children,
  placement = 'top',
  delayMs = 180,
  className = '',
}: TooltipProps) {
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [coords, setCoords] = useState<{ left: number; top: number; actualPlacement: 'top' | 'bottom' }>({
    left: 0,
    top: 0,
    actualPlacement: placement,
  });
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const computePosition = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const clampedLeft = Math.max(148, Math.min(window.innerWidth - 148, centerX));
    const preferTop = placement === 'top' && rect.top > 110;
    const actualPlacement = preferTop || rect.bottom + 110 > window.innerHeight ? 'top' : 'bottom';
    const top = actualPlacement === 'top' ? rect.top - 8 : rect.bottom + 8;
    setCoords({ left: clampedLeft, top, actualPlacement });
  };

  const show = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      computePosition();
      setVisible(true);
    }, delayMs);
  };

  const hide = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    setVisible(false);
  };

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <span
      ref={triggerRef}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      className={`inline-flex items-center ${className}`.trim()}
    >
      {children}
      {visible &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="tooltip"
            style={{
              left: `${coords.left}px`,
              top: `${coords.top}px`,
              transform:
                coords.actualPlacement === 'top' ? 'translate(-50%, -100%)' : 'translate(-50%, 0)',
            }}
            className="fixed z-[100] pointer-events-none max-w-[270px] w-max rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-[11px] leading-relaxed text-[var(--text-primary)] shadow-xl transition-opacity duration-150"
          >
            {title && (
              <div className="font-display font-semibold text-[var(--accent-gold)] mb-0.5">
                {title}
              </div>
            )}
            <div className="text-[var(--text-secondary)]">{content}</div>
            {dismissHint && (
              <div className="mt-1 pt-1 border-t border-[var(--border-subtle)] text-[10px] text-[var(--accent-teal)]">
                {dismissHint}
              </div>
            )}
          </div>,
          document.body
        )}
    </span>
  );
}

export function InfoTip({
  title,
  content,
  dismissHint,
  placement = 'top',
}: {
  title: string;
  content: string;
  dismissHint?: string;
  placement?: 'top' | 'bottom';
}) {
  return (
    <Tooltip title={title} content={content} dismissHint={dismissHint} placement={placement} delayMs={100}>
      <button
        type="button"
        aria-label={title}
        className="inline-flex items-center justify-center p-0.5 rounded-full text-[var(--text-muted)] hover:text-[var(--accent-teal)] focus:outline-none"
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>
    </Tooltip>
  );
}
