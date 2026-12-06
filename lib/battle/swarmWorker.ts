/// <reference lib="webworker" />
import { serveSwarm } from './swarmPool';

/** One worker of the mass free walk's pool (lib/battle/swarmPool.ts). */
self.onmessage = (e: MessageEvent) => serveSwarm(e.data);
