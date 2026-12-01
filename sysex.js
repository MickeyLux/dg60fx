/**
 * Yamaha DG60FX-112 / DG-Stomp SysEx Codec & Storage Helpers
 * Handles 148-byte single-patch encoding/decoding, template persistence,
 * and IndexedDB multi-packet full bulk backups.
 */

const OFFSETS = {
  ampMode: 19,
  gain: [22, 23],
  master: [24, 25],
  treble: [26, 27],
  middle: [28, 29],
  bass: [30, 31],
  presence: [32, 33],
  compEnable: 35,
  compVal: [36, 37],
  modEnable: 39,
  modType: 41,
  modSpeed: [42, 43],
  modDepth: [44, 45],
  modParam3: [46, 47],
  modParam4: [48, 49],
  delayEnable: 51,
  delayType: 53,
  delayTime: [54, 55],
  delayFeedback: [56, 57],
  delayLevel: [58, 59],
  reverbEnable: 63,
  reverbType: 65,
  reverbLevel: [66, 67],
  spSimEnable: 71,
  spSimType: 73,
  checksum: 146
};

// Note: index.html uses <option value="Tape">Tape Echo</option>
const ENUM_MAPS = {
  ampMode: {
    "0": "Lead 1",
    "1": "Lead 2",
    "2": "Drive 1",
    "3": "Drive 2",
    "4": "Crunch 1",
    "5": "Crunch 2",
    "6": "Clean 1",
    "7": "Clean 2"
  },
  modType: {
    "0": "Chorus",
    "1": "Flanger",
    "2": "Phaser",
    "3": "Rotary",
    "4": "Tremolo"
  },
  delayType: {
    "0": "Digital",
    "1": "Tape"
  },
  reverbType: {
    "0": "Spring",
    "1": "Hall",
    "2": "Plate"
  },
  spSimType: {
    "0": "A42",
    "1": "b42",
    "2": "m42",
    "3": "Y42",
    "4": "H42",
    "5": "A22",
    "6": "b22",
    "7": "m22",
    "8": "Y22",
    "9": "H22",
    "10": "A12",
    "11": "m12",
    "12": "Y12",
    "13": "H12",
    "14": "410",
    "15": "210"
  }
};

function invertMap(obj) {
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [v, k]));
}

const REVERSE_ENUMS = {
  ampMode: invertMap(ENUM_MAPS.ampMode),
  modType: invertMap(ENUM_MAPS.modType),
  delayType: { ...invertMap(ENUM_MAPS.delayType), "Tape Echo": "1" },
  reverbType: invertMap(ENUM_MAPS.reverbType),
  spSimType: invertMap(ENUM_MAPS.spSimType)
};

function valueToRawMidpoint(value) {
  const clamped = Math.max(0, Math.min(10, Number(value) || 0));
  const tenths = Math.round(clamped * 10);

  if (tenths === 0) return 0;
  if (tenths === 100) return 255;

  const raw = Math.round(((tenths + 0.5) / 101) * 255);
  return Math.max(0, Math.min(255, raw));
}

function decodeScale10(bytes, [hiIdx, loIdx]) {
  if (!bytes || hiIdx < 0 || loIdx >= bytes.length) return 0;

  const hexPair = String.fromCharCode(bytes[hiIdx], bytes[loIdx]);
  const raw = parseInt(hexPair, 16);

  if (Number.isNaN(raw)) return 0;
  if (raw <= 0) return 0;
  if (raw >= 255) return 10;

  const tenths = Math.floor(((raw + 0.5) / 256) * 101);
  const clampedTenths = Math.max(0, Math.min(100, tenths));

  return Math.round(clampedTenths) / 10;
}

function encodeScale10(bytes, [hiIdx, loIdx], value) {
  if (!bytes || hiIdx < 0 || loIdx >= bytes.length) return;

  const raw = valueToRawMidpoint(value);
  const hexPair = raw.toString(16).padStart(2, "0").toUpperCase();

  bytes[hiIdx] = hexPair.charCodeAt(0);
  bytes[loIdx] = hexPair.charCodeAt(1);
}

/*
function decodeScale10(bytes, [hiIdx, loIdx]) {
  const hexPair = String.fromCharCode(bytes[hiIdx], bytes[loIdx]);
  const raw = parseInt(hexPair, 16);
  if (Number.isNaN(raw)) return 0;
  return Math.round(((raw / 255) * 10) * 10) / 10;
}

function encodeScale10(bytes, [hiIdx, loIdx], value) {
  const clamped = Math.max(0, Math.min(10, Number(value) || 0));
  const raw = Math.round((clamped / 10) * 255);
  const hexPair = raw.toString(16).padStart(2, "0").toUpperCase();
  bytes[hiIdx] = hexPair.charCodeAt(0);
  bytes[loIdx] = hexPair.charCodeAt(1);
}
*/

function decodeBool(bytes, idx) {
  return bytes[idx] === 0x31; // '1'
}

function encodeBool(bytes, idx, enabled) {
  bytes[idx] = enabled ? 0x31 : 0x30; // '1' : '0'
}

function decodeEnum(bytes, idx, map) {
  const ch = String.fromCharCode(bytes[idx]);
  return map[ch] ?? ch;
}

function encodeEnum(bytes, idx, value, reverseMap, fallbackChar = "0") {
  const ch = reverseMap[value] ?? (typeof value === "string" && value.length === 1 ? value : fallbackChar);
  bytes[idx] = ch.charCodeAt(0);
}

// Recompute checksum at offset 146 so checksum + covered range stays invariant mod 128
function updateChecksum(bytes) {
    const chkIdx = OFFSETS.checksum;
    let sum = 0;
    for (let i = 6; i < bytes.length - 2; i++) {
        if (i === chkIdx) continue;
        sum = (sum + bytes[i]) & 0x7f;
    }
    bytes[chkIdx] = (-sum) & 0x7f;
}

function sysExToJson(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return {
    ampMode: decodeEnum(u8, OFFSETS.ampMode, ENUM_MAPS.ampMode),
    gain: decodeScale10(u8, OFFSETS.gain),
    master: decodeScale10(u8, OFFSETS.master),
    treble: decodeScale10(u8, OFFSETS.treble),
    middle: decodeScale10(u8, OFFSETS.middle),
    bass: decodeScale10(u8, OFFSETS.bass),
    presence: decodeScale10(u8, OFFSETS.presence),
    compEnable: decodeBool(u8, OFFSETS.compEnable),
    compVal: decodeScale10(u8, OFFSETS.compVal),
    modEnable: decodeBool(u8, OFFSETS.modEnable),
    modType: decodeEnum(u8, OFFSETS.modType, ENUM_MAPS.modType),
    modSpeed: decodeScale10(u8, OFFSETS.modSpeed),
    modDepth: decodeScale10(u8, OFFSETS.modDepth),
    modParam3: decodeScale10(u8, OFFSETS.modParam3),
    modParam4: decodeScale10(u8, OFFSETS.modParam4),
    delayEnable: decodeBool(u8, OFFSETS.delayEnable),
    delayType: decodeEnum(u8, OFFSETS.delayType, ENUM_MAPS.delayType),
    delayTime: decodeScale10(u8, OFFSETS.delayTime),
    delayFeedback: decodeScale10(u8, OFFSETS.delayFeedback),
    delayLevel: decodeScale10(u8, OFFSETS.delayLevel),
    reverbEnable: decodeBool(u8, OFFSETS.reverbEnable),
    reverbType: decodeEnum(u8, OFFSETS.reverbType, ENUM_MAPS.reverbType),
    reverbLevel: decodeScale10(u8, OFFSETS.reverbLevel),
    spSimEnable: decodeBool(u8, OFFSETS.spSimEnable),
    spSimType: decodeEnum(u8, OFFSETS.spSimType, ENUM_MAPS.spSimType)
  };
}

function jsonToSysEx(preset, templateBytes) {
  const out = new Uint8Array(templateBytes);
  encodeEnum(out, OFFSETS.ampMode, preset.ampMode, REVERSE_ENUMS.ampMode, "0");
  encodeScale10(out, OFFSETS.gain, preset.gain);
  encodeScale10(out, OFFSETS.master, preset.master);
  encodeScale10(out, OFFSETS.treble, preset.treble);
  encodeScale10(out, OFFSETS.middle, preset.middle);
  encodeScale10(out, OFFSETS.bass, preset.bass);
  encodeScale10(out, OFFSETS.presence, preset.presence);
  encodeBool(out, OFFSETS.compEnable, preset.compEnable);
  encodeScale10(out, OFFSETS.compVal, preset.compVal);
  encodeBool(out, OFFSETS.modEnable, preset.modEnable);
  encodeEnum(out, OFFSETS.modType, preset.modType, REVERSE_ENUMS.modType, "0");
  encodeScale10(out, OFFSETS.modSpeed, preset.modSpeed);
  encodeScale10(out, OFFSETS.modDepth, preset.modDepth);
  encodeScale10(out, OFFSETS.modParam3, preset.modParam3);
  encodeScale10(out, OFFSETS.modParam4, preset.modParam4);
  encodeBool(out, OFFSETS.delayEnable, preset.delayEnable);
  encodeEnum(out, OFFSETS.delayType, preset.delayType, REVERSE_ENUMS.delayType, "0");
  encodeScale10(out, OFFSETS.delayTime, preset.delayTime);
  encodeScale10(out, OFFSETS.delayFeedback, preset.delayFeedback);
  encodeScale10(out, OFFSETS.delayLevel, preset.delayLevel);
  encodeBool(out, OFFSETS.reverbEnable, preset.reverbEnable);
  encodeEnum(out, OFFSETS.reverbType, preset.reverbType, REVERSE_ENUMS.reverbType, "0");
  encodeScale10(out, OFFSETS.reverbLevel, preset.reverbLevel);
  encodeBool(out, OFFSETS.spSimEnable, preset.spSimEnable);
  encodeEnum(out, OFFSETS.spSimType, preset.spSimType, REVERSE_ENUMS.spSimType, "0");

  out[0] = 0xf0;
  out[out.length - 1] = 0xf7;
  updateChecksum(out);
  return out;
}

// ============================================================================
// Template & Multi-Packet Bulk Backup Persistence
// ============================================================================

const TEMPLATE_STORAGE_KEY = 'dg60fx_patch_template_v1';
const BULK_DB_NAME = 'dg60fx_bulk_backups_v1';
const BULK_STORE = 'backups';

function saveTemplateBytes(bytes, source = 'File') {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u8.length < 2 || u8[0] !== 0xf0 || u8[u8.length - 1] !== 0xf7) {
    throw new Error('Template SysEx must start with 0xF0 and end with 0xF7.');
  }
  const record = {
    savedAt: new Date().toISOString(),
    source,
    length: u8.length,
    bytes: Array.from(u8)
  };
  localStorage.setItem(TEMPLATE_STORAGE_KEY, JSON.stringify(record));
  return record;
}

function loadTemplateRecord() {
  try {
    const raw = localStorage.getItem(TEMPLATE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.bytes) || parsed.bytes.length < 2) return null;
    return parsed;
  } catch {
    return null;
  }
}

function loadTemplateBytes() {
  const rec = loadTemplateRecord();
  return rec ? new Uint8Array(rec.bytes) : null;
}

function openBulkDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(BULK_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(BULK_STORE)) {
        db.createObjectStore(BULK_STORE, { keyPath: 'id', autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveBulkBackup(packets, label = 'DG60FX Full Backup') {
  const db = await openBulkDb();
  const totalBytes = packets.reduce((sum, p) => sum + p.length, 0);
  const record = {
    label,
    createdAt: new Date().toISOString(),
    packetCount: packets.length,
    totalBytes,
    packets: packets.map((p) => Array.from(p))
  };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(BULK_STORE, 'readwrite');
    const addReq = tx.objectStore(BULK_STORE).add(record);
    addReq.onsuccess = () => resolve({ id: addReq.result, ...record });
    addReq.onerror = () => reject(addReq.error);
  });
}

async function getAllBulkBackups() {
  const db = await openBulkDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(BULK_STORE, 'readonly');
    const req = tx.objectStore(BULK_STORE).getAll();
    req.onsuccess = () => resolve(req.result.reverse());
    req.onerror = () => reject(req.error);
  });
}

async function deleteBulkBackup(id) {
  const db = await openBulkDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(BULK_STORE, 'readwrite');
    const req = tx.objectStore(BULK_STORE).delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function buildBulkSyxBlob(backupRecord) {
  const flat = [];
  for (const pkt of backupRecord.packets || []) {
    for (const b of pkt) flat.push(b);
  }
  return new Blob([new Uint8Array(flat)], { type: 'application/octet-stream' });
}

window.DG60SysEx = {
  sysExToJson,
  jsonToSysEx,
  saveTemplateBytes,
  loadTemplateRecord,
  loadTemplateBytes,
  saveBulkBackup,
  getAllBulkBackups,
  deleteBulkBackup,
  buildBulkSyxBlob
};
