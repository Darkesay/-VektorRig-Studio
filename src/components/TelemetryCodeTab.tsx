import React, { useMemo, useState } from 'react';
import { Check, Circle, Copy, Play, Square, Trash2 } from 'lucide-react';
import { PART_CATALOG } from '../engine/partCatalog';
import { HandPoseState, MotionKeyframe } from '../types/robotics';
import { LiveJointTelemetry } from './Viewport3D';

interface TelemetryCodeTabProps {
  telemetry: LiveJointTelemetry[];
  handPose: HandPoseState;
  hasHand: boolean;
  recording: boolean;
  replaying: boolean;
  keyframes: MotionKeyframe[];
  onToggleRecord: () => void;
  onToggleReplay: () => void;
  onClearKeyframes: () => void;
}

function axisLabel(axis: 'x' | 'y' | 'z'): string {
  if (axis === 'x') return 'Rx';
  if (axis === 'y') return 'Ry';
  return 'Rz';
}

function secondaryAxisLabel(kind: keyof typeof PART_CATALOG): string {
  if (kind === 'forearm_cuff') return 'Rx';
  if (kind === 'mech_leg') return 'Rz';
  return 'Ry';
}

export const TelemetryCodeTab: React.FC<TelemetryCodeTabProps> = ({
  telemetry,
  handPose,
  hasHand,
  recording,
  replaying,
  keyframes,
  onToggleRecord,
  onToggleReplay,
  onClearKeyframes,
}) => {
  const [lang, setLang] = useState<'python' | 'cpp'>('python');
  const [copied, setCopied] = useState(false);

  // True mechanical joint DOFs from catalog (plus 5 independent finger actuation DOFs)
  const armDofCount = telemetry.reduce(
    (acc, j) => acc + (PART_CATALOG[j.kind]?.secondaryLabel ? 2 : 1),
    0,
  );
  const fingerDofCount = hasHand ? 5 : 0;
  const totalDof = armDofCount + fingerDofCount;

  const generatedCode = useMemo(() => {
    const fingerArray = [
      Math.round(handPose.thumb * 100),
      Math.round(handPose.index * 100),
      Math.round(handPose.middle * 100),
      Math.round(handPose.ring * 100),
      Math.round(handPose.pinky * 100),
    ];

    if (lang === 'python') {
      if (keyframes.length > 0) {
        const steps = keyframes
          .slice(-6)
          .map((kf) => {
            const jArgs = kf.joints
              .map((j) => `${j.id.replace(/[^a-zA-Z0-9_]/g, '_')}=${j.angleDeg}`)
              .join(', ');
            const fArr = `[${Math.round(kf.hand.thumb * 100)}, ${Math.round(kf.hand.index * 100)}, ${Math.round(kf.hand.middle * 100)}, ${Math.round(kf.hand.ring * 100)}, ${Math.round(kf.hand.pinky * 100)}]`;
            return `  {"t": ${kf.timeSec.toFixed(2)}, "joints": dict(${jArgs}), "fingers": ${fArr}},`;
          })
          .join('\n');
        return `trajectory = [\n${steps}\n]\nfor step in trajectory:\n    robot.move_all(step["joints"], fingers_pct=step["fingers"])`;
      }

      const lines = telemetry.map((j) => {
        const varName = j.id.replace(/[^a-zA-Z0-9_]/g, '_');
        const cat = PART_CATALOG[j.kind];
        const secArg = cat?.secondaryLabel
          ? `, ${secondaryAxisLabel(j.kind).toLowerCase()}_deg=${j.secondaryDeg}`
          : '';
        return `robot.set_joint("${varName}", axis="${j.axis.toUpperCase()}", deg=${j.angleDeg}${secArg})`;
      });
      if (hasHand) {
        lines.push(
          `robot.set_hand_curl(thumb=${fingerArray[0]}, index=${fingerArray[1]}, middle=${fingerArray[2]}, ring=${fingerArray[3]}, pinky=${fingerArray[4]})`,
        );
      }
      return lines.join('\n');
    }

    // Arduino / Servo C++
    if (keyframes.length > 0) {
      const kf = keyframes[keyframes.length - 1];
      const servoLines = kf.joints
        .map(
          (j, idx) =>
            `  servo[${idx}].write(${Math.max(0, Math.min(180, j.angleDeg + 90))}); // ${j.name} (${j.axis.toUpperCase()}: ${j.angleDeg} deg)`,
        )
        .join('\n');
      return `// Step ${keyframes.length} at t=${kf.timeSec.toFixed(2)}s\nvoid applyPose() {\n${servoLines}\n}`;
    }

    let servoIdx = 0;
    const cppLines: string[] = [];
    for (const j of telemetry) {
      const cat = PART_CATALOG[j.kind];
      const servoAngle = Math.max(0, Math.min(180, j.angleDeg + 90));
      cppLines.push(
        `servo[${servoIdx++}].write(${servoAngle}); // ${cat?.jointLabel || j.name} (${j.axis.toUpperCase()} ${j.angleDeg} deg)`,
      );
      if (cat?.secondaryLabel) {
        const secAngle = Math.max(0, Math.min(180, j.secondaryDeg + 90));
        cppLines.push(
          `servo[${servoIdx++}].write(${secAngle}); // ${cat.secondaryLabel} (${secondaryAxisLabel(j.kind)} ${j.secondaryDeg} deg)`,
        );
      }
    }
    if (hasHand) {
      cppLines.push(
        `setHandCurl({${fingerArray.join(', ')}}); // Thumb..Pinky %`,
      );
    }
    return cppLines.join('\n');
  }, [telemetry, handPose, hasHand, keyframes, lang]);

  const handleCopy = () => {
    navigator.clipboard?.writeText(generatedCode).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
      {/* Left: Live Degrees of Freedom Readout */}
      <div className="md:col-span-5 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-200">
            Active Degrees of Freedom
          </span>
          <span className="font-mono-tabular text-amber-400 font-semibold">
            {totalDof} DOFs ({armDofCount} Arm{hasHand ? ` + ${fingerDofCount} Fingers` : ''})
          </span>
        </div>

        <div className="max-h-[112px] overflow-y-auto studio-scroll pr-1 space-y-1">
          {telemetry.map((j) => {
            const cat = PART_CATALOG[j.kind];
            return (
              <div key={j.id} className="space-y-1">
                <div className="flex items-center justify-between px-2 py-1 rounded bg-[#222836] text-[11px]">
                  <span className="text-slate-200 font-medium truncate max-w-[140px]">
                    {cat?.jointLabel || j.name}
                  </span>
                  <div className="flex items-center gap-2 font-mono-tabular shrink-0">
                    <span className="text-cyan-400">{axisLabel(j.axis)}</span>
                    <span className="text-amber-400 w-10 text-right">
                      {j.angleDeg}°
                    </span>
                  </div>
                </div>
                {cat?.secondaryLabel && (
                  <div className="flex items-center justify-between px-2 py-1 rounded bg-[#1d2230] text-[11px]">
                    <span className="text-slate-300 font-medium truncate max-w-[140px]">
                      {cat.secondaryLabel}
                    </span>
                    <div className="flex items-center gap-2 font-mono-tabular shrink-0">
                      <span className="text-cyan-400">
                        {secondaryAxisLabel(j.kind)}
                      </span>
                      <span className="text-amber-400 w-10 text-right">
                        {j.secondaryDeg}°
                      </span>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Right: Motion Trainer & Live Movement Code */}
      <div className="md:col-span-7 space-y-2 md:border-l md:border-slate-700/60 md:pl-3">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleRecord}
              className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                recording
                  ? 'bg-rose-500 text-white'
                  : 'bg-[#252c3b] hover:bg-[#313a4e] text-slate-200'
              }`}
            >
              {recording ? (
                <>
                  <Square className="w-3 h-3 fill-current" />
                  <span>Stop ({keyframes.length})</span>
                </>
              ) : (
                <>
                  <Circle className="w-3 h-3 text-rose-400 fill-current" />
                  <span>Record Training</span>
                </>
              )}
            </button>

            {keyframes.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={onToggleReplay}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                    replaying
                      ? 'bg-cyan-500 text-slate-950'
                      : 'bg-emerald-500/90 text-slate-950 hover:bg-emerald-400'
                  }`}
                >
                  <Play className="w-3 h-3" />
                  <span>{replaying ? 'Playing' : 'Replay'}</span>
                </button>
                <button
                  type="button"
                  onClick={onClearKeyframes}
                  className="p-1.5 rounded bg-[#252c3b] hover:bg-[#313a4e] text-slate-300 cursor-pointer"
                  title="Clear trained keyframes"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </>
            )}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setLang('python')}
              className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer ${
                lang === 'python'
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'bg-[#222836] text-slate-300'
              }`}
            >
              Python
            </button>
            <button
              type="button"
              onClick={() => setLang('cpp')}
              className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer ${
                lang === 'cpp'
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'bg-[#222836] text-slate-300'
              }`}
            >
              Servo C++
            </button>
            <button
              type="button"
              onClick={handleCopy}
              className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#252c3b] hover:bg-[#313a4e] text-[11px] text-slate-200 cursor-pointer"
              title="Copy motion code"
            >
              {copied ? (
                <Check className="w-3 h-3 text-emerald-400" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>

        <pre className="h-[88px] overflow-auto studio-scroll rounded-md bg-[#10131a] border border-slate-800 p-2 text-[11px] font-mono-tabular text-cyan-200 leading-relaxed select-text">
          {generatedCode}
        </pre>
      </div>
    </div>
  );
};
