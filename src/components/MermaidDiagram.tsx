import React, { useEffect, useId, useRef, useState } from 'react';
import mermaid from 'mermaid';

interface MermaidDiagramProps {
  chart: string;
  className?: string;
}

export function MermaidDiagram({ chart, className = '' }: MermaidDiagramProps) {
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : true
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const obs = new MutationObserver(() => {
      setIsDark(document.documentElement.classList.contains('dark'));
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function renderChart() {
      if (!containerRef.current) return;
      try {
        setErrorMsg(null);
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: isDark ? 'dark' : 'default',
          flowchart: { htmlLabels: false, curve: 'basis' },
          themeVariables: isDark
            ? {
                primaryColor: '#131922',
                primaryTextColor: '#f1f5f9',
                primaryBorderColor: '#334155',
                lineColor: '#1cc8c8',
                secondaryColor: '#0d1117',
                tertiaryColor: '#1e293b',
                noteBkgColor: '#131922',
                noteTextColor: '#e5b85c',
                fontFamily: '"DM Sans", sans-serif',
                fontSize: '12px',
              }
            : {
                primaryColor: '#f8fafc',
                primaryTextColor: '#0f172a',
                primaryBorderColor: '#cbd5e1',
                lineColor: '#0d9488',
                secondaryColor: '#ffffff',
                tertiaryColor: '#f1f5f9',
                noteBkgColor: '#fefce8',
                noteTextColor: '#0f172a',
                fontFamily: '"DM Sans", sans-serif',
                fontSize: '12px',
              },
        });
        const renderId = `mmd-${reactId}-${Date.now()}`;
        const { svg } = await mermaid.render(renderId, chart);
        if (cancelled || !containerRef.current) return;

        const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
        const svgEl = parsed.documentElement;
        if (svgEl && svgEl.nodeName.toLowerCase() === 'svg') {
          svgEl.setAttribute('style', 'max-width: 100%; height: auto; display: block; margin: 0 auto;');
          const imported = document.importNode(svgEl, true);
          containerRef.current.replaceChildren(imported);
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'Diagram render error');
        }
      }
    }
    void renderChart();
    return () => {
      cancelled = true;
    };
  }, [chart, isDark, reactId]);

  if (errorMsg) {
    return (
      <div className={`rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] p-3 text-xs ${className}`}>
        <div className="text-[var(--warning)] font-semibold mb-1">Diagram fallback preview</div>
        <pre className="text-[11px] text-[var(--text-secondary)] whitespace-pre-wrap font-mono">{chart}</pre>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={`w-full overflow-x-auto rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] p-3 [&>svg]:max-w-full [&>svg]:h-auto ${className}`}
    />
  );
}
