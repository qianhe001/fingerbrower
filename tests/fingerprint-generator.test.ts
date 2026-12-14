import { describe, expect, it } from 'vitest';
import { buildFingerprintInjectionScript } from '../src/main/browser/fingerprint-script';
import {
  diffFingerprints,
  evaluateFingerprintConsistency,
  generateFingerprint,
} from '../src/shared/fingerprint-generator';

describe('Fingerprint Generator & Consistency Evaluator', () => {
  it('generates deterministic fingerprints from the same seed and distinct ones across seeds', () => {
    const a1 = generateFingerprint({ os: 'windows', seed: 'seed-alpha-001', countryCode: 'US' });
    const a2 = generateFingerprint({ os: 'windows', seed: 'seed-alpha-001', countryCode: 'US' });
    const b = generateFingerprint({ os: 'macos', seed: 'seed-beta-002', countryCode: 'JP' });

    expect(a1).toEqual(a2);
    expect(a1.userAgent).not.toBe(b.userAgent);
    expect(a1.webgl.unmaskedRenderer).not.toBe(b.webgl.unmaskedRenderer);
    expect(a1.timezone.value).toBe('America/New_York');
    expect(b.timezone.value).toBe('Asia/Tokyo');

    const diff = diffFingerprints(a1, b);
    expect(diff.filter((d) => d.isDifferent).length).toBeGreaterThan(10);
  });

  it('scores consistent profiles >= 90 and detects OS/GPU/WebRTC mismatches', () => {
    const winFp = generateFingerprint({ os: 'windows', seed: 'clean-win' });
    const cleanAudit = evaluateFingerprintConsistency(winFp, null);
    expect(cleanAudit.score).toBe(100);
    expect(cleanAudit.issues).toHaveLength(0);

    // Introduce intentional inconsistencies: Windows UA + Apple M3 GPU + Real WebRTC behind proxy
    const brokenFp = generateFingerprint({ os: 'windows', seed: 'broken-win' });
    brokenFp.webgl.unmaskedVendor = 'Google Inc. (Apple)';
    brokenFp.webgl.unmaskedRenderer = 'ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro)';
    brokenFp.webrtc.mode = 'real';
    brokenFp.timezone.mode = 'custom';
    brokenFp.timezone.value = 'Europe/London';

    const riskyAudit = evaluateFingerprintConsistency(brokenFp, {
      protocol: 'socks5',
      host: '1.2.3.4',
      port: 1080,
      lastCheckTimezone: 'America/New_York',
    });

    expect(riskyAudit.score).toBeLessThan(60);
    const codes = riskyAudit.issues.map((i) => i.code);
    expect(codes).toContain('WIN_GPU_MISMATCH');
    expect(codes).toContain('WEBRTC_LEAK_RISK');
    expect(codes).toContain('TZ_PROXY_MISMATCH');
  });

  it('builds a syntactically valid fingerprint injection script', () => {
    const fp = generateFingerprint({ os: 'windows', seed: 'syntax-check' });
    const script = buildFingerprintInjectionScript('p1', fp, { allowedLocalPorts: [50325] });
    expect(() => new Function(script)).not.toThrow();
  });
});
