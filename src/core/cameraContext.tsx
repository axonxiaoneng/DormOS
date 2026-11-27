import React, { createContext, useContext } from 'react';
import {
  useSmartCamera,
  type SmartCameraController,
} from './cameraController';
import { useDormOSCore } from './store';

const CameraContext = createContext<SmartCameraController | null>(null);

export function CameraProvider({ children }: { children: React.ReactNode }) {
  const { state, activePage, stateResetVersion } = useDormOSCore();
  const camera = useSmartCamera(state.human, state.car, {
    isHomeActive: activePage === 'home',
    resetVersion: stateResetVersion,
  });

  return (
    <CameraContext.Provider value={camera}>{children}</CameraContext.Provider>
  );
}

export function useCamera(): SmartCameraController {
  const ctx = useContext(CameraContext);
  if (!ctx) {
    throw new Error('useCamera must be used within CameraProvider');
  }
  return ctx;
}
