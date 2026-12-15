import React, { useEffect, useRef } from 'react';
import { Camera, Hand, Magnet, X } from 'lucide-react';
import { HandTrackerStatus, WebcamHandTracker } from '../engine/handTracker';
import { CameraControlMode, CameraHandFrame } from '../types/robotics';

interface CameraTrackerCardProps {
  enabled: boolean;
  mode: CameraControlMode;
  status: HandTrackerStatus;
  errorMsg: string | null;
  handDetected: boolean;
  armDetected: boolean;
  handOnlyDetected: boolean;
  isPinching: boolean;
  screenNorm: [number, number];
  onModeChange: (mode: CameraControlMode) => void;
  onClose: () => void;
  onBindElements: (
    videoEl: HTMLVideoElement | null,
    canvasEl: HTMLCanvasElement | null,
  ) => void;
  onRetry: () => void;
  trackerInstance: WebcamHandTracker;
}

export const CameraTrackerCard: React.FC<CameraTrackerCardProps> = ({
  enabled,
  mode,
  status,
  errorMsg,
  handDetected,
  armDetected,
  handOnlyDetected,
  isPinching,
  screenNorm,
  onModeChange,
  onClose,
  onBindElements,
  onRetry,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (enabled) {
      onBindElements(videoRef.current, canvasRef.current);
    } else {
      onBindElements(null, null);
    }
  }, [enabled, onBindElements]);

  if (!enabled) return null;

  const trackingLabel =
    status === 'ready'
      ? armDetected && handOnlyDetected
        ? isPinching
          ? 'Pinching'
          : 'Arm + 5 Fingers'
        : armDetected
          ? 'Arm Locked'
          : handOnlyDetected
            ? isPinching
              ? 'Pinching'
              : 'Hand 1:1 Locked'
            : 'Show Hand / Arm'
      : status === 'loading_model'
        ? 'Loading'
        : status === 'requesting_camera'
          ? 'Starting'
          : 'Blocked';

  return (
    <>
      {/* Floating Hand Cursor in Pinch-Grab mode */}
      {mode === 'pinch_grab' && handDetected && (
        <div
          className="fixed z-30 pointer-events-none -translate-x-1/2 -translate-y-1/2 transition-transform duration-75"
          style={{
            left: `${screenNorm[0] * 100}%`,
            top: `${screenNorm[1] * 100}%`,
          }}
        >
          <div
            className={`w-7 h-7 rounded-full border-2 flex items-center justify-center ${
              isPinching
                ? 'border-amber-400 bg-amber-400/25 scale-90'
                : 'border-cyan-400 bg-cyan-400/15 scale-100'
            }`}
          >
            <div
              className={`w-2 h-2 rounded-full ${
                isPinching ? 'bg-amber-400' : 'bg-cyan-400'
              }`}
            />
          </div>
        </div>
      )}

      {/* Compact Top-Left Camera Preview Card */}
      <div className="fixed top-16 left-4 z-20 w-[240px] rounded-xl bg-[#151922]/95 border border-slate-700/80 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-slate-700/70 bg-[#11141c]">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
            <Camera className="w-3.5 h-3.5 text-cyan-400" />
            <span>Arm Camera</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-medium text-slate-400">
              {trackingLabel}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="p-0.5 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              aria-label="Close Arm Camera"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="relative w-full h-[180px] bg-[#0d1017] overflow-hidden">
          <video
            ref={videoRef}
            playsInline
            muted
            className="w-full h-full object-fill -scale-x-100"
          />
          <canvas
            ref={canvasRef}
            width={240}
            height={180}
            className="absolute inset-0 w-full h-full pointer-events-none"
          />

          {status === 'error' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-3 text-center bg-[#0d1017]/95 gap-2">
              <p className="text-[11px] text-rose-300 leading-snug">
                {errorMsg || 'Camera access failed.'}
              </p>
              <button
                type="button"
                onClick={onRetry}
                className="px-2.5 py-1 rounded bg-amber-500 text-slate-950 text-[11px] font-semibold cursor-pointer"
              >
                Retry Camera
              </button>
            </div>
          )}

          {(status === 'requesting_camera' || status === 'loading_model') && (
            <div className="absolute inset-0 flex items-center justify-center bg-[#0d1017]/80 text-xs text-slate-300">
              {status === 'requesting_camera'
                ? 'Allow camera access...'
                : 'Loading arm & hand models...'}
            </div>
          )}
        </div>

        <div className="p-2 flex items-center gap-1 bg-[#141821] border-t border-slate-800">
          <button
            type="button"
            onClick={() => onModeChange('shadow_arm')}
            className={`flex-1 flex items-center justify-center gap-1 py-1.5 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'shadow_arm'
                ? 'bg-amber-500 text-slate-950 font-semibold'
                : 'bg-[#1f2533] text-slate-300 hover:text-white'
            }`}
            title="Robotic arm and all 5 fingers mirror your hand live"
          >
            <Hand className="w-3 h-3" />
            <span>Shadow Arm</span>
          </button>
          <button
            type="button"
            onClick={() => onModeChange('pinch_grab')}
            className={`flex-1 flex items-center justify-center gap-1 py-1.5 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'pinch_grab'
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'bg-[#1f2533] text-slate-300 hover:text-white'
            }`}
            title="Pinch thumb and index finger to grab and snap components"
          >
            <Magnet className="w-3 h-3" />
            <span>Pinch Grab</span>
          </button>
        </div>
      </div>
    </>
  );
};

// Re-export type for convenience
export type { CameraHandFrame };
