'use strict';

const crypto = require('crypto');
const path = require('path');

let envLoaded = false;

function loadEnv() {
  if (envLoaded) return;
  envLoaded = true;
  try {
    const dotenv = require('dotenv');
    dotenv.config({
      path: path.resolve(__dirname, '..', '..', '.env'),
      quiet: true,
    });
  } catch {
    // Allow pre-injected environment variables when dotenv is unavailable
  }
}

function parseHexSecret(rawValue, expectedBytes, envName) {
  if (rawValue === undefined || rawValue === null) return null;
  const cleaned = String(rawValue).trim().replace(/^0x/i, '').replace(/[\s:-]/g, '');
  if (!cleaned) return null;
  if (cleaned.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(cleaned)) {
    throw new Error(`${envName} must be a valid hex string`);
  }
  const buf = Buffer.from(cleaned, 'hex');
  if (expectedBytes && buf.length !== expectedBytes) {
    throw new Error(`${envName} must be ${expectedBytes} bytes (got ${buf.length} bytes)`);
  }
  return buf;
}

function getRequiredTextEnv(envName) {
  loadEnv();
  const raw = process.env[envName];
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  return trimmed || null;
}

function getV1ConfigFromEnv() {
  const salt = getRequiredTextEnv('VBOOK_V1_SALT');
  if (!salt) {
    throw new Error('Missing VBOOK_V1_SALT in .env');
  }
  return { salt };
}

function getV2ConfigFromEnv() {
  loadEnv();
  const header = parseHexSecret(process.env.VBOOK_V2_HEADER, 4, 'VBOOK_V2_HEADER');
  const infoPrefix = getRequiredTextEnv('VBOOK_V2_INFO');
  const pepper = parseHexSecret(process.env.VBOOK_V2_PEPPER, 32, 'VBOOK_V2_PEPPER');
  const maskSecret = parseHexSecret(process.env.VBOOK_V2_MASK_SECRET, 32, 'VBOOK_V2_MASK_SECRET');
  return { header, infoPrefix, pepper, maskSecret };
}

function hasFullV2Config(cfg) {
  return Boolean(cfg && cfg.header && cfg.infoPrefix && cfg.pepper && cfg.maskSecret);
}

function getTokenMapFromEnv() {
  const plus = getRequiredTextEnv('VBOOK_TOKEN_PLUS');
  const slash = getRequiredTextEnv('VBOOK_TOKEN_SLASH');
  const eq = getRequiredTextEnv('VBOOK_TOKEN_EQ');
  if (!plus || !slash || !eq) {
    throw new Error('Missing VBOOK_TOKEN_PLUS, VBOOK_TOKEN_SLASH, or VBOOK_TOKEN_EQ in .env');
  }
  return { plus, slash, eq };
}

function encodeTokens(b64, tokenMap = null) {
  const tokens = tokenMap || getTokenMapFromEnv();
  return b64
    .replace(/\+/g, tokens.plus)
    .replace(/\//g, tokens.slash)
    .replace(/=/g, tokens.eq);
}

function decodeTokensToBuffer(rawStr, tokenMap = null) {
  const tokens = tokenMap || getTokenMapFromEnv();
  let str = String(rawStr)
    .split(tokens.plus).join('+')
    .split(tokens.slash).join('/')
    .split(tokens.eq).join('=');

  try {
    str = decodeURIComponent(str);
  } catch {
    // Keep as-is if not percent-encoded
  }

  str = str.replace(/\s+/g, '');
  let cleanB64 = str
    .replace(/[^A-Za-z0-9+/=\-_]/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');

  if (cleanB64.length % 4 === 1) cleanB64 = cleanB64.slice(0, -1);
  cleanB64 += '='.repeat((4 - (cleanB64.length % 4)) % 4);

  return Buffer.from(cleanB64, 'base64');
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest();
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function deriveV2Keys(pepperBuf, infoPrefix, source, author, nonce) {
  const srcBuf = Buffer.from(source, 'utf8');
  const authBuf = Buffer.from(author, 'utf8');
  const baseKey = sha256(Buffer.concat([pepperBuf, srcBuf, authBuf]));
  const info = Buffer.concat([Buffer.from(infoPrefix, 'utf8'), srcBuf, authBuf]);

  const prk = hmacSha256(nonce, baseKey);
  const encKey = hmacSha256(prk, Buffer.concat([info, Buffer.from([0x01])]));
  const macKey = hmacSha256(prk, Buffer.concat([encKey, info, Buffer.from([0x02])]));
  return { encKey, macKey };
}

function applyV2StreamMask(dataBuf, maskSecretBuf, source, author, nonce) {
  const maskSeed = sha256(Buffer.concat([
    maskSecretBuf,
    Buffer.from(source, 'utf8'),
    Buffer.from(author, 'utf8'),
    nonce,
  ]));

  const out = Buffer.allocUnsafe(dataBuf.length);
  const counterBuf = Buffer.allocUnsafe(4);
  let blockIndex = 0;

  for (let offset = 0; offset < dataBuf.length; offset += 32) {
    counterBuf.writeUInt32LE(blockIndex, 0);
    const keystream = sha256(Buffer.concat([maskSeed, counterBuf]));
    const end = Math.min(offset + 32, dataBuf.length);
    for (let i = offset; i < end; i++) {
      out[i] = dataBuf[i] ^ keystream[i - offset];
    }
    blockIndex++;
  }
  return out;
}

function encryptV2Payload(plaintextUtf8, metadata, config = null, tokenMap = null) {
  const cfg = config || getV2ConfigFromEnv();
  if (!hasFullV2Config(cfg)) {
    throw new Error('Missing VBOOK_V2_HEADER, VBOOK_V2_INFO, VBOOK_V2_PEPPER, or VBOOK_V2_MASK_SECRET in .env');
  }

  const source = (metadata.source || '').trim();
  const author = (metadata.author || '').trim();
  const nonce = crypto.randomBytes(16);

  const { encKey, macKey } = deriveV2Keys(cfg.pepper, cfg.infoPrefix, source, author, nonce);
  const plainBuf = Buffer.from(plaintextUtf8, 'utf8');
  const maskedBuf = applyV2StreamMask(plainBuf, cfg.maskSecret, source, author, nonce);

  const cipher = crypto.createCipheriv('aes-256-ctr', encKey, nonce);
  const ciphertext = Buffer.concat([cipher.update(maskedBuf), cipher.final()]);

  const body = Buffer.concat([cfg.header, nonce, ciphertext]);
  const mac = hmacSha256(macKey, body);
  return encodeTokens(Buffer.concat([body, mac]).toString('base64'), tokenMap);
}

function isV2Payload(binData, header = null) {
  if (!header || header.length < 4 || binData.length < 4) return false;
  return binData.subarray(0, 3).equals(header.subarray(0, 3));
}

function decryptV2Payload(binData, source, author, config = null) {
  const cfg = config || getV2ConfigFromEnv();
  if (!hasFullV2Config(cfg)) {
    return { ok: false, error: 'Missing V2 configuration in .env' };
  }
  if (!isV2Payload(binData, cfg.header)) {
    return { ok: false, error: 'Not a V2 payload' };
  }
  if (binData[3] !== cfg.header[3]) {
    return { ok: false, error: `Unsupported crypto version: ${binData[3]}` };
  }
  if (binData.length < 52) {
    return { ok: false, error: 'Invalid V2 payload length' };
  }

  const nonce = binData.subarray(4, 20);
  const body = binData.subarray(0, binData.length - 32);
  const mac = binData.subarray(binData.length - 32);
  const ciphertext = binData.subarray(20, binData.length - 32);

  const { encKey, macKey } = deriveV2Keys(cfg.pepper, cfg.infoPrefix, source, author, nonce);
  const expectedMac = hmacSha256(macKey, body);
  if (!crypto.timingSafeEqual(expectedMac, mac)) {
    return { ok: false, error: 'Integrity check failed' };
  }

  const decipher = crypto.createDecipheriv('aes-256-ctr', encKey, nonce);
  const maskedPlain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const plainBuf = applyV2StreamMask(maskedPlain, cfg.maskSecret, source, author, nonce);
  return { ok: true, buffer: plainBuf };
}

module.exports = {
  loadEnv,
  parseHexSecret,
  getV1ConfigFromEnv,
  getV2ConfigFromEnv,
  hasFullV2Config,
  getTokenMapFromEnv,
  encodeTokens,
  decodeTokensToBuffer,
  encryptV2Payload,
  isV2Payload,
  decryptV2Payload,
};
