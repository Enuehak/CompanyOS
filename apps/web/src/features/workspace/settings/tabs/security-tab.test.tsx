import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SecurityTabView } from './security-tab';

const headings = (html: string): string[] =>
  [...html.matchAll(/<h([23])[^>]*>([^<]*)<\/h\1>/g)].map((m) => m[2]);

const html = () => renderToStaticMarkup(<SecurityTabView />);

describe('SecurityTabView', () => {
  test('renders injected locale copy instead of fixed English labels', () => {
    const out = renderToStaticMarkup(
      <SecurityTabView
        copy={{
          devices: 'Уређаји',
          signOutOtherDevices: 'Одјави друге уређаје',
        }}
      />,
    );
    expect(out).toContain('Одјави друге уређаје');
    expect(out).not.toContain('>Devices<');
  });

  test('renders the pane heading and each section, in order', () => {
    expect(headings(html())).toEqual(['Security', 'Devices']);
  });

  test('renders every setting row, in order', () => {
    const out = html();
    const rows = ['Sign out other devices'];
    const positions = rows.map((label) => out.indexOf(`>${label}<`));
    expect(positions.some((p) => p < 0)).toBe(false);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  test('consecutive rows share one bordered group', () => {
    expect(html()).toContain('data-slot="settings-row-group"');
  });

  test('renders no password-change control — no password surface exists', () => {
    expect(html().toLowerCase()).not.toContain('password');
  });
});

/**
 * The Devices section answers "which devices hold access to this account".
 * Loading is a shape-matched skeleton; a failed fetch is an error state with
 * a Retry, never the empty-state copy — like the factor list above, a fetch
 * that failed knows nothing about the account; an empty list is said out
 * loud instead of leaving a silent gap under the section heading.
 */
describe('SecurityTabView — devices list states', () => {
  const devices = [
    { id: 's-here', label: 'Chrome on macOS', detail: 'Signed in October 3, 2026', current: true },
    { id: 's-phone', label: 'Safari on iOS', detail: 'Last active Oct 5, 2026', mobile: true },
  ];

  test('every signed-in device renders as a row, with no empty-state banner', () => {
    const out = renderToStaticMarkup(<SecurityTabView devices={devices} />);
    expect(out).toContain('Chrome on macOS');
    expect(out).toContain('Signed in October 3, 2026');
    expect(out).toContain('Safari on iOS');
    expect(out).toContain('Last active Oct 5, 2026');
    expect(out).not.toContain('No signed-in devices');
  });

  test('the current browser is badged; only the other devices offer a sign-out', () => {
    const out = renderToStaticMarkup(<SecurityTabView devices={devices} />);
    expect(out.match(/>This browser</g)).toHaveLength(1);
    expect(out.match(/>Sign out</g)).toHaveLength(1);
  });

  test('the IP address is a copy button after the detail, and absent when unknown', () => {
    const out = renderToStaticMarkup(
      <SecurityTabView devices={[{ id: 's-ip', label: 'Chrome on macOS', detail: 'Last active Oct 5, 2026', ip: '198.51.100.24' }, ...devices]} />,
    );
    expect(out).toContain('Last active Oct 5, 2026 · <button type="button" aria-label="Copy IP address: 198.51.100.24"');
    expect(out.match(/aria-label="Copy IP address/g)).toHaveLength(1);
  });

  test('a sign-out in flight disables every per-device sign-out', () => {
    const out = renderToStaticMarkup(
      <SecurityTabView devices={[...devices, { id: 's-tablet', label: 'Edge on Windows' }]} signingOutDeviceId="s-phone" />,
    );
    expect(out.match(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Sign out</g)).toHaveLength(2);
  });

  test('an in-flight device list shows a skeleton, not a blank gap', () => {
    const out = renderToStaticMarkup(<SecurityTabView devicesLoading />);
    expect(out).toContain('animate-pulse');
    expect(out).not.toContain('No signed-in devices');
  });

  test('a failed devices fetch shows an error with a retry, not the empty-state banner', () => {
    const out = renderToStaticMarkup(<SecurityTabView devicesError onRetryDevices={() => {}} />);
    expect(out).toContain('load your signed-in devices');
    expect(out).toContain('>Retry<');
    expect(out).not.toContain('No signed-in devices');
  });

  test('loading takes priority over the error state', () => {
    const out = renderToStaticMarkup(<SecurityTabView devicesLoading devicesError />);
    expect(out).not.toContain('load your signed-in devices');
  });

  test('no devices at all is said out loud, not left blank', () => {
    expect(html()).toContain('No signed-in devices');
  });
});
