import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  BluetoothConnectionContext,
  SCANNER_SERVICE_UUID,
  type BluetoothGattCharacteristicLike,
  type BluetoothGattServerLike,
  type BluetoothConnectionState,
  type BluetoothDeviceLike,
} from './BluetoothConnectionContext'
import type { CylindricalPoint } from './coordinateUtils'

const POINTS_CHARACTERISTIC_UUID = '7b6f1001-7a2d-4c3b-9a6e-1a2b3c4d5e6f';
const CONTROL_CHARACTERISTIC_UUID = '7b6f1002-7a2d-4c3b-9a6e-1a2b3c4d5e6f';

type ActivePointStream = {
  pointsCharacteristic: BluetoothGattCharacteristicLike;
  controlCharacteristic: BluetoothGattCharacteristicLike;
  listener: EventListener;
  onDisconnected: () => void;
};

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export function BluetoothConnectionProvider({ children }: { children: ReactNode }) {
  const [connectionState, setConnectionState] = useState<BluetoothConnectionState>('idle');
  const [connectedDeviceId, setConnectedDeviceId] = useState<string | null>(null);
  const [deviceName, setDeviceName] = useState('');
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const deviceRef = useRef<BluetoothDeviceLike | null>(null);
  const disconnectListenerRef = useRef<(() => void) | null>(null);
  const serverRef = useRef<BluetoothGattServerLike | null>(null);
  const pointStreamRef = useRef<ActivePointStream | null>(null);
  const reconnectTimeoutRef = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const reconnectEnabledRef = useRef(false);
  const reconnectInProgressRef = useRef(false);

  function sendCommand(characteristic: BluetoothGattCharacteristicLike, command: string) {
    return characteristic.writeValue(new TextEncoder().encode(command));
  }

  async function releasePointStream(sendStopCommand: boolean) {
    const stream = pointStreamRef.current;
    if (!stream) {
      return;
    }

    let stopError: unknown = null;
    if (sendStopCommand) {
      try {
        await sendCommand(stream.controlCharacteristic, 'STOP');
      } catch (error) {
        stopError = error;
      }
    }

    pointStreamRef.current = null;
    stream.pointsCharacteristic.removeEventListener('characteristicvaluechanged', stream.listener);
    try {
      await stream.pointsCharacteristic.stopNotifications();
    } catch (error) {
      console.error('Could not stop Bluetooth point notifications.', error);
      if (stopError === null) {
        stopError = error;
      }
    }

    if (stopError !== null) {
      throw stopError;
    }
  }

  async function disconnectScanner() {
    reconnectEnabledRef.current = false;
    reconnectAttemptsRef.current = 0;
    if (reconnectTimeoutRef.current !== null) {
      window.clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }

    let disconnectError: unknown = null;
    try {
      await releasePointStream(true);
    } catch (error) {
      disconnectError = error;
      console.error('Could not send the ESP32 stop command before disconnecting.', error);
    }

    const stream = pointStreamRef.current;
    if (stream) {
      stream.pointsCharacteristic.removeEventListener('characteristicvaluechanged', stream.listener);
      pointStreamRef.current = null;
    }
    const device = deviceRef.current;
    if (device) {
      const disconnectListener = disconnectListenerRef.current;
      if (disconnectListener) {
        device.removeEventListener('gattserverdisconnected', disconnectListener);
      }
      deviceRef.current = null;
      disconnectListenerRef.current = null;
      if (device.gatt?.connected) {
        device.gatt.disconnect();
      }
    }
    serverRef.current = null;
    setConnectedDeviceId(null);
    setDeviceName('');
    setConnectionState('disconnected');
    setConnectionError(
      disconnectError === null
        ? null
        : getErrorMessage(disconnectError, 'The ESP32 scan could not be stopped before disconnecting.')
    );
  }

  function scheduleReconnect(device: BluetoothDeviceLike) {
    if (
      !reconnectEnabledRef.current ||
      reconnectInProgressRef.current ||
      reconnectTimeoutRef.current !== null ||
      deviceRef.current?.id !== device.id
    ) {
      return;
    }

    const delay = Math.min(1000 * 2 ** reconnectAttemptsRef.current, 10000);
    reconnectAttemptsRef.current += 1;
    reconnectTimeoutRef.current = window.setTimeout(() => {
      reconnectTimeoutRef.current = null;
      void reconnectDevice(device);
    }, delay);
  }

  async function reconnectDevice(device: BluetoothDeviceLike) {
    if (!reconnectEnabledRef.current || deviceRef.current?.id !== device.id || !device.gatt) {
      return;
    }

    reconnectInProgressRef.current = true;
    try {
      const server = await device.gatt.connect();
      if (!reconnectEnabledRef.current || deviceRef.current?.id !== device.id) {
        if (device.gatt.connected) {
          device.gatt.disconnect();
        }
        return;
      }
      if (!server.connected) {
        throw new Error('The Bluetooth device did not re-establish its connection.');
      }

      serverRef.current = server;
      if (reconnectTimeoutRef.current !== null) {
        window.clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      reconnectAttemptsRef.current = 0;
      setConnectionState('connected');
      setConnectionError(null);
    } catch (error) {
      reconnectInProgressRef.current = false;
      if (!reconnectEnabledRef.current || deviceRef.current?.id !== device.id) {
        return;
      }
      console.error('Could not reconnect to the Bluetooth scanner; retrying.', error);
      setConnectionState('connecting');
      setConnectionError(
        `Bluetooth connection lost; retrying. ${getErrorMessage(error, 'Reconnect failed.')}`
      );
      scheduleReconnect(device);
    } finally {
      reconnectInProgressRef.current = false;
    }
  }

  async function connectDevice(device: BluetoothDeviceLike) {
    if (!device.gatt) {
      setConnectionError('This device does not support Bluetooth Low Energy connections.');
      return;
    }

    if (deviceRef.current?.id === device.id && device.gatt.connected) {
      reconnectAttemptsRef.current = 0;
      if (reconnectTimeoutRef.current !== null) {
        window.clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      setConnectionState('connected');
      setConnectionError(null);
      return;
    }
    if (deviceRef.current) {
      await disconnectScanner();
    }

    setConnectionState('connecting');
    setConnectionError(null);
    try {
      const server = await device.gatt.connect();
      if (!server.connected) {
        throw new Error('The Bluetooth device did not establish a connection.');
      }
      serverRef.current = server;

      const handleDisconnected = () => {
        if (deviceRef.current?.id === device.id) {
          const stream = pointStreamRef.current;
          if (stream) {
            stream.pointsCharacteristic.removeEventListener(
              'characteristicvaluechanged',
              stream.listener
            );
            void stream.pointsCharacteristic.stopNotifications().catch((error: unknown) => {
              console.error('Could not stop notifications after Bluetooth disconnected.', error);
            });
            pointStreamRef.current = null;
            stream.onDisconnected();
          }
          serverRef.current = null;
          setConnectionState('connecting');
          setConnectionError('Bluetooth connection lost; reconnecting to the scanner.');
          scheduleReconnect(device);
        }
      };
      reconnectEnabledRef.current = true;
      reconnectAttemptsRef.current = 0;
      deviceRef.current = device;
      disconnectListenerRef.current = handleDisconnected;
      device.addEventListener('gattserverdisconnected', handleDisconnected);
      setConnectedDeviceId(device.id);
      setDeviceName(device.name || 'Unnamed Bluetooth device');
      setConnectionState('connected');
    } catch (error) {
      console.error('Could not connect to the Bluetooth scanner.', error);
      setConnectionState('error');
      setConnectionError(getErrorMessage(error, 'The Bluetooth scanner could not be connected.'));
    }
  }

  async function startPointStream(
    onPoints: (points: CylindricalPoint[]) => void,
    onError: (message: string) => void,
    onDisconnected: () => void
  ) {
    const server = serverRef.current;
    if (!server?.connected) {
      throw new Error('Connect to the Bluetooth scanner before starting a scan.');
    }
    if (pointStreamRef.current) {
      await releasePointStream(true);
    }

    const service = await server.getPrimaryService(SCANNER_SERVICE_UUID);
    const pointsCharacteristic = await service.getCharacteristic(POINTS_CHARACTERISTIC_UUID);
    const controlCharacteristic = await service.getCharacteristic(CONTROL_CHARACTERISTIC_UUID);
    const listener: EventListener = (event) => {
      const value = (event.target as BluetoothGattCharacteristicLike | null)?.value;
      if (!value || value.byteLength === 0) {
        return;
      }
      if (value.byteLength % 12 !== 0) {
        onError('The scanner sent an invalid point packet; expected three 32-bit floats per point.');
        return;
      }

      const points: CylindricalPoint[] = [];
      for (let offset = 0; offset < value.byteLength; offset += 12) {
        const radius = value.getFloat32(offset, true);
        const thetaDegrees = value.getFloat32(offset + 4, true);
        const z = value.getFloat32(offset + 8, true);
        if (![radius, thetaDegrees, z].every(Number.isFinite) || radius < 0) {
          onError('The scanner sent an invalid coordinate (radius must be nonnegative).');
          return;
        }
        points.push({ radius, thetaDegrees, z });
      }
      onPoints(points);
    };

    pointsCharacteristic.addEventListener('characteristicvaluechanged', listener);
    pointStreamRef.current = {
      pointsCharacteristic,
      controlCharacteristic,
      listener,
      onDisconnected,
    };
    try {
      await pointsCharacteristic.startNotifications();
      await sendCommand(controlCharacteristic, 'START');
    } catch (error) {
      try {
        await releasePointStream(false);
      } catch (cleanupError) {
        console.error('Could not clean up a failed Bluetooth scan start.', cleanupError);
      }
      throw error;
    }
  }

  async function pausePointStream() {
    const stream = pointStreamRef.current;
    if (!stream) {
      throw new Error('There is no active Bluetooth scan to pause.');
    }
    await sendCommand(stream.controlCharacteristic, 'PAUSE');
  }

  async function resumePointStream() {
    const stream = pointStreamRef.current;
    if (!stream) {
      throw new Error('There is no active Bluetooth scan to resume.');
    }
    await sendCommand(stream.controlCharacteristic, 'RESUME');
  }

  async function stopPointStream() {
    await releasePointStream(true);
  }

  useEffect(() => () => {
    reconnectEnabledRef.current = false;
    if (reconnectTimeoutRef.current !== null) {
      window.clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }
    const device = deviceRef.current;
    if (device) {
      if (disconnectListenerRef.current) {
        device.removeEventListener('gattserverdisconnected', disconnectListenerRef.current);
      }
      if (device.gatt?.connected) {
        device.gatt.disconnect();
      }
    }
    const stream = pointStreamRef.current;
    if (stream) {
      stream.pointsCharacteristic.removeEventListener('characteristicvaluechanged', stream.listener);
      void stream.pointsCharacteristic.stopNotifications().catch((error: unknown) => {
        console.error('Could not clean up Bluetooth point notifications.', error);
      });
      pointStreamRef.current = null;
    }
  }, []);

  return (
    <BluetoothConnectionContext.Provider
      value={{
        connectionState,
        connectedDeviceId,
        deviceName,
        connectionError,
        connectDevice,
        disconnectScanner,
        startPointStream,
        pausePointStream,
        resumePointStream,
        stopPointStream,
      }}
    >
      {children}
    </BluetoothConnectionContext.Provider>
  );
}
