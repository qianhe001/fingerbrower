import type { AegisBridge } from '@shared/ipc-types';

declare global {
  interface Window {
    aegis: AegisBridge;
  }
}

export {};
