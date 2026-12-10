import { EventEmitter } from 'node:events';
import type { AlertIncident, AlertRule } from '../types.js';

export type AlertLifecycleEvent = {
  type: 'firing' | 'acknowledged' | 'resolved';
  incident: AlertIncident;
  rule?: AlertRule;
  previousStatus?: string;
};

export const alertEvents = new EventEmitter();
alertEvents.setMaxListeners(50);
