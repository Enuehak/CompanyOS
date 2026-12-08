'use client';

import { localizedCopy } from './localized-copy';

import { useLocale, useTranslations } from '@/i18n/use-translations';
import { listSignedInDevices, signOutDevice } from '@kortix/sdk';
import {
  DesktopIcon as Desktop,
  DeviceMobileIcon as Smartphone,
} from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import { Badge } from '@kortix/ui/badge';
import { Button } from '@kortix/ui/button';
import Hint from '@kortix/ui/hint';
import { Alert as BannerAlert, AlertTitle as BannerAlertTitle, AlertDescription as BannerAlertDescription, AlertActions as BannerAlertActions, AlertMedia as BannerAlertMedia } from '@kortix/ui/alert';
import Loading from '@kortix/ui/loading';
import { SettingsRow, SettingsRowGroup } from '@kortix/ui/settings-row';
import { SettingsSubsectionHeader } from '@kortix/ui/settings-subsection-header';
import { Skeleton } from '@kortix/ui/skeleton';
import { errorToast, successToast } from '@kortix/ui/toast';
import { Bun } from '@/features/icon/icons/bun';
import { Chrome } from '@/features/icon/icons/chrome';
import { Edge } from '@kortix/ui/internal/icons/edge';
import { Firefox } from '@/features/icon/icons/firefox';
import { Linux } from '@/features/icon/icons/linux';
import { Safari } from '@/features/icon/icons/safari';
import { EmptyState } from '@kortix/ui/empty-state';
import { ErrorState } from '@kortix/ui/error-state';
import { useCopy } from '@kortix/ui/internal/hooks/use-copy';
import { createClient } from '@/lib/supabase/client';
import { SettingsTabHeader } from '@kortix/ui/customize/settings/settings-tab-header';
import { deviceLabel, type DeviceBrand, describeUserAgent } from './device-label';

const BRAND_MARK: Record<DeviceBrand, (props: { className?: string }) => React.JSX.Element> = {
  chrome: Chrome,
  safari: Safari,
  firefox: Firefox,
  edge: Edge,
  linux: Linux,
  bun: Bun,
};

interface SecurityTabViewProps {
  // Devices
  devices?: DeviceRow[];
  devicesLoading?: boolean;
  devicesError?: boolean;
  onRetryDevices?: () => void;

  onSignOutDevice?: (id: string) => void;
  /** Copies a device's IP address; the container owns the clipboard and the toast. */
  onCopyIp?: (ip: string) => void;
  /** The device whose sign-out is in flight. */
  signingOutDeviceId?: string | null;

  // Other devices
  onSignOutOtherDevices?: () => void;
  isSigningOutOtherDevices?: boolean;
  copy?: Partial<SecurityTabCopy>;
}

/** One row in the Devices section. `label` and `detail` arrive as finished,
 *  translated strings — the container composes them, so the pure view holds
 *  no date formatting and no locale hook. */
export interface DeviceRow {
  /** The auth session id; the sign-out target. */
  id: string;
  label: string;
  detail?: string;
  /** Shown after `detail`; a click copies it. */
  ip?: string | null;
  mobile?: boolean;
  /** The corner logo; none when the user agent names no known browser or system. */
  brand?: DeviceBrand | null;
  /** The browser this page runs in: badged, never signed out from its row. */
  current?: boolean;
}

interface SecurityTabCopy {
  devices: string;
  currentDevice: string;
  signOutDevice: string;
  copyIp: string;
  noDevices: string;
  noDevicesDescription: string;
  devicesLoadFailed: string;
  retry: string;
  signOutOtherDevices: string;
  signOutOtherDevicesDescription: string;
}

export const DEFAULT_SECURITY_TAB_COPY: SecurityTabCopy = {
  devices: 'Devices',
  currentDevice: 'This browser',
  signOutDevice: 'Sign out',
  copyIp: 'Copy IP address',
  noDevices: 'No signed-in devices',
  noDevicesDescription: 'You are not signed in on any device right now.',
  devicesLoadFailed: 'Couldn’t load your signed-in devices',
  retry: 'Retry',
  signOutOtherDevices: 'Sign out other devices',
  signOutOtherDevicesDescription:
    'Ends every other session signed in as you. This browser stays signed in.',
};

/** Presentational only — no hooks, no data fetching. Every prop is optional
 *  with a safe default so the bare `<SecurityTabView />` the test file
 *  renders shows every section fully formed. */
export function SecurityTabView({
  devices = [],
  devicesLoading = false,
  devicesError = false,
  onRetryDevices = () => {},
  onSignOutDevice = () => {},
  onCopyIp = () => {},
  signingOutDeviceId = null,
  onSignOutOtherDevices = () => {},
  isSigningOutOtherDevices = false,
  copy: copyOverrides = {},
}: SecurityTabViewProps) {
  const copy = { ...DEFAULT_SECURITY_TAB_COPY, ...copyOverrides };

  return (
    <div className="mx-auto w-full max-w-2xl space-y-8">
      <SettingsTabHeader tab="security" />

      <DevicesSection
        devices={devices}
        devicesLoading={devicesLoading}
        devicesError={devicesError}
        onRetryDevices={onRetryDevices}
        onSignOutDevice={onSignOutDevice}
        onCopyIp={onCopyIp}
        signingOutDeviceId={signingOutDeviceId}
        onSignOutOtherDevices={onSignOutOtherDevices}
        isSigningOutOtherDevices={isSigningOutOtherDevices}
        copy={copy}
      />
    </div>
  );
}

export type DevicesSectionProps = Pick<
  SecurityTabViewProps,
  | 'devices'
  | 'devicesLoading'
  | 'devicesError'
  | 'onRetryDevices'
  | 'onSignOutDevice'
  | 'onCopyIp'
  | 'signingOutDeviceId'
  | 'onSignOutOtherDevices'
  | 'isSigningOutOtherDevices'
> & { copy: SecurityTabCopy };

/** The Devices section on its own — `SecurityTabView` renders it, and
 *  `/debug/devices` renders it once per state. */
export function DevicesSection({
  devices = [],
  devicesLoading = false,
  devicesError = false,
  onRetryDevices = () => {},
  onSignOutDevice = () => {},
  onCopyIp = () => {},
  signingOutDeviceId = null,
  onSignOutOtherDevices = () => {},
  isSigningOutOtherDevices = false,
  copy,
}: DevicesSectionProps) {
  return (
    <section className="space-y-3">
      <SettingsSubsectionHeader title={copy.devices} />
      <SettingsRowGroup>
        {/* While the list is in flight, one shape-matched skeleton stands in
            for a device row, so the group does not jump when the answer
            lands — same answer as the factor list above. */}
        {devicesLoading ? (
          <div className="px-4 py-3">
            <Skeleton className="h-8 w-full rounded-sm" />
          </div>
        ) : (
          devices.map((device) => {
            const DeviceIcon = device.mobile ? Smartphone : Desktop;
            const BrandMark = device.brand ? BRAND_MARK[device.brand] : null;
            return (
              <div key={device.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  {/* The device kind, with the browser's logo pinned bottom-right as a
                      corner badge. Its ring takes the group's fill, so it reads as a
                      cut-out, not an outline. */}
                  <span className="relative inline-flex shrink-0">
                    <span className="bg-muted flex size-8 items-center justify-center rounded-sm">
                      <DeviceIcon className="text-muted-foreground size-4" />
                    </span>
                    {BrandMark ? (
                      <Hint
                        label={device.label}
                        side="bottom"
                        sideOffset={6}
                        alignOffset={0}
                        align="start"
                      >
                        <span
                          data-device-brand={device.brand}
                          className="ring-popover absolute -right-1.5 -bottom-1.5 inline-flex rounded-sm ring-1"
                        >
                          {/* size-5 around a size-3.5 mark: clear on every side, so a
                              round logo never meets the border. */}
                          <span className="border-border bg-background flex size-5 items-center justify-center rounded-sm border">
                            <BrandMark className="size-3.5 shrink-0" />
                          </span>
                        </span>
                      </Hint>
                    ) : null}
                  </span>
                  <div className="min-w-0">
                    <div className="text-foreground truncate text-sm">{device.label}</div>
                    {device.detail || device.ip ? (
                      <div className="text-muted-foreground truncate text-xs">
                        {device.detail}
                        {device.detail && device.ip ? ' · ' : null}
                        {device.ip ? (
                          <button
                            type="button"
                            aria-label={`${copy.copyIp}: ${device.ip}`}
                            onClick={() => onCopyIp(device.ip!)}
                            className="hover:text-foreground focus-visible:ring-ring rounded-xs tabular-nums transition-colors duration-(--duration-fast) focus-visible:ring-2 focus-visible:outline-none"
                          >
                            {device.ip}
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </div>
                {device.current ? (
                  <Badge variant="success" size="xs">
                    {copy.currentDevice}
                  </Badge>
                ) : (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onSignOutDevice(device.id)}
                    disabled={signingOutDeviceId !== null}
                  >
                    {signingOutDeviceId === device.id ? (
                      <Loading variant="spokes" className="size-3.5 shrink-0" />
                    ) : null}
                    {copy.signOutDevice}
                  </Button>
                )}
              </div>
            );
          })
        )}
        <SettingsRow
          label={copy.signOutOtherDevices}
          description={copy.signOutOtherDevicesDescription}
        >
          <Button
            size="sm"
            variant="secondary"
            onClick={onSignOutOtherDevices}
            disabled={isSigningOutOtherDevices}
          >
            {isSigningOutOtherDevices ? (
              <Loading variant="spokes" className="size-3.5 shrink-0" />
            ) : null}
            {copy.signOutOtherDevices}
          </Button>
        </SettingsRow>
      </SettingsRowGroup>

      {/* The three answers the device list can give, below the group so no
          state nests a second border inside it — the same split the factor
          list makes. A failed fetch is an error with a Retry, never the
          empty-state copy; an empty list is said out loud. Loading outranks
          both. */}
      {devicesLoading ? null : devicesError ? (
        <ErrorState
          size="sm"
          title={copy.devicesLoadFailed}
          action={
            <Button variant="outline" size="sm" onClick={onRetryDevices}>
              {copy.retry}
            </Button>
          }
        />
      ) : devices.length === 0 ? (
        <EmptyState size="sm" title={copy.noDevices} description={copy.noDevicesDescription} />
      ) : null}
    </section>
  );
}

/** Container: owns every hook and renders `SecurityTabView` with real data
 *  and handlers. Only ever mounted while this tab is active. */
export function SecurityTab() {
  const t = useTranslations('settings.security');
  const locale = useLocale();
  const copy = localizedCopy(DEFAULT_SECURITY_TAB_COPY, t);
  const supabase = createClient();
  const queryClient = useQueryClient();
  const { copy: copyText } = useCopy({ successMessage: t('ipCopied') });

  // Every device signed in as you: the account's live auth sessions, read by
  // the API from `auth.sessions` (`GET /accounts/me/devices`) — GoTrue gives a
  // browser no way to list sessions other than its own.
  const deviceQuery = useQuery({
    queryKey: ['auth-signed-in-devices'],
    queryFn: listSignedInDevices,
    staleTime: 10_000,
  });

  const dateFormat = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: 'long' }), [locale]);
  const dateTimeFormat = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }),
    [locale],
  );
  const devices: DeviceRow[] = (deviceQuery.data ?? []).map((device) => {
    const { browser, os, mobile, brand } = describeUserAgent(device.user_agent);
    const label = deviceLabel({ browser, os }, t);
    const when = device.current
      ? t('deviceSignedInAt', { date: dateFormat.format(new Date(device.signed_in_at)) })
      : t('deviceLastActive', { date: dateTimeFormat.format(new Date(device.last_active_at)) });
    return {
      id: device.session_id,
      label,
      detail: when,
      ip: device.ip,
      mobile,
      brand,
      current: device.current,
    };
  });
  const refreshDevices = () =>
    queryClient.invalidateQueries({ queryKey: ['auth-signed-in-devices'] });

  const signOutOne = useMutation({
    mutationFn: (id: string) => signOutDevice(id),
    onSuccess: () => {
      successToast(t('signedOutDevice'));
      void refreshDevices();
    },
    onError: (error: Error) => errorToast(error.message || t('signOutDeviceFailed')),
  });

  // `scope: 'others'` revokes every refresh token but this browser's, so the
  // person stays signed in where they pressed the button.
  const signOutOthers = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.auth.signOut({ scope: 'others' });
      if (error) throw error;
    },
    onSuccess: () => {
      successToast(t('signedOutOtherDevices'));
      void refreshDevices();
    },
    onError: (error: Error) => errorToast(error.message || t('signOutOtherDevicesFailed')),
  });

  return (
    <SecurityTabView
      devices={devices}
      devicesLoading={deviceQuery.isLoading}
      devicesError={deviceQuery.isError}
      onRetryDevices={() => deviceQuery.refetch()}
      onSignOutDevice={(id) => signOutOne.mutate(id)}
      onCopyIp={(ip) => void copyText(ip)}
      signingOutDeviceId={signOutOne.isPending ? (signOutOne.variables ?? null) : null}
      onSignOutOtherDevices={() => signOutOthers.mutate()}
      isSigningOutOtherDevices={signOutOthers.isPending}
      copy={copy}
    />
  );
}
