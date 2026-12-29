import { createContext, useContext } from 'react'
import type { CylindricalPoint } from './coordinateUtils'

export const SCANNER_SERVICE_UUID = '7b6f1000-7a2d-4c3b-9a6e-1a2b3c4d5e6f';

export type BluetoothGattServerLike = {
  connected: boolean;
  getPrimaryService: (serviceUuid: string) => Promise<BluetoothGattServiceLike>;
};

export type BluetoothGattServiceLike = {
  getCharacteristic: (characteristicUuid: string) => Promise<BluetoothGattCharacteristicLike>;
};

export type BluetoothGattCharacteristicLike = EventTarget & {
  value: DataView | null;
  startNotifications: () => Promise<BluetoothGattCharacteristicLike>;
  stopNotifications: () => Promise<BluetoothGattCharacteristicLike>;
  writeValue: (value: Uint8Array) => Promise<void>;
};

export type BluetoothGattLike = {
  connected: boolean;
  connect: () => Promise<BluetoothGattServerLike>;
  disconnect: () => void;
};

export type BluetoothDeviceLike = EventTarget & {
  id: string;
  name?: string | null;
  gatt: BluetoothGattLike | null;
  forget?: () => Promise<void>;
};

export type BluetoothConnectionState = 'idle' | 'connecting' | 'connected' | 'disconnected' | 'error';

export type BluetoothConnectionContextValue = {
  connectionState: BluetoothConnectionState;
  connectedDeviceId: string | null;
  deviceName: string;
  connectionError: string | null;
  connectDevice: (device: BluetoothDeviceLike) => Promise<void>;
  disconnectScanner: () => Promise<void>;
  startPointStream: (
    onPoints: (points: CylindricalPoint[]) => void,
    onError: (message: string) => void,
    onDisconnected: () => void
  ) => Promise<void>;
  pausePointStream: () => Promise<void>;
  resumePointStream: () => Promise<void>;
  stopPointStream: () => Promise<void>;
};

export const BluetoothConnectionContext = createContext<BluetoothConnectionContextValue | null>(null);

export function useBluetoothConnection(): BluetoothConnectionContextValue {
  const context = useContext(BluetoothConnectionContext);
  if (!context) {
    throw new Error('useBluetoothConnection must be used within BluetoothConnectionProvider.');
  }
  return context;
}
