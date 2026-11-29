import net from 'node:net';
import { config } from './config.js';

export async function scanBuffer(buffer: Buffer): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const socket = net.createConnection({ host: config.CLAMAV_HOST, port: config.CLAMAV_PORT });
    let reply = '';
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      error ? reject(error) : resolve();
    };
    socket.setTimeout(15_000, () => finish(new Error('Antivirus scan timed out.')));
    socket.on('error', () => finish(new Error('Antivirus scanner is unavailable.')));
    socket.on('connect', () => {
      socket.write(Buffer.from('zINSTREAM\0'));
      const length = Buffer.alloc(4);
      length.writeUInt32BE(buffer.length, 0);
      socket.write(length);
      socket.write(buffer);
      socket.write(Buffer.alloc(4));
    });
    socket.on('data', (chunk) => {
      reply += chunk.toString('utf8');
      if (reply.includes('FOUND')) finish(new Error('Malware detected.'));
      else if (reply.includes('OK')) finish();
      else if (reply.length > 512) finish(new Error('Unexpected scanner response.'));
    });
  });
}
