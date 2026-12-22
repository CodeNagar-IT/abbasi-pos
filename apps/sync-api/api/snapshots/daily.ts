import type { IncomingMessage, ServerResponse } from 'node:http';
import { dispatchVercelRoute } from '../index.js';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await dispatchVercelRoute(req, res, '/api/snapshots/daily');
}
