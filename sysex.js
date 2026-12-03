/**
 * Yamaha DG60FX-112 / DG-Stomp SysEx Codec & Storage Helpers
 * Handles 148-byte single-patch encoding/decoding, built-in base frame generation,
 * and IndexedDB multi-packet full bulk backups.
 */

const PATCH_PACKET_LENGTH = 148;

// Header bytes 0..17 ("F0 43 7D 00 01 0C D G F 1 U O N E 00 00 7F 7F")
const PATCH_HEADER_BYTES = Object.freeze([
  0xf0, 0x43, 0x7d, 0x00, 0x01, 0x0c,
  0x44, 0x47, 0x46, 0x31, 0x55, 0x4f, 0x4e, 0x45,
  0x00, 0x00, 0x7f, 0x7f
]);

const CONTROLLER_BASE = 74;
const CONTROLLER_SLOT_SIZE = 8;
const CONTROLLER_COUNT = 8;

const CTRL_SLOT_OFFSETS = Array.from({ length: CONTROLLER_COUNT }, (_, i) => {
  const base = CONTROLLER_BASE + i * CONTROLLER_SLOT_SIZE;
  return {
    slot: i + 1,
    source: [base, base + 1],
    target: [base + 2, base + 3],
    min: [base + 4, base + 5],
    max: [base + 6, base + 7]
  };
});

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
  controllers: CTRL_SLOT_OFFSETS,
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

const CTRL_TARGETS = {
  0x00: "off",
  0x01: "uua",
  0x02: "bpr",
  0x03: "apr",
  0x04: "are",
  0x05: "tre",
  0x06: "mmd",
  0x07: "bas",
  0x08: "pre",
  0x09: "cp",
  0x0a: "spd",
  0x0b: "dpt",
  0x0c: "sp2",
  0x0d: "dp2",
  0x0e: "ti",
  0x0f: "fb",
  0x10: "le",
  0x11: "re"
};

const CTRL_TARGET_LABELS = {
  off: "OFF",
  uua: "Wah pedal [UUA]",
  bpr: "Volume (pre preamp) [b.Pr]",
  apr: "Volume (post preamp) [A.Pr]",
  are: "Volume (post reverb) [A.rE]",
  tre: "Tone Control (treble) [trE]",
  mmd: "Tone Control (middle) [nnd]",
  bas: "Tone Control (bass) [bAS]",
  pre: "Tone Control (presence) [PrE]",
  cp: "Compressor Setting [CP]",
  spd: "Mod Effect's Speed [SPd]",
  dpt: "Mod Effect's Depth [dPt]",
  sp2: "Mod Effect's 2ry Speed [SP2]",
  dp2: "Mod Effect's 2ry Depth [dP2]",
  ti: "Delay time [ti]",
  fb: "Delay feedback [Fb]",
  le: "Delay level [LE]",
  re: "Reverb Level [rE]"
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

const REVERSE_CTRL_TARGETS = Object.fromEntries(
  Object.entries(CTRL_TARGETS).map(([code, key]) => [key, Number(code)])
);

const REVERSE_CTRL_TARGET_LABELS = Object.fromEntries(
  Object.entries(CTRL_TARGET_LABELS).map(([key, label]) => [label, REVERSE_CTRL_TARGETS[key]])
);

function createBasePatchBytes() {
  const bytes = new Uint8Array(PATCH_PACKET_LENGTH);
  bytes.fill(0x30); // '0' for all data/reserved positions
  bytes.set(PATCH_HEADER_BYTES, 0);

  // Default controller max values to 10.0 ("64" = 100 tenths)
  for (const slotDef of OFFSETS.controllers) {
    bytes[slotDef.max[0]] = 0x36; // '6'
    bytes[slotDef.max[1]] = 0x34; // '4'
  }

  bytes[PATCH_PACKET_LENGTH - 1] = 0xf7;
  updateChecksum(bytes);
  return bytes;
}

function clampRawByte(raw) {
  return Math.max(0, Math.min(255, Math.round(Number(raw) || 0)));
}

function clampDisplay10(value) {
  return Math.max(0, Math.min(10, Number(value) || 0));
}

function rawToDisplay10(raw) {
  const r = clampRawByte(raw);
  if (r <= 0) return 0;
  if (r >= 255) return 10;

  const tenths = Math.floor((r * 100) / 255);
  return Math.max(0, Math.min(100, tenths)) / 10;
}

function display10ToRaw(value) {
  const clamped = clampDisplay10(value);
  const tenths = Math.round(clamped * 10);

  if (tenths <= 0) return 0;
  if (tenths >= 100) return 255;

  const raw = Math.round(((tenths + 0.5) / 100) * 255);
  return clampRawByte(raw);
}

function toScale10Tuple(raw) {
  const r = clampRawByte(raw);
  return [r, rawToDisplay10(r)];
}

/**
 * Accepts either [rawByte, displayDecimal] or a plain human-readable decimal (e.g. 4.9 or 10).
 * Returns a normalized [rawByte, displayDecimal] tuple.
 */
function normalizeScale10Entry(entry, fallbackDecimal = 0) {
  if (Array.isArray(entry) && entry.length > 0) {
    const raw = clampRawByte(entry[0]);
    const display =
      typeof entry[1] === "number" && !Number.isNaN(entry[1])
        ? Math.round(clampDisplay10(entry[1]) * 10) / 10
        : rawToDisplay10(raw);
    return [raw, display];
  }
  if (typeof entry === "number" && !Number.isNaN(entry)) {
    const raw = display10ToRaw(entry);
    return [raw, Math.round(clampDisplay10(entry) * 10) / 10];
  }
  const raw = display10ToRaw(fallbackDecimal);
  return [raw, rawToDisplay10(raw)];
}

function readHexBytePair(bytes, [hiIdx, loIdx]) {
  if (!bytes || hiIdx < 0 || loIdx >= bytes.length) return 0;
  const hexPair = String.fromCharCode(bytes[hiIdx], bytes[loIdx]);
  const parsed = parseInt(hexPair, 16);
  return Number.isNaN(parsed) ? 0 : clampRawByte(parsed);
}

function writeHexBytePair(bytes, [hiIdx, loIdx], rawValue) {
  if (!bytes || hiIdx < 0 || loIdx >= bytes.length) return;
  const safe = clampRawByte(rawValue);
  const hexPair = safe.toString(16).padStart(2, "0").toUpperCase();
  bytes[hiIdx] = hexPair.charCodeAt(0);
  bytes[loIdx] = hexPair.charCodeAt(1);
}

function decodeScale10Tuple(bytes, pair) {
  const raw = readHexBytePair(bytes, pair);
  return [raw, rawToDisplay10(raw)];
}

function encodeScale10(bytes, pair, entry) {
  const [raw] = normalizeScale10Entry(entry, 0);
  writeHexBytePair(bytes, pair, raw);
}

function isValidCtrlSource(source) {
  const n = Number(source);
  if (!Number.isInteger(n)) return false;
  return n === 0 || (n >= 1 && n <= 31) || (n >= 64 && n <= 95);
}

function normalizeCtrlSource(source, fallback = 0) {
  if (typeof source === "string") {
    const trimmed = source.trim().toUpperCase();
    if (trimmed === "EP") return 0;
    const ccMatch = trimmed.match(/^CC\s*(\d+)$/);
    if (ccMatch) {
      const parsed = Number(ccMatch[1]);
      return isValidCtrlSource(parsed) ? parsed : fallback;
    }
  }
  const n = Math.round(Number(source));
  return isValidCtrlSource(n) ? n : fallback;
}

function formatCtrlSourceLabel(source) {
  const n = Number(source);
  if (n === 0) return "EP";
  if (isValidCtrlSource(n)) return `CC ${n}`;
  return `Invalid (${source})`;
}

function decodeCtrlTarget(bytes, pair) {
  const code = readHexBytePair(bytes, pair);
  const key = CTRL_TARGETS[code] ?? `unknown_0x${code.toString(16).toUpperCase().padStart(2, "0")}`;
  return {
    code,
    key,
    label: CTRL_TARGET_LABELS[key] ?? key
  };
}

function encodeCtrlTarget(bytes, pair, targetOrCode) {
  let code = 0;

  if (targetOrCode && typeof targetOrCode === "object") {
    if (typeof targetOrCode.key === "string" && targetOrCode.key in REVERSE_CTRL_TARGETS) {
      code = REVERSE_CTRL_TARGETS[targetOrCode.key];
    } else if (typeof targetOrCode.code === "number") {
      code = targetOrCode.code;
    }
  } else if (typeof targetOrCode === "number") {
    code = targetOrCode;
  } else if (typeof targetOrCode === "string") {
    const trimmed = targetOrCode.trim();
    if (trimmed in REVERSE_CTRL_TARGETS) {
      code = REVERSE_CTRL_TARGETS[trimmed];
    } else if (trimmed in REVERSE_CTRL_TARGET_LABELS) {
      code = REVERSE_CTRL_TARGET_LABELS[trimmed];
    } else if (/^unknown_0x[0-9a-f]{2}$/i.test(trimmed)) {
      code = parseInt(trimmed.slice(10), 16);
    } else if (/^0x[0-9a-f]+$/i.test(trimmed)) {
      code = parseInt(trimmed, 16);
    } else {
      code = Number(trimmed);
    }
  }

  writeHexBytePair(bytes, pair, Number.isFinite(code) ? code : 0);
}

// Controller min/max use 0x00..0x64 (0..100 tenths -> 0.0..10.0)
function decodeCtrlRange10(bytes, pair) {
  const raw = Math.min(100, readHexBytePair(bytes, pair));
  return Math.round(raw) / 10;
}

function encodeCtrlRange10(bytes, pair, value) {
  const clamped = clampDisplay10(value);
  const tenths = Math.max(0, Math.min(100, Math.round(clamped * 10)));
  writeHexBytePair(bytes, pair, tenths);
}

function decodeControllers(bytes) {
  return OFFSETS.controllers.map((slotDef) => {
    const source = readHexBytePair(bytes, slotDef.source);
    const target = decodeCtrlTarget(bytes, slotDef.target);
    return {
      slot: slotDef.slot,
      source,
      sourceLabel: formatCtrlSourceLabel(source),
      target: target.key,
      targetCode: target.code,
      targetLabel: target.label,
      min: decodeCtrlRange10(bytes, slotDef.min),
      max: decodeCtrlRange10(bytes, slotDef.max)
    };
  });
}

function encodeControllers(bytes, controllers) {
  if (!Array.isArray(controllers)) return;

  for (let i = 0; i < OFFSETS.controllers.length; i++) {
    const slotDef = OFFSETS.controllers[i];
    const ctrl = controllers.find((c) => c && c.slot === slotDef.slot) ?? controllers[i];
    if (!ctrl) continue;

    const safeSource = normalizeCtrlSource(ctrl.source, 0);
    writeHexBytePair(bytes, slotDef.source, safeSource);
    encodeCtrlTarget(bytes, slotDef.target, ctrl.target ?? ctrl.targetCode);
    encodeCtrlRange10(bytes, slotDef.min, ctrl.min ?? 0);
    encodeCtrlRange10(bytes, slotDef.max, ctrl.max ?? 10);
  }
}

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
    gain: decodeScale10Tuple(u8, OFFSETS.gain),
    master: decodeScale10Tuple(u8, OFFSETS.master),
    treble: decodeScale10Tuple(u8, OFFSETS.treble),
    middle: decodeScale10Tuple(u8, OFFSETS.middle),
    bass: decodeScale10Tuple(u8, OFFSETS.bass),
    presence: decodeScale10Tuple(u8, OFFSETS.presence),
    compEnable: decodeBool(u8, OFFSETS.compEnable),
    compVal: decodeScale10Tuple(u8, OFFSETS.compVal),
    modEnable: decodeBool(u8, OFFSETS.modEnable),
    modType: decodeEnum(u8, OFFSETS.modType, ENUM_MAPS.modType),
    modSpeed: decodeScale10Tuple(u8, OFFSETS.modSpeed),
    modDepth: decodeScale10Tuple(u8, OFFSETS.modDepth),
    modParam3: decodeScale10Tuple(u8, OFFSETS.modParam3),
    modParam4: decodeScale10Tuple(u8, OFFSETS.modParam4),
    delayEnable: decodeBool(u8, OFFSETS.delayEnable),
    delayType: decodeEnum(u8, OFFSETS.delayType, ENUM_MAPS.delayType),
    delayTime: decodeScale10Tuple(u8, OFFSETS.delayTime),
    delayFeedback: decodeScale10Tuple(u8, OFFSETS.delayFeedback),
    delayLevel: decodeScale10Tuple(u8, OFFSETS.delayLevel),
    reverbEnable: decodeBool(u8, OFFSETS.reverbEnable),
    reverbType: decodeEnum(u8, OFFSETS.reverbType, ENUM_MAPS.reverbType),
    reverbLevel: decodeScale10Tuple(u8, OFFSETS.reverbLevel),
    spSimEnable: decodeBool(u8, OFFSETS.spSimEnable),
    spSimType: decodeEnum(u8, OFFSETS.spSimType, ENUM_MAPS.spSimType),
    controllers: decodeControllers(u8)
  };
}

function jsonToSysEx(preset, templateBytes = null) {
  const baseBytes =
    templateBytes && templateBytes.length === PATCH_PACKET_LENGTH
      ? new Uint8Array(templateBytes)
      : createBasePatchBytes();

  encodeEnum(baseBytes, OFFSETS.ampMode, preset.ampMode, REVERSE_ENUMS.ampMode, "0");
  encodeScale10(baseBytes, OFFSETS.gain, preset.gain);
  encodeScale10(baseBytes, OFFSETS.master, preset.master);
  encodeScale10(baseBytes, OFFSETS.treble, preset.treble);
  encodeScale10(baseBytes, OFFSETS.middle, preset.middle);
  encodeScale10(baseBytes, OFFSETS.bass, preset.bass);
  encodeScale10(baseBytes, OFFSETS.presence, preset.presence);
  encodeBool(baseBytes, OFFSETS.compEnable, preset.compEnable);
  encodeScale10(baseBytes, OFFSETS.compVal, preset.compVal);
  encodeBool(baseBytes, OFFSETS.modEnable, preset.modEnable);
  encodeEnum(baseBytes, OFFSETS.modType, preset.modType, REVERSE_ENUMS.modType, "0");
  encodeScale10(baseBytes, OFFSETS.modSpeed, preset.modSpeed);
  encodeScale10(baseBytes, OFFSETS.modDepth, preset.modDepth);
  encodeScale10(baseBytes, OFFSETS.modParam3, preset.modParam3);
  encodeScale10(baseBytes, OFFSETS.modParam4, preset.modParam4);
  encodeBool(baseBytes, OFFSETS.delayEnable, preset.delayEnable);
  encodeEnum(baseBytes, OFFSETS.delayType, preset.delayType, REVERSE_ENUMS.delayType, "0");
  encodeScale10(baseBytes, OFFSETS.delayTime, preset.delayTime);
  encodeScale10(baseBytes, OFFSETS.delayFeedback, preset.delayFeedback);
  encodeScale10(baseBytes, OFFSETS.delayLevel, preset.delayLevel);
  encodeBool(baseBytes, OFFSETS.reverbEnable, preset.reverbEnable);
  encodeEnum(baseBytes, OFFSETS.reverbType, preset.reverbType, REVERSE_ENUMS.reverbType, "0");
  encodeScale10(baseBytes, OFFSETS.reverbLevel, preset.reverbLevel);
  encodeBool(baseBytes, OFFSETS.spSimEnable, preset.spSimEnable);
  encodeEnum(baseBytes, OFFSETS.spSimType, preset.spSimType, REVERSE_ENUMS.spSimType, "0");
  encodeControllers(baseBytes, preset.controllers);

  baseBytes[0] = 0xf0;
  baseBytes[baseBytes.length - 1] = 0xf7;
  updateChecksum(baseBytes);
  return baseBytes;
}

// ============================================================================
// Optional Template & Multi-Packet Bulk Backup Persistence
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
  return rec ? new Uint8Array(rec.bytes) : createBasePatchBytes();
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
  PATCH_PACKET_LENGTH,
  OFFSETS,
  ENUM_MAPS,
  CTRL_TARGETS,
  CTRL_TARGET_LABELS,
  createBasePatchBytes,
  isValidCtrlSource,
  normalizeCtrlSource,
  formatCtrlSourceLabel,
  rawToDisplay10,
  display10ToRaw,
  toScale10Tuple,
  normalizeScale10Entry,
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
