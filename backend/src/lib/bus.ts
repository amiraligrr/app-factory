import { EventEmitter } from 'node:events';

/** Central in-process event bus for UI streams, Telegram notifications and automation. */
export const bus = new EventEmitter();
bus.setMaxListeners(80);
