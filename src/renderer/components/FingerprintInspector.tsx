import React from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert, X } from 'lucide-react';
import { diffFingerprints, evaluateFingerprintConsistency } from '@shared/fingerprint-generator';
import type { BrowserProfile, FingerprintConfig, ProxyConfig } from '@shared/types';

export const FingerprintScoreCard: React.FC<{
  fingerprint: FingerprintConfig;
  proxy?: ProxyConfig | null;
}> = ({ fingerprint, proxy }) => {
  const audit = evaluateFingerprintConsistency(fingerprint, proxy);

  const badgeStyle =
    audit.level === 'excellent'
      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
      : audit.level === 'good'
        ? 'bg-sky-50 border-sky-200 text-sky-800'
        : audit.level === 'warning'
          ? 'bg-amber-50 border-amber-200 text-amber-800'
          : 'bg-rose-50 border-rose-200 text-rose-800';

  return (
    <div className={`rounded-xl border p-4 ${badgeStyle}`}>
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          {audit.score >= 85 ? (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
          ) : audit.score >= 60 ? (
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600" />
          ) : (
            <ShieldAlert className="h-5 w-5 shrink-0 text-rose-600" />
          )}
          <div>
            <div className="text-sm font-semibold">指纹一致性评分：{audit.score} / 100</div>
            <div className="text-xs opacity-80">
              {audit.issues.length === 0
                ? 'OS、GPU、ClientHints、WebRTC 与代理参数完全自洽，无关联风险。'
                : `发现 ${audit.issues.length} 项潜在风控或关联风险，建议按提示修正。`}
            </div>
          </div>
        </div>
        <div className="tabular-mono text-2xl font-bold">{audit.score}</div>
      </div>

      {audit.issues.length > 0 && (
        <div className="mt-3 space-y-2 border-t border-current/15 pt-3">
          {audit.issues.map((issue) => (
            <div key={issue.code} className="rounded-lg bg-white/80 p-2.5 text-xs text-slate-800">
              <div className="flex items-center gap-2 font-semibold">
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] uppercase ${
                    issue.severity === 'high'
                      ? 'bg-rose-100 text-rose-700'
                      : issue.severity === 'medium'
                        ? 'bg-amber-100 text-amber-700'
                        : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {issue.severity}
                </span>
                <span>{issue.dimension}</span>
              </div>
              <div className="mt-1 text-slate-700">{issue.message}</div>
              <div className="mt-0.5 text-indigo-700">建议：{issue.suggestion}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const FingerprintDiffModal: React.FC<{
  profileA: BrowserProfile;
  profileB: BrowserProfile;
  onClose: () => void;
}> = ({ profileA, profileB, onClose }) => {
  const items = diffFingerprints(profileA.fingerprint, profileB.fingerprint);
  const diffCount = items.filter((i) => i.isDifferent).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">多环境指纹隔离对比</h2>
            <p className="text-xs text-slate-500">
              共检测 {items.length} 个核心维度，其中 <span className="font-semibold text-emerald-600">{diffCount}</span> 项已完全隔离差异化
            </p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-auto p-6">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="w-44 px-3 py-2.5 font-semibold">指纹维度</th>
                <th className="px-3 py-2.5 font-semibold">
                  #{profileA.serialNumber} {profileA.name}
                </th>
                <th className="px-3 py-2.5 font-semibold">
                  #{profileB.serialNumber} {profileB.name}
                </th>
                <th className="w-24 px-3 py-2.5 text-center font-semibold">隔离状态</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((item) => (
                <tr key={item.dimension} className="hover:bg-slate-50/70">
                  <td className="px-3 py-2 font-medium text-slate-700">{item.label}</td>
                  <td className="tabular-mono max-w-xs break-all px-3 py-2 text-slate-600">{item.valueA}</td>
                  <td className="tabular-mono max-w-xs break-all px-3 py-2 text-slate-600">{item.valueB}</td>
                  <td className="px-3 py-2 text-center">
                    {item.isDifferent ? (
                      <span className="inline-flex rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                        已隔离
                      </span>
                    ) : (
                      <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                        相同
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
