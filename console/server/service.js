// The always-on user service (TASK-CON-008 fills it): `nogg console service enable|disable|status`.
import { NotBuilt } from './not-built.js';

/** @param {{bind: string, port: number}} _options */
export async function enable(_options) {
  throw new NotBuilt('nogg console service enable');
}

export async function disable() {
  throw new NotBuilt('nogg console service disable');
}

export async function status() {
  throw new NotBuilt('nogg console service status');
}
