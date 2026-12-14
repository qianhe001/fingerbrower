import React, { useEffect, useState } from 'react';
import { Copy, KeyRound, Plus, ShieldOff, Terminal } from 'lucide-react';
import { hasPermission } from '@shared/permissions';
import type { ApiKeyRecord, BrowserProfile, TeamUser } from '@shared/types';

export const LocalApiPage: React.FC<{
  currentUser: TeamUser;
  profiles: BrowserProfile[];
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}> = ({ currentUser, profiles, onNotify }) => {
  const [status, setStatus] = useState<{ running: boolean; port: number; baseUrl: string; diagnosticUrl: string } | null>(null);
  const [keys, setKeys] = useState<ApiKeyRecord[]>([]);
  const [newKeyName, setNewKeyName] = useState('');
  const [justCreatedKey, setJustCreatedKey] = useState<string | null>(null);

  const canManageApi = hasPermission(currentUser.role, 'api:manage');
  const sampleProfileId = profiles[0]?.id || 'prf-xxxxxxxx';

  const load = async () => {
    try {
      const s = await window.aegis.api.getStatus();
      setStatus(s);
      if (canManageApi) {
        const k = await window.aegis.api.listKeys();
        setKeys(k);
      }
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  useEffect(() => {
    load();
  }, [currentUser.id, canManageApi]);

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeyName.trim()) return;
    try {
      const created = await window.aegis.api.createKey(newKeyName);
      setJustCreatedKey(created.keyValue || null);
      setNewKeyName('');
      await load();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const baseUrl = status?.baseUrl || `http://127.0.0.1:${status?.port || 50325}`;

  const playwrightSnippet = `import { chromium } from 'playwright';

const res = await fetch('${baseUrl}/api/v1/browser/start?user_id=${sampleProfileId}');
const { data } = await res.json();

// 通过 CDP WebSocket 接管已注入企业全维度指纹与代理的浏览器实例
const browser = await chromium.connectOverCDP(data.ws.puppeteer);
const context = browser.contexts()[0];
const page = await context.newPage();
await page.goto('https://browserleaks.com/canvas');`;

  const curlSnippet = `# 启动环境
curl "${baseUrl}/api/v1/browser/start?user_id=${sampleProfileId}"

# 查询运行状态
curl "${baseUrl}/api/v1/browser/active?user_id=${sampleProfileId}"

# 关闭环境并自动加密保存 Cookie
curl "${baseUrl}/api/v1/browser/stop?user_id=${sampleProfileId}"`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div>
          <h2 className="text-base font-bold text-slate-900">Local REST API (兼容 AdsPower 接口规范)</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            供 Playwright / Puppeteer / Selenium / 内部 RPA 系统编程调度浏览器环境启停与自动化接管
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span
            className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold ${
              status?.running ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${status?.running ? 'bg-emerald-500' : 'bg-rose-500'}`} />
            {status?.running ? `运行中 · ${baseUrl}` : '已停止'}
          </span>
        </div>
      </div>

      {/* API Keys */}
      {canManageApi && (
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-indigo-600" />
              <h3 className="text-sm font-bold text-slate-900">API 密钥管理</h3>
            </div>
            <form onSubmit={handleCreateKey} className="flex items-center gap-2">
              <input
                required
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                placeholder="密钥用途名称 (如 RPA-Worker-1)"
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white"
              >
                <Plus className="h-3.5 w-3.5" /> 生成密钥
              </button>
            </form>
          </div>

          {justCreatedKey && (
            <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
              <div>
                <div className="font-semibold">新 API Key 已生成（仅展示一次，请立即保存）：</div>
                <div className="tabular-mono mt-1 font-bold">{justCreatedKey}</div>
              </div>
              <button
                onClick={() => {
                  navigator.clipboard.writeText(justCreatedKey);
                  onNotify('已复制 API Key');
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white"
              >
                <Copy className="h-3.5 w-3.5" /> 复制
              </button>
            </div>
          )}

          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="px-3 py-2 font-semibold">名称</th>
                <th className="px-3 py-2 font-semibold">前缀</th>
                <th className="px-3 py-2 font-semibold">创建时间</th>
                <th className="px-3 py-2 font-semibold">状态</th>
                <th className="px-3 py-2 text-right font-semibold">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {keys.map((k) => (
                <tr key={k.id}>
                  <td className="px-3 py-2 font-medium text-slate-800">{k.name}</td>
                  <td className="tabular-mono px-3 py-2 text-slate-600">{k.keyPrefix}...</td>
                  <td className="tabular-mono px-3 py-2 text-slate-500">{new Date(k.createdAt).toLocaleString()}</td>
                  <td className="px-3 py-2">
                    {k.revokedAt ? (
                      <span className="rounded bg-rose-100 px-2 py-0.5 text-[11px] text-rose-700">已吊销</span>
                    ) : (
                      <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] text-emerald-700">有效</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {!k.revokedAt && (
                      <button
                        onClick={() => window.aegis.api.revokeKey(k.id).then(load).catch((e) => onNotify(e.message, 'error'))}
                        className="inline-flex items-center gap-1 text-rose-600 hover:underline"
                      >
                        <ShieldOff className="h-3.5 w-3.5" /> 吊销
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Snippets */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-slate-900 p-5 text-slate-100">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-bold text-indigo-300">
              <Terminal className="h-4 w-4" /> Playwright / Puppeteer CDP 接管示例
            </div>
            <button
              onClick={() => {
                navigator.clipboard.writeText(playwrightSnippet);
                onNotify('已复制 Playwright 代码');
              }}
              className="rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
            >
              复制
            </button>
          </div>
          <pre className="tabular-mono overflow-x-auto text-[11px] leading-relaxed text-slate-200">{playwrightSnippet}</pre>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-slate-900 p-5 text-slate-100">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-bold text-emerald-300">
              <Terminal className="h-4 w-4" /> cURL 接口调试示例 (AdsPower 兼容)
            </div>
            <button
              onClick={() => {
                navigator.clipboard.writeText(curlSnippet);
                onNotify('已复制 cURL 命令');
              }}
              className="rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
            >
              复制
            </button>
          </div>
          <pre className="tabular-mono overflow-x-auto text-[11px] leading-relaxed text-slate-200">{curlSnippet}</pre>
        </div>
      </div>
    </div>
  );
};
