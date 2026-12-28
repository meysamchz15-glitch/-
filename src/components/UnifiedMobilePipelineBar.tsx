import React from 'react';
import {
  CheckCircle2,
  Download,
  Film,
  Play,
  RotateCcw,
  Scissors,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import type { StudioStep } from '../shared/types';
import type { AutopilotCheckpoint } from '../utils/autopilotQueue';

interface UnifiedMobilePipelineBarProps {
  activeStep: StudioStep;
  onSelectStep: (step: StudioStep) => void;
  hasCandidates: boolean;
  hasMediaReady: boolean;
  hasBrollActive: boolean;
  completedExportsCount: number;
  batchDownloadZipUrl: string | null;
  autopilotCheckpoint: AutopilotCheckpoint | null;
  autopilotRunning: boolean;
  onResumeAutopilot?: () => void;
}

export const UnifiedMobilePipelineBar: React.FC<UnifiedMobilePipelineBarProps> = ({
  activeStep,
  onSelectStep,
  hasCandidates,
  hasMediaReady,
  hasBrollActive,
  completedExportsCount,
  batchDownloadZipUrl,
  autopilotCheckpoint,
  autopilotRunning,
  onResumeAutopilot,
}) => {
  const nodes: Array<{
    id: string;
    label: string;
    step: StudioStep;
    done: boolean;
    active: boolean;
    icon: React.ReactNode;
  }> = [
    {
      id: 'hunt',
      label: '۱. شکار',
      step: 'hunt',
      done: hasCandidates,
      active: activeStep === 'hunt' && !hasCandidates,
      icon: <Sparkles className="h-3.5 w-3.5" />,
    },
    {
      id: 'termux',
      label: '۲. Termux',
      step: 'hunt',
      done: hasMediaReady,
      active: autopilotRunning || (hasCandidates && !hasMediaReady),
      icon: <Smartphone className="h-3.5 w-3.5" />,
    },
    {
      id: 'edit',
      label: '۳. ادیت و B-Roll',
      step: 'edit',
      done: hasBrollActive,
      active: activeStep === 'edit',
      icon: <Scissors className="h-3.5 w-3.5" />,
    },
    {
      id: 'render',
      label: '۴. رندر ۹:۱۶',
      step: 'export',
      done: completedExportsCount > 0,
      active: activeStep === 'export' && completedExportsCount === 0,
      icon: <Film className="h-3.5 w-3.5" />,
    },
    {
      id: 'export',
      label: completedExportsCount > 0 ? `۵. دانلود (${completedExportsCount})` : '۵. انتشار',
      step: 'export',
      done: completedExportsCount > 0,
      active: activeStep === 'export' && completedExportsCount > 0,
      icon: <Download className="h-3.5 w-3.5" />,
    },
  ];

  const completedInCheckpoint = autopilotCheckpoint
    ? Object.keys(autopilotCheckpoint.downloadedSourcesByClipId || {}).length
    : 0;
  const totalInCheckpoint = autopilotCheckpoint?.rankedClips.length || 0;

  return (
    <div
      data-testid="unified-mobile-pipeline-bar"
      className="md:sticky md:top-14 z-20 border-b border-white/[0.07] bg-[#090D15]/90 backdrop-blur-lg"
    >
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2 px-3 py-1.5 sm:px-6">
        <nav
          aria-label="نوار مراحل استودیو"
          className="flex items-center gap-1 overflow-x-auto no-scrollbar"
        >
          {nodes.map((node, idx) => (
            <React.Fragment key={node.id}>
              <button
                type="button"
                onClick={() => onSelectStep(node.step)}
                className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[10px] sm:text-[11px] font-bold transition whitespace-nowrap ${
                  node.active
                    ? 'bg-amber-500/18 text-amber-300 ring-1 ring-amber-400/40'
                    : node.done
                      ? 'bg-emerald-500/12 text-emerald-300'
                      : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200'
                }`}
              >
                {node.done ? <CheckCircle2 className="h-3 w-3 text-emerald-400" /> : node.icon}
                <span>{node.label}</span>
              </button>
              {idx < nodes.length - 1 && (
                <span className="shrink-0 text-[9px] text-slate-600" aria-hidden="true">←</span>
              )}
            </React.Fragment>
          ))}
        </nav>

        {(autopilotCheckpoint && !autopilotRunning && onResumeAutopilot) ||
        (completedExportsCount > 0 && batchDownloadZipUrl) ? (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {autopilotCheckpoint && !autopilotRunning && onResumeAutopilot && (
              <button
                type="button"
                data-testid="pipeline-resume-autopilot-btn"
                onClick={onResumeAutopilot}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-500/20 px-2.5 py-1.5 text-[11px] font-black text-amber-200 transition hover:bg-amber-500/30"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>
                  ادامه اتوپایلت ({completedInCheckpoint}/{totalInCheckpoint})
                </span>
              </button>
            )}

            {completedExportsCount > 0 && batchDownloadZipUrl && (
              <a
                href={batchDownloadZipUrl}
                download="soheil_shorts_bundle.zip"
                data-testid="pipeline-batch-zip-link"
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-black text-slate-950 transition hover:bg-emerald-400"
              >
                <Play className="h-3 w-3 fill-current" />
                <span>دانلود یکجای همه ({completedExportsCount})</span>
              </a>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
};
