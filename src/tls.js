import fs from 'node:fs';
import path from 'node:path';
import selfsigned from 'selfsigned';

export async function ensureTlsCredentials(certsDir, localIp) {
  fs.mkdirSync(certsDir, { recursive: true });
  const keyPath = path.join(certsDir, 'server.key');
  const certPath = path.join(certsDir, 'server.crt');
  const ipPath = path.join(certsDir, 'server.ip');

  const existingIp = fs.existsSync(ipPath) ? fs.readFileSync(ipPath, 'utf8').trim() : '';
  if (fs.existsSync(keyPath) && fs.existsSync(certPath) && existingIp === localIp) {
    return {
      key: fs.readFileSync(keyPath, 'utf8'),
      cert: fs.readFileSync(certPath, 'utf8'),
    };
  }

  const altNames = [
    { type: 2, value: 'localhost' },
    { type: 7, ip: '127.0.0.1' },
  ];
  if (localIp && localIp !== '127.0.0.1') {
    altNames.push({ type: 7, ip: localIp });
  }

  const attrs = [{ name: 'commonName', value: localIp || 'localhost' }];
  const pems = await Promise.resolve(
    selfsigned.generate(attrs, {
      days: 365,
      keySize: 2048,
      algorithm: 'sha256',
      extensions: [
        { name: 'basicConstraints', cA: false },
        { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
        { name: 'subjectAltName', altNames },
      ],
    })
  );

  fs.writeFileSync(keyPath, pems.private, 'utf8');
  fs.writeFileSync(certPath, pems.cert, 'utf8');
  fs.writeFileSync(ipPath, localIp || '', 'utf8');

  return { key: pems.private, cert: pems.cert };
}
