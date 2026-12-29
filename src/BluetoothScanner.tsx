import { useEffect, useRef, useState } from 'react'
import {
  SCANNER_SERVICE_UUID,
  useBluetoothConnection,
  type BluetoothDeviceLike,
} from './BluetoothConnectionContext'

type BluetoothLEScanLike = {
  stop: () => void;
};

type BluetoothApiLike = EventTarget & {
  requestDevice?: (options: {
    filters: Array<{ services: string[]; name?: string }>;
  }) => Promise<BluetoothDeviceLike>;
  requestLEScan?: (options: { acceptAllAdvertisements: true }) => Promise<BluetoothLEScanLike>;
};

type NavigatorWithBluetooth = Navigator & {
  bluetooth?: BluetoothApiLike;
};

type BluetoothAdvertisementEventLike = Event & {
  device: BluetoothDeviceLike;
};

function getBluetoothApi(): BluetoothApiLike | undefined {
  return (navigator as NavigatorWithBluetooth).bluetooth;
}

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export default function BluetoothScanner() {
  const {
    connectionState,
    connectedDeviceId,
    deviceName,
    connectionError,
    connectDevice,
    disconnectScanner,
  } = useBluetoothConnection();
  const [discoveredDevices, setDiscoveredDevices] = useState<BluetoothDeviceLike[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [forgettingDeviceId, setForgettingDeviceId] = useState<string | null>(null);
  const scanRef = useRef<BluetoothLEScanLike | null>(null);
  const advertisementListenerRef = useRef<EventListener | null>(null);
  const scanTimeoutRef = useRef<number | null>(null);

  function addDiscoveredDevice(device: BluetoothDeviceLike) {
    setDiscoveredDevices((devices) =>
      devices.some((existingDevice) => existingDevice.id === device.id)
        ? devices.map((existingDevice) => existingDevice.id === device.id ? device : existingDevice)
        : [...devices, device]
    );
  }

  function stopDeviceScan() {
    const bluetooth = getBluetoothApi();
    const listener = advertisementListenerRef.current;
    if (bluetooth && listener) {
      bluetooth.removeEventListener('advertisementreceived', listener);
    }
    advertisementListenerRef.current = null;
    scanRef.current?.stop();
    scanRef.current = null;
    if (scanTimeoutRef.current !== null) {
      window.clearTimeout(scanTimeoutRef.current);
      scanTimeoutRef.current = null;
    }
    setIsScanning(false);
  }

  async function forgetDevice(device: BluetoothDeviceLike) {
    if (!device.forget) {
      return;
    }

    setForgettingDeviceId(device.id);
    try {
      if (connectedDeviceId === device.id) {
        await disconnectScanner();
      }
      await device.forget();
      setDiscoveredDevices((devices) => devices.filter(({ id }) => id !== device.id));
    } catch (error) {
      console.error(`Could not forget Bluetooth device ${device.id}.`, error);
      setScanError(getErrorMessage(error, 'The Bluetooth device permission could not be revoked.'));
    } finally {
      setForgettingDeviceId(null);
    }
  }

  useEffect(() => {
    const bluetooth = getBluetoothApi();
    return () => {
      if (bluetooth && advertisementListenerRef.current) {
        bluetooth.removeEventListener('advertisementreceived', advertisementListenerRef.current);
      }
      scanRef.current?.stop();
      if (scanTimeoutRef.current !== null) {
        window.clearTimeout(scanTimeoutRef.current);
      }
    };
  }, []);

  async function findDevices() {
    const bluetooth = getBluetoothApi();
    if (!window.isSecureContext || !bluetooth) {
      setScanError(
        'Bluetooth is blocked or unavailable. Use a browser with Web Bluetooth support and open this app on localhost or HTTPS.'
      );
      return;
    }

    setScanError(null);
    setDiscoveredDevices([]);
    setIsScanning(true);

    if (!bluetooth.requestLEScan && bluetooth.requestDevice) {
      try {
        const device = await bluetooth.requestDevice({
          filters: [{ services: [SCANNER_SERVICE_UUID] }],
        });
        addDiscoveredDevice(device);
      } catch (error) {
        if (!(error instanceof Error && error.name === 'NotFoundError')) {
          console.error('Could not open the Bluetooth device chooser.', error);
          setScanError(getErrorMessage(error, 'Bluetooth device selection failed.'));
        }
      } finally {
        setIsScanning(false);
      }
      return;
    }

    if (!bluetooth.requestLEScan) {
      setIsScanning(false);
      setScanError('This browser does not provide Bluetooth scanning or a Bluetooth device picker.');
      return;
    }

    try {
      const scan = await bluetooth.requestLEScan({ acceptAllAdvertisements: true });
      scanRef.current = scan;
      const handleAdvertisement: EventListener = (event) => {
        addDiscoveredDevice((event as BluetoothAdvertisementEventLike).device);
      };
      advertisementListenerRef.current = handleAdvertisement;
      bluetooth.addEventListener('advertisementreceived', handleAdvertisement);
      scanTimeoutRef.current = window.setTimeout(stopDeviceScan, 15000);
    } catch (error) {
      console.error('Could not scan for nearby Bluetooth devices.', error);
      setScanError(getErrorMessage(error, 'Nearby Bluetooth devices could not be scanned.'));
      setIsScanning(false);
    }
  }

  async function handleConnectDevice(device: BluetoothDeviceLike) {
    stopDeviceScan();
    setScanError(null);
    const bluetooth = getBluetoothApi();
    if (bluetooth?.requestDevice) {
      try {
        const selectedDevice = await bluetooth.requestDevice({
          filters: [{
            services: [SCANNER_SERVICE_UUID],
            ...(device.name ? { name: device.name } : {}),
          }],
        });
        await connectDevice(selectedDevice);
      } catch (error) {
        if (!(error instanceof Error && error.name === 'NotFoundError')) {
          setScanError(getErrorMessage(error, 'Could not authorize the scanner service.'));
        }
      }
      return;
    }

    await connectDevice(device);
  }

  const statusText = connectionState === 'connected'
    ? 'Connected'
    : connectionState === 'connecting'
      ? 'Connecting...'
      : connectionState === 'error'
          ? 'Connection failed'
          : connectionState === 'disconnected'
            ? 'Disconnected'
            : 'Not connected';
  const bluetoothApi = getBluetoothApi();
  const hasLiveScanSupport = Boolean(bluetoothApi?.requestLEScan);
  const hasDevicePickerSupport = Boolean(bluetoothApi?.requestDevice);
  const canDiscoverDevices = window.isSecureContext && Boolean(hasLiveScanSupport || hasDevicePickerSupport);

  return (
    <section className="BluetoothScannerPage">
      <header className="BluetoothScannerHeader">
        <h1>Bluetooth scanner</h1>
        <p>Find nearby Bluetooth Low Energy devices and connect to a scanner.</p>
      </header>
      <section className="BluetoothScannerPanel" aria-label="Bluetooth connection">
        <div className={`BluetoothConnectionStatus BluetoothConnectionStatus--${connectionState}`}>
          <span aria-hidden="true" />
          <strong>{statusText}</strong>
          {connectionState === 'connected' && <span className="BluetoothConnectedName">{deviceName}</span>}
        </div>
        <div className="BluetoothConnectionActions">
          <button
            type="button"
            disabled={connectionState === 'connecting' || (!canDiscoverDevices && !isScanning)}
            onClick={isScanning ? stopDeviceScan : findDevices}
          >
            {isScanning
              ? 'Stop scanning'
              : hasLiveScanSupport
                ? 'Scan for devices'
                : hasDevicePickerSupport
                  ? 'Choose Bluetooth device'
                  : 'Bluetooth unavailable'}
          </button>
          {connectionState === 'connected' && (
            <button type="button" className="BluetoothDisconnectButton" onClick={disconnectScanner}>
              Disconnect
            </button>
          )}
        </div>
        {!canDiscoverDevices && (
          <p className="BluetoothConnectionError" role="status">
            This browser cannot access Bluetooth from this page. Use a browser with Web Bluetooth support
            and open the app on localhost or HTTPS.
          </p>
        )}
        {canDiscoverDevices && !hasLiveScanSupport && (
          <p className="BluetoothProtocolNotice">
            This browser uses its own device picker. It cannot provide a full in-page list of nearby devices.
          </p>
        )}
        {scanError && <p className="BluetoothConnectionError" role="alert">{scanError}</p>}
        <div className="BluetoothDeviceList" aria-label="Available Bluetooth devices">
          <h2>Available devices</h2>
          {discoveredDevices.length > 0 ? (
            <div className="BluetoothDeviceRows" role="list">
              {discoveredDevices.map((device) => (
                <div className="BluetoothDeviceRow" key={device.id} role="listitem">
                  <div className="BluetoothDeviceInfo">
                    <strong>{device.name || 'Unnamed Bluetooth device'}</strong>
                    <span>Device ID: {device.id.slice(0, 8)}</span>
                  </div>
                  {connectedDeviceId === device.id ? (
                    <span className="BluetoothDeviceConnected">Connected</span>
                  ) : (
                    <button
                      type="button"
                      disabled={connectionState === 'connecting' || !device.gatt}
                      onClick={() => handleConnectDevice(device)}
                    >
                      {connectionState === 'connecting' ? 'Connecting...' : 'Connect'}
                    </button>
                  )}
                  <button
                    className="BluetoothForgetButton"
                    type="button"
                    disabled={!device.forget || forgettingDeviceId === device.id}
                    title={
                      device.forget
                        ? 'Revoke this site’s Bluetooth permission for this device'
                        : 'This browser cannot revoke this device’s permission'
                    }
                    onClick={() => forgetDevice(device)}
                  >
                    {forgettingDeviceId === device.id ? 'Forgetting...' : 'Forget'}
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="BluetoothEmptyDevices">
              {isScanning
                ? 'Listening for nearby devices...'
                : 'No devices found. Start a scan to list nearby devices.'}
            </p>
          )}
        </div>
        {connectionError && <p className="BluetoothConnectionError" role="alert">{connectionError}</p>}
        {discoveredDevices.some((device) => !device.forget) && (
          <p className="BluetoothProtocolNotice">
            This browser cannot revoke permissions for some listed devices. Remove those permissions in the
            browser’s site settings.
          </p>
        )}
        <p className="BluetoothProtocolNotice">
          Live scanning lists nearby devices that advertise during the scan. Device-picker browsers list only
          the device you select. The ESP32 must advertise the configured scanner service and support its scan
          commands and point notifications before workspace scanning can work.
        </p>
      </section>
    </section>
  );
}
