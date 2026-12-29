import os from 'node:os';

const IGNORED_IFACE_REGEX = /^(lo|dummy|veth|docker|br-|virbr|tun|tap|wg|tailscale|zt|rmnet|ccmni|utun)/i;
const PREFERRED_IFACE_REGEX = /(wi-?fi|wlan|en0|eth|ethernet|lan|ap)/i;

function isPrivate172(ip) {
  const parts = ip.split('.').map(Number);
  return parts.length === 4 && parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31;
}

export function detectLocalIPv4() {
  const interfaces = os.networkInterfaces();
  const candidates = [];

  for (const [name, list] of Object.entries(interfaces)) {
    if (!Array.isArray(list)) continue;
    const ignored = IGNORED_IFACE_REGEX.test(name);
    const preferred = PREFERRED_IFACE_REGEX.test(name);

    for (const info of list) {
      if (!info || info.internal) continue;
      const isV4 = info.family === 'IPv4' || info.family === 4;
      if (!isV4 || !info.address || info.address === '127.0.0.1') continue;

      let score = 0;
      if (info.address.startsWith('192.168.')) score += 100;
      else if (info.address.startsWith('10.')) score += 85;
      else if (isPrivate172(info.address)) score += 75;
      else if (!info.address.startsWith('169.254.')) score += 20;
      else score -= 50;

      if (preferred) score += 30;
      if (ignored) score -= 120;

      candidates.push({ ip: info.address, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.ip || '127.0.0.1';
}
