/**
 * Yamaha DG60FX-112 Preset Library - Application Logic
 * Handles amp/FX/controller controls, motorized knob animations, live MIDI CC output,
 * preset persistence, searchable dropdown navigation, modal confirmations, and toast notifications.
 */

// ============================================================================
// Constants & Configuration
// ============================================================================

const STORAGE_KEY = 'dg_presets_v5';
const AUTO_HIDE_MS = 3000;
const MIN_KNOB_ANGLE = 210;
const MAX_KNOB_ANGLE = 510;
const KNOB_RAW_DRAG_SENSITIVITY = 1.25; // ~204 px drag spans full 0..255 raw range
const AMP_DRAG_STEP_PX = 25;
const MOTOR_ANIMATION_DURATION_MS = 650;
const BULK_PACKET_IDLE_TIMEOUT_MS = 4500; // Accounts for 1-2s inter-packet delays during bulk dump

const ALLOWED_CC_NUMBERS = [
    ...Array.from({ length: 31 }, (_, i) => i + 1),
    ...Array.from({ length: 32 }, (_, i) => i + 64)
];

const FALLBACK_CTRL_TARGETS = {
    0x00: 'off',
    0x01: 'uua',
    0x02: 'bpr',
    0x03: 'apr',
    0x04: 'are',
    0x05: 'tre',
    0x06: 'mmd',
    0x07: 'bas',
    0x08: 'pre',
    0x09: 'cp',
    0x0a: 'spd',
    0x0b: 'dpt',
    0x0c: 'sp2',
    0x0d: 'dp2',
    0x0e: 'ti',
    0x0f: 'fb',
    0x10: 'le',
    0x11: 're'
};

const FALLBACK_CTRL_TARGET_LABELS = {
    off: 'OFF',
    uua: 'Wah pedal [UUA]',
    bpr: 'Volume (pre preamp) [b.Pr]',
    apr: 'Volume (post preamp) [A.Pr]',
    are: 'Volume (post reverb) [A.rE]',
    tre: 'Tone Control (treble) [trE]',
    mmd: 'Tone Control (middle) [nnd]',
    bas: 'Tone Control (bass) [bAS]',
    pre: 'Tone Control (presence) [PrE]',
    cp: 'Compressor Setting [CP]',
    spd: "Mod Effect's Speed [SPd]",
    dpt: "Mod Effect's Depth [dPt]",
    sp2: "Mod Effect's 2ry Speed [SP2]",
    dp2: "Mod Effect's 2ry Depth [dP2]",
    ti: 'Delay time [ti]',
    fb: 'Delay feedback [Fb]',
    le: 'Delay level [LE]',
    re: 'Reverb Level [rE]'
};

const KNOBS_CONFIG = [
    { id: 'gain', label: 'Gain', initial: 5.0 },
    { id: 'master', label: 'Master', initial: 5.0 },
    { id: 'treble', label: 'Treble', initial: 5.0 },
    { id: 'middle', label: 'Middle', initial: 5.0 },
    { id: 'bass', label: 'Bass', initial: 5.0 },
    { id: 'presence', label: 'Presence', initial: 5.0 }
];

const AMP_MODES = [
    { name: 'Lead 1', angle: -105 },
    { name: 'Lead 2', angle: -75 },
    { name: 'Drive 1', angle: -45 },
    { name: 'Drive 2', angle: -15 },
    { name: 'Crunch 1', angle: 15 },
    { name: 'Crunch 2', angle: 45 },
    { name: 'Clean 1', angle: 75 },
    { name: 'Clean 2', angle: 105 }
];

const MOD_PARAMS_CONFIG = {
    Chorus: { p3: 'Delay (Chorus + Speed)', p4: 'Mix (Chorus + Depth)' },
    Flanger: { p3: 'Delay (Flanger + Speed)', p4: 'Feedback Level (Flanger + Depth)' },
    Phaser: { p3: 'Feedback Level (Phaser + Speed)', p4: 'Mix (Phaser + Depth)' },
    Rotary: { p3: 'Angle (Rotary + Speed)', p4: 'Rotor Bal. (Rotary + Depth)' },
    Tremolo: { p3: 'L/R Phase (Tremolo + Speed)', p4: 'Wave Shape (Tremolo + Depth)' }
};

function createDefaultControllers() {
    return Array.from({ length: 8 }, (_, i) => ({
        slot: i + 1,
        source: 0,
        target: 'off',
        min: 0.0,
        max: 10.0
    }));
}

const DEFAULT_PRESETS = {
    '011: MS Drive 2': {
        ampMode: 'Drive 2', gain: 4.9, master: 7.1, treble: 4.0, middle: 4.8, bass: 3.7, presence: 5.0,
        compEnable: false, compVal: 2.0,
        modEnable: false, modType: 'Chorus', modSpeed: 0.7, modDepth: 7.9, modParam3: 0.0, modParam4: 10.0,
        delayEnable: false, delayType: 'Tape', delayTime: 5.8, delayFeedback: 6.0, delayLevel: 6.1,
        reverbEnable: true, reverbType: 'Spring', reverbLevel: 3.0,
        spSimEnable: false, spSimType: 'Y12',
        controllers: createDefaultControllers()
    },
    '01: 80s Arena Lead': {
        ampMode: 'Lead 2', gain: 8.0, master: 6.0, treble: 7.5, middle: 5.0, bass: 6.5, presence: 7.0,
        compEnable: true, compVal: 5.0, modEnable: true, modType: 'Chorus', modSpeed: 2.5, modDepth: 5.0, modParam3: 3.0, modParam4: 4.0,
        delayEnable: true, delayType: 'Digital', delayTime: 3.5, delayFeedback: 5.0, delayLevel: 5.0,
        reverbEnable: true, reverbType: 'Hall', reverbLevel: 4.5, spSimEnable: true, spSimType: 'b42',
        controllers: createDefaultControllers()
    },
    '02: Acoustic Simulation': {
        ampMode: 'Clean 1', gain: 1.5, master: 7.0, treble: 8.5, middle: 3.5, bass: 4.0, presence: 6.0,
        compEnable: true, compVal: 7.0, modEnable: false, modType: 'Chorus', modSpeed: 1.0, modDepth: 2.0, modParam3: 0.0, modParam4: 0.0,
        delayEnable: false, delayType: 'Tape', delayTime: 2.0, delayFeedback: 2.0, delayLevel: 2.0,
        reverbEnable: true, reverbType: 'Spring', reverbLevel: 3.5, spSimEnable: true, spSimType: 'Y12',
        controllers: createDefaultControllers()
    },
    '03: Ambient Wash': {
        ampMode: 'Clean 2', gain: 2.0, master: 5.0, treble: 6.0, middle: 6.0, bass: 6.0, presence: 5.0,
        compEnable: false, compVal: 3.0, modEnable: true, modType: 'Chorus', modSpeed: 0.5, modDepth: 9.0, modParam3: 5.0, modParam4: 8.0,
        delayEnable: true, delayType: 'Digital', delayTime: 8.0, delayFeedback: 8.5, delayLevel: 7.5,
        reverbEnable: true, reverbType: 'Hall', reverbLevel: 8.0, spSimEnable: true, spSimType: 'b22',
        controllers: createDefaultControllers()
    },
    '04: Blues Overdrive': {
        ampMode: 'Drive 1', gain: 5.5, master: 6.0, treble: 6.0, middle: 7.0, bass: 6.0, presence: 5.0,
        compEnable: false, compVal: 2.0, modEnable: false, modType: 'Tremolo', modSpeed: 4.0, modDepth: 4.0, modParam3: 0.0, modParam4: 0.0,
        delayEnable: false, delayType: 'Tape', delayTime: 3.0, delayFeedback: 3.0, delayLevel: 3.0,
        reverbEnable: true, reverbType: 'Spring', reverbLevel: 4.0, spSimEnable: false, spSimType: 'Y12',
        controllers: createDefaultControllers()
    },
    '05: British Invasion': {
        ampMode: 'Crunch 2', gain: 6.0, master: 6.5, treble: 7.0, middle: 6.5, bass: 5.5, presence: 6.0,
        compEnable: false, compVal: 3.0, modEnable: false, modType: 'Phaser', modSpeed: 3.0, modDepth: 4.0, modParam3: 2.0, modParam4: 5.0,
        delayEnable: false, delayType: 'Tape', delayTime: 2.5, delayFeedback: 3.0, delayLevel: 3.0,
        reverbEnable: true, reverbType: 'Spring', reverbLevel: 3.0, spSimEnable: true, spSimType: 'b22',
        controllers: createDefaultControllers()
    }
};

// ============================================================================
// Raw (0..255) <-> Decimal (0.0..10.0) Conversion Helpers
// ============================================================================

function clampRawByte(raw) {
    return Math.max(0, Math.min(255, Math.round(Number(raw) || 0)));
}

function clampDecimalValue(val) {
    return Math.max(0, Math.min(10, Number(val) || 0));
}

function rawToDecimalDisplay(raw) {
    if (window.DG60SysEx?.rawToDisplay10) {
        return window.DG60SysEx.rawToDisplay10(raw);
    }
    const r = clampRawByte(raw);
    if (r <= 0) return 0;
    if (r >= 255) return 10;
    return Math.floor((r * 100) / 255) / 10;
}

function decimalToRawMidpoint(decimalVal) {
    if (window.DG60SysEx?.display10ToRaw) {
        return window.DG60SysEx.display10ToRaw(decimalVal);
    }
    const clamped = clampDecimalValue(decimalVal);
    const tenths = Math.round(clamped * 10);
    if (tenths <= 0) return 0;
    if (tenths >= 100) return 255;
    return clampRawByte(Math.round(((tenths + 0.5) / 100) * 255));
}

function toRawDecimalTuple(raw) {
    const r = clampRawByte(raw);
    return [r, rawToDecimalDisplay(r)];
}

/**
 * Resolves either [rawByte, displayDecimal] or a plain decimal number (e.g. 4.9 or 10)
 * into a [rawByte, displayDecimal] tuple.
 */
function resolvePresetScale10Tuple(entry, fallbackDecimal = 0) {
    if (window.DG60SysEx?.normalizeScale10Entry) {
        return window.DG60SysEx.normalizeScale10Entry(entry, fallbackDecimal);
    }
    if (Array.isArray(entry) && entry.length > 0) {
        const raw = clampRawByte(entry[0]);
        const dec = typeof entry[1] === 'number' && !Number.isNaN(entry[1])
            ? Math.round(clampDecimalValue(entry[1]) * 10) / 10
            : rawToDecimalDisplay(raw);
        return [raw, dec];
    }
    if (typeof entry === 'number' && !Number.isNaN(entry)) {
        const raw = decimalToRawMidpoint(entry);
        return [raw, Math.round(clampDecimalValue(entry) * 10) / 10];
    }
    const raw = decimalToRawMidpoint(fallbackDecimal);
    return [raw, rawToDecimalDisplay(raw)];
}

function getCtrlTargetsMap() {
    return window.DG60SysEx?.CTRL_TARGETS || FALLBACK_CTRL_TARGETS;
}

function getCtrlTargetLabelsMap() {
    return window.DG60SysEx?.CTRL_TARGET_LABELS || FALLBACK_CTRL_TARGET_LABELS;
}

function isValidSourceValue(source) {
    if (window.DG60SysEx?.isValidCtrlSource) {
        return window.DG60SysEx.isValidCtrlSource(source);
    }
    const n = Number(source);
    return Number.isInteger(n) && (n === 0 || (n >= 1 && n <= 31) || (n >= 64 && n <= 95));
}

function normalizeSourceValue(source, fallback = 0) {
    if (window.DG60SysEx?.normalizeCtrlSource) {
        return window.DG60SysEx.normalizeCtrlSource(source, fallback);
    }
    const n = Math.round(Number(source));
    return isValidSourceValue(n) ? n : fallback;
}

function formatSourceLabel(source) {
    if (window.DG60SysEx?.formatCtrlSourceLabel) {
        return window.DG60SysEx.formatCtrlSourceLabel(source);
    }
    return Number(source) === 0 ? 'EP' : `CC ${Number(source)}`;
}

function normalizeControllerSlot(rawSlot, slotNumber) {
    const targetsMap = getCtrlTargetsMap();
    const targetKeys = new Set(Object.values(targetsMap));
    const source = normalizeSourceValue(rawSlot?.source, 0);

    let target = 'off';
    if (typeof rawSlot?.target === 'string') {
        const key = rawSlot.target.trim();
        if (targetKeys.has(key)) target = key;
    } else if (typeof rawSlot?.targetCode === 'number' && rawSlot.targetCode in targetsMap) {
        target = targetsMap[rawSlot.targetCode];
    }

    const min = Math.round(clampDecimalValue(rawSlot?.min ?? 0) * 10) / 10;
    const max = Math.round(clampDecimalValue(rawSlot?.max ?? 10) * 10) / 10;

    return {
        slot: slotNumber,
        source,
        target,
        min,
        max
    };
}

function isControllerLiveActive(ctrl) {
    return ctrl && Number(ctrl.source) !== 0 && isValidSourceValue(ctrl.source) && ctrl.target !== 'off';
}

// ============================================================================
// DOM References & Application State
// ============================================================================

const dom = {
    // Mobile menu
    mobileMenuBtn: document.getElementById('mobileMenuBtn'),
    mobileActionMenu: document.getElementById('mobileActionMenu'),

    // Tabs
    tabAmpBtn: document.getElementById('tabAmpBtn'),
    tabFxBtn: document.getElementById('tabFxBtn'),
    tabCtrlBtn: document.getElementById('tabCtrlBtn'),
    tabMidiBtn: document.getElementById('tabMidiBtn'),
    tabAmpContent: document.getElementById('tabAmpContent'),
    tabFxContent: document.getElementById('tabFxContent'),
    tabCtrlContent: document.getElementById('tabCtrlContent'),
    tabMidiContent: document.getElementById('tabMidiContent'),

    // Controller mapping & live CC knobs
    activeCtrlBadge: document.getElementById('activeCtrlBadge'),
    midiCcChannelSelect: document.getElementById('midiCcChannelSelect'),
    ctrlSubTabs: document.getElementById('ctrlSubTabs'),
    ctrlActiveSlotTitle: document.getElementById('ctrlActiveSlotTitle'),
    ctrlActiveSlotStatus: document.getElementById('ctrlActiveSlotStatus'),
    ctrlSourceTypeSelect: document.getElementById('ctrlSourceTypeSelect'),
    ctrlSourceCcSelect: document.getElementById('ctrlSourceCcSelect'),
    ctrlTargetSelect: document.getElementById('ctrlTargetSelect'),
    ctrlMinInput: document.getElementById('ctrlMinInput'),
    ctrlMaxInput: document.getElementById('ctrlMaxInput'),
    ctrlLiveSection: document.getElementById('ctrlLiveSection'),
    ctrlLiveHint: document.getElementById('ctrlLiveHint'),
    ctrlLiveTxStatus: document.getElementById('ctrlLiveTxStatus'),
    ctrlLiveKnobsContainer: document.getElementById('ctrlLiveKnobsContainer'),

    // Amp mode rotary switch
    controlsContainer: document.getElementById('controlsContainer'),
    ampModeSelect: document.getElementById('ampModeSelect'),
    ampPointerGroup: document.getElementById('ampPointerGroup'),
    ampSelectText: document.getElementById('ampSelectText'),
    ampSelectSvg: document.getElementById('ampSelectSvg'),

    // FX controls
    fxCompEnable: document.getElementById('fxCompEnable'),
    fxComp: document.getElementById('fxComp'),
    fxCompVal: document.getElementById('fxCompVal'),

    fxModEnable: document.getElementById('fxModEnable'),
    fxModType: document.getElementById('fxModType'),
    fxModSpeed: document.getElementById('fxModSpeed'),
    fxModSpeedVal: document.getElementById('fxModSpeedVal'),
    fxModDepth: document.getElementById('fxModDepth'),
    fxModDepthVal: document.getElementById('fxModDepthVal'),
    fxModParam3: document.getElementById('fxModParam3'),
    fxModParam3Val: document.getElementById('fxModParam3Val'),
    fxModParam3Label: document.getElementById('fxModParam3Label'),
    fxModParam4: document.getElementById('fxModParam4'),
    fxModParam4Val: document.getElementById('fxModParam4Val'),
    fxModParam4Label: document.getElementById('fxModParam4Label'),

    fxDelayEnable: document.getElementById('fxDelayEnable'),
    fxDelayType: document.getElementById('fxDelayType'),
    fxDelayTime: document.getElementById('fxDelayTime'),
    fxDelayTimeVal: document.getElementById('fxDelayTimeVal'),
    fxDelayFeedback: document.getElementById('fxDelayFeedback'),
    fxDelayFeedbackVal: document.getElementById('fxDelayFeedbackVal'),
    fxDelayLevel: document.getElementById('fxDelayLevel'),
    fxDelayLevelVal: document.getElementById('fxDelayLevelVal'),

    fxReverbEnable: document.getElementById('fxReverbEnable'),
    fxReverbType: document.getElementById('fxReverbType'),
    fxReverbLevel: document.getElementById('fxReverbLevel'),
    fxReverbLevelVal: document.getElementById('fxReverbLevelVal'),

    spSimEnable: document.getElementById('spSimEnable'),
    spSimType: document.getElementById('spSimType'),

    // Preset library & search dropdown
    presetNameInput: document.getElementById('presetNameInput'),
    presetDropdownMenu: document.getElementById('presetDropdownMenu'),
    toggleDropdownBtn: document.getElementById('toggleDropdownBtn'),
    savePresetBtn: document.getElementById('savePresetBtn'),
    loadPresetBtn: document.getElementById('loadPresetBtn'),
    deletePresetBtn: document.getElementById('deletePresetBtn'),
    exportBtn: document.getElementById('exportBtn'),
    importInput: document.getElementById('importInput'),

    // Floating alert toast
    floatingAlert: document.getElementById('floatingAlert'),
    floatingAlertIcon: document.getElementById('floatingAlertIcon'),
    floatingAlertText: document.getElementById('floatingAlertText'),
    floatingAlertClose: document.getElementById('floatingAlertClose'),

    // Confirmation modal
    confirmModal: document.getElementById('confirmModal'),
    confirmModalCard: document.getElementById('confirmModalCard'),
    confirmModalTitle: document.getElementById('confirmModalTitle'),
    confirmModalMessage: document.getElementById('confirmModalMessage'),
    confirmModalActions: document.getElementById('confirmModalActions')
};

const state = {
    currentAmpIndex: 7,
    currentFocusIndex: -1,
    activeCtrlSlot: 1,
    controllers: createDefaultControllers(),
    liveCcValues: Array.from({ length: 8 }, () => 0.0),
    alertHideTimer: null,
    knobRefs: {}
};

// ============================================================================
// Service Worker Registration
// ============================================================================

function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('sw.js').catch((err) => {
                console.warn('Service Worker registration failed:', err);
            });
        });
    }
}

// ============================================================================
// UI Feedback: Floating Alert & Confirmation Modal
// ============================================================================

function hideAlert() {
    if (state.alertHideTimer) {
        clearTimeout(state.alertHideTimer);
        state.alertHideTimer = null;
    }
    if (dom.floatingAlert) {
        dom.floatingAlert.classList.remove('is-visible');
    }
}

function showStatus(message, type = 'success', duration = AUTO_HIDE_MS) {
    if (state.alertHideTimer) {
        clearTimeout(state.alertHideTimer);
    }
    if (!dom.floatingAlert || !dom.floatingAlertIcon || !dom.floatingAlertText) return;

    const isError = type === 'error';
    dom.floatingAlertIcon.textContent = isError ? '!' : 'i';
    dom.floatingAlertText.textContent = message;
    dom.floatingAlert.className = `px-4 py-3 rounded-xl shadow-[0_12px_30px_rgba(0,0,0,0.85)] text-xs font-mono flex items-center gap-3 border is-visible ${
        isError
            ? 'bg-red-950/95 text-red-200 border-red-700/80'
            : 'bg-teal-950/90 text-teal-300 border border-teal-800'
    }`;

    if (duration > 0) {
        state.alertHideTimer = setTimeout(hideAlert, duration);
    }
}

function openConfirmModal({ title, message, buttons }) {
    return new Promise((resolve) => {
        if (!dom.confirmModal || !dom.confirmModalCard || !dom.confirmModalTitle || !dom.confirmModalMessage || !dom.confirmModalActions) {
            resolve(null);
            return;
        }

        let settled = false;
        const finish = (value) => {
            if (settled) return;
            settled = true;
            dom.confirmModal.classList.add('hidden');
            document.removeEventListener('keydown', onKeyDown);
            dom.confirmModal.removeEventListener('click', onBackdropClick);
            resolve(value);
        };

        const resolveCancelValue = () => {
            const cancelBtn = buttons.find((btn) => btn.cancel) || buttons[buttons.length - 1];
            return cancelBtn ? cancelBtn.value : null;
        };

        const onKeyDown = (e) => {
            if (e.key === 'Escape') {
                finish(resolveCancelValue());
            }
        };

        const onBackdropClick = (e) => {
            if (e.target === dom.confirmModal) {
                finish(resolveCancelValue());
            }
        };

        dom.confirmModalTitle.textContent = title;
        dom.confirmModalMessage.textContent = message;
        dom.confirmModalActions.innerHTML = '';

        buttons.forEach((btn) => {
            const buttonEl = document.createElement('button');
            buttonEl.type = 'button';
            buttonEl.textContent = btn.label;
            buttonEl.className = btn.className || 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 font-mono text-xs px-3.5 py-2 rounded transition-all';
            buttonEl.addEventListener('click', () => finish(btn.value));
            dom.confirmModalActions.appendChild(buttonEl);
        });

        dom.confirmModalCard.addEventListener('click', (e) => e.stopPropagation());
        dom.confirmModal.addEventListener('click', onBackdropClick);
        document.addEventListener('keydown', onKeyDown);
        dom.confirmModal.classList.remove('hidden');
    });
}

// ============================================================================
// Mobile 3-dot action menu logic
// ============================================================================

if (dom.mobileMenuBtn && dom.mobileActionMenu) {
    dom.mobileMenuBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        document.getElementById('presetDropdownMenu')?.classList.add('hidden');
        dom.mobileActionMenu.classList.toggle('hidden');
    });

    dom.mobileActionMenu.querySelectorAll('[data-proxy-click]').forEach((item) => {
        item.addEventListener('click', () => {
            const targetId = item.getAttribute('data-proxy-click');
            dom.mobileActionMenu.classList.add('hidden');
            document.getElementById(targetId)?.click();
        });
    });

    document.addEventListener('click', (e) => {
        if (!e.target.closest('#mobilePresetMenuWrapper')) {
            dom.mobileActionMenu.classList.add('hidden');
        }
    });
}

// ============================================================================
// Tab Navigation
// ============================================================================

function activateTab(activeTab) {
    const isAmp = activeTab === 'amp';
    const isFx = activeTab === 'fx';
    const isCtrl = activeTab === 'ctrl';
    const isMidi = activeTab === 'midi';

    const activeTabClasses = 'px-4 md:px-5 py-2.5 font-brand text-sm font-bold tracking-wider rounded-t-lg border-t-2 border-x border-red-700/60 bg-[#8c1c24] text-amber-100';
    const activeFlexClasses = `${activeTabClasses} flex items-center gap-1.5`;
    const activeMidiClasses = `${activeTabClasses} flex items-center gap-2`;
    const inactiveClasses = 'px-4 md:px-5 py-2.5 font-brand text-sm font-bold tracking-wider rounded-t-lg border-t-2 border-x border-transparent bg-neutral-900 text-neutral-400 hover:text-neutral-200';
    const inactiveFlexClasses = `${inactiveClasses} flex items-center gap-1.5`;
    const inactiveMidiClasses = `${inactiveClasses} flex items-center gap-2`;

    if (dom.tabAmpContent) dom.tabAmpContent.classList.toggle('hidden', !isAmp);
    if (dom.tabFxContent) dom.tabFxContent.classList.toggle('hidden', !isFx);
    if (dom.tabCtrlContent) dom.tabCtrlContent.classList.toggle('hidden', !isCtrl);
    if (dom.tabMidiContent) dom.tabMidiContent.classList.toggle('hidden', !isMidi);

    if (dom.tabAmpBtn) dom.tabAmpBtn.className = isAmp ? activeTabClasses : inactiveClasses;
    if (dom.tabFxBtn) dom.tabFxBtn.className = isFx ? activeTabClasses : inactiveClasses;
    if (dom.tabCtrlBtn) dom.tabCtrlBtn.className = isCtrl ? activeFlexClasses : inactiveFlexClasses;
    if (dom.tabMidiBtn) dom.tabMidiBtn.className = isMidi ? activeMidiClasses : inactiveMidiClasses;
}

function initTabs() {
    if (dom.tabAmpBtn) dom.tabAmpBtn.addEventListener('click', () => activateTab('amp'));
    if (dom.tabFxBtn) dom.tabFxBtn.addEventListener('click', () => activateTab('fx'));
    if (dom.tabCtrlBtn) dom.tabCtrlBtn.addEventListener('click', () => activateTab('ctrl'));
    if (dom.tabMidiBtn) dom.tabMidiBtn.addEventListener('click', () => activateTab('midi'));
}

// ============================================================================
// Amp Mode Selector & Continuous Knobs (Full 0..255 Raw Resolution)
// ============================================================================

function setAmpModeByIndex(index) {
    const clampedIndex = Math.max(0, Math.min(AMP_MODES.length - 1, index));
    state.currentAmpIndex = clampedIndex;
    const mode = AMP_MODES[clampedIndex];

    if (dom.ampPointerGroup) {
        dom.ampPointerGroup.classList.remove('motorized-moving');
        dom.ampPointerGroup.style.transform = `rotate(${mode.angle}deg)`;
    }
    if (dom.ampSelectText) {
        dom.ampSelectText.textContent = mode.name;
    }
    if (dom.ampModeSelect) {
        dom.ampModeSelect.value = mode.angle;
    }
}

function setAmpModeByName(name) {
    const normalized = (name || '').toLowerCase();
    const index = AMP_MODES.findIndex((m) => m.name.toLowerCase() === normalized);
    if (index !== -1) {
        setAmpModeByIndex(index);
    }
}

function initAmpModeSwitch() {
    if (dom.ampModeSelect) {
        dom.ampModeSelect.addEventListener('change', () => {
            const selectedAngle = parseInt(dom.ampModeSelect.value, 10);
            const index = AMP_MODES.findIndex((m) => m.angle === selectedAngle);
            if (index !== -1) {
                setAmpModeByIndex(index);
            }
        });
    }

    if (!dom.ampSelectSvg) return;

    let isDragging = false;
    let startY = 0;
    let startIndex = 0;

    const onDragMove = (e) => {
        if (!isDragging) return;
        const clientY = e.clientY !== undefined ? e.clientY : (e.touches && e.touches[0].clientY);
        const deltaY = startY - clientY;
        const stepChange = Math.round(deltaY / AMP_DRAG_STEP_PX);
        setAmpModeByIndex(startIndex + stepChange);
    };

    const onDragEnd = () => {
        isDragging = false;
        document.removeEventListener('mousemove', onDragMove);
        document.removeEventListener('mouseup', onDragEnd);
        document.removeEventListener('touchmove', onDragMove);
        document.removeEventListener('touchend', onDragEnd);
    };

    dom.ampSelectSvg.addEventListener('mousedown', (e) => {
        isDragging = true;
        startY = e.clientY;
        startIndex = state.currentAmpIndex;
        document.addEventListener('mousemove', onDragMove);
        document.addEventListener('mouseup', onDragEnd);
    });

    dom.ampSelectSvg.addEventListener('touchstart', (e) => {
        isDragging = true;
        startY = e.touches[0].clientY;
        startIndex = state.currentAmpIndex;
        document.addEventListener('touchmove', onDragMove);
        document.addEventListener('touchend', onDragEnd);
    }, { passive: true });

    dom.ampSelectSvg.addEventListener('wheel', (e) => {
        e.preventDefault();
        const change = e.deltaY < 0 ? -1 : 1;
        setAmpModeByIndex(state.currentAmpIndex + change);
    }, { passive: false });
}

function createKnobHTML(knob) {
    return `
    <div class="flex flex-col items-center" id="card-${knob.id}">
        <h3 class="text-xs font-black uppercase tracking-widest text-amber-100 -mb-2 lg:mb-1 font-brand">${knob.label}</h3>
        
        <svg class="knob-svg w-31 h-30 lg:w-37 lg:h-36 select-none" viewBox="110 110 292 292" data-id="${knob.id}">
            <ellipse class="knobShadow" cx="256" cy="256" rx="70" ry="70" style="fill: #303030; stroke: #202020; stroke-width: 4px;"/>
            <ellipse cx="256" cy="256" rx="45" ry="45" style="fill: #060606; stroke: #000000; stroke-width: 3px;"/>
            
            <g class="fill-amber-100 stroke-[3.5] stroke-amber-100" stroke-linecap="round">
                <text class="stroke-none" style="white-space: pre; font-family: Arial, sans-serif; font-size: 26.49px; font-weight: bold;" text-anchor="middle" dominant-baseline="central" x="204.00" y="346.07">0</text>
                <line x1="169.40" y1="306.00" x2="160.74" y2="311.00"/>
                <line x1="156.00" y1="256.00" x2="146.00" y2="256.00"/>
                <line x1="169.40" y1="206.00" x2="160.74" y2="201.00"/>
                <line x1="206.00" y1="169.40" x2="201.00" y2="160.74"/>
                <line class="stroke-7" x1="256.00" y1="156.00" x2="256.00" y2="146.00"/>
                <line x1="306.00" y1="169.40" x2="311.00" y2="160.74"/>
                <line x1="342.60" y1="206.00" x2="351.26" y2="201.00"/>
                <line x1="356.00" y1="256.00" x2="366.00" y2="256.00"/>
                <line x1="342.60" y1="306.00" x2="351.26" y2="311.00"/>
                <text class="stroke-none" style="white-space: pre; font-family: Arial, sans-serif; font-size: 26.49px; font-weight: bold;" text-anchor="middle" dominant-baseline="central" x="308.00" y="346.07">10</text>
            </g>

            <g class="pointerGroup" style="transform: rotate(210deg); transform-origin: 256px 256px;">
                <path d="M 249.387 189.974 Q 256 137.152 262.613 189.974 L 275.84 295.617 Q 282.453 348.438 269.227 348.438 L 242.773 348.438 Q 229.547 348.438 236.16 295.617 Z" style="stroke: #555555; fill: #080808; stroke-width: 3px; stroke-linejoin: bevel; stroke-linecap: round;"/>
                <path style="fill: none; stroke: #fff8e7; stroke-width: 6px; stroke-linecap: round;" d="M 256 162.01 L 256 204.425"/>
            </g>
        </svg>

        <div class="-mt-2 lg:mt-2 flex flex-col items-center">
            <input type="number" class="valueInput w-20 text-center bg-black text-amber-200 font-mono text-sm py-1 px-2 rounded border border-red-800 focus:outline-none focus:border-amber-500" value="${knob.initial.toFixed(1)}" min="0" max="10" step="0.1">
        </div>
    </div>
    `;
}

function rawToAngle(raw) {
    return MIN_KNOB_ANGLE + (clampRawByte(raw) / 255) * (MAX_KNOB_ANGLE - MIN_KNOB_ANGLE);
}

function initKnobs() {
    if (dom.controlsContainer) {
        dom.controlsContainer.innerHTML = KNOBS_CONFIG.map(createKnobHTML).join('');
    }

    KNOBS_CONFIG.forEach((knob) => {
        const card = document.getElementById(`card-${knob.id}`);
        if (!card) return;

        const input = card.querySelector('.valueInput');
        const pointer = card.querySelector('.pointerGroup');
        const svgText = card.querySelector('.svgValueText');
        const svg = card.querySelector('.knob-svg');
        let motorAnimationTimer = null;
        let currentRaw = decimalToRawMidpoint(knob.initial);

        const updateGaugeFromRaw = (raw) => {
            pointer.style.transform = `rotate(${rawToAngle(raw)}deg)`;
        };

        const setRawValue = (raw) => {
            currentRaw = clampRawByte(raw);
            pointer.classList.remove('motorized-moving');
            const mappedDecimal = rawToDecimalDisplay(currentRaw);
            input.value = mappedDecimal.toFixed(1);
            if (svgText) {
                svgText.textContent = mappedDecimal.toFixed(1);
            }
            updateGaugeFromRaw(currentRaw);
        };

        const setDecimalFromInput = (val, formatInput = true) => {
            const clampedDec = clampDecimalValue(val);
            currentRaw = decimalToRawMidpoint(clampedDec);
            pointer.classList.remove('motorized-moving');
            if (formatInput) {
                input.value = clampedDec.toFixed(1);
            }
            if (svgText) {
                svgText.textContent = clampedDec.toFixed(1);
            }
            updateGaugeFromRaw(currentRaw);
        };

        const setMotorizedTuple = (entry, duration = MOTOR_ANIMATION_DURATION_MS) => {
            const [targetRaw, targetDisplay] = resolvePresetScale10Tuple(entry, knob.initial);
            const startRaw = currentRaw;
            const startTime = performance.now();

            pointer.classList.add('motorized-moving');
            pointer.style.transform = `rotate(${rawToAngle(targetRaw)}deg)`;

            if (motorAnimationTimer) {
                cancelAnimationFrame(motorAnimationTimer);
            }

            const animateMotorStep = (now) => {
                const elapsed = now - startTime;
                const progress = Math.min(elapsed / duration, 1);
                const easeProgress = 1 - Math.pow(1 - progress, 3);
                const stepRaw = clampRawByte(startRaw + (targetRaw - startRaw) * easeProgress);
                const stepDecimal = rawToDecimalDisplay(stepRaw);

                currentRaw = stepRaw;
                input.value = stepDecimal.toFixed(1);
                if (svgText) {
                    svgText.textContent = stepDecimal.toFixed(1);
                }

                if (progress < 1) {
                    motorAnimationTimer = requestAnimationFrame(animateMotorStep);
                } else {
                    pointer.classList.remove('motorized-moving');
                    currentRaw = targetRaw;
                    input.value = targetDisplay.toFixed(1);
                    if (svgText) {
                        svgText.textContent = targetDisplay.toFixed(1);
                    }
                    updateGaugeFromRaw(currentRaw);
                }
            };

            motorAnimationTimer = requestAnimationFrame(animateMotorStep);
        };

        const getRaw = () => currentRaw;
        const getTuple = () => toRawDecimalTuple(currentRaw);

        state.knobRefs[knob.id] = {
            setRawValue,
            setDecimalFromInput,
            setMotorizedTuple,
            getRaw,
            getTuple
        };

        input.addEventListener('input', () => {
            const val = parseFloat(input.value);
            if (!isNaN(val)) {
                setDecimalFromInput(val, false);
            }
        });

        input.addEventListener('blur', () => {
            const val = parseFloat(input.value);
            setDecimalFromInput(isNaN(val) ? 0 : val, true);
        });

        let isDragging = false;
        let startY = 0;
        let startRaw = 0;

        const onMove = (e) => {
            if (!isDragging) return;
            const currentY = e.clientY !== undefined ? e.clientY : (e.touches && e.touches[0].clientY);
            const deltaY = startY - currentY;
            setRawValue(startRaw + deltaY * KNOB_RAW_DRAG_SENSITIVITY);
        };

        const onEnd = () => {
            isDragging = false;
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onEnd);
            document.removeEventListener('touchmove', onMove);
            document.removeEventListener('touchend', onEnd);
        };

        const onStart = (e) => {
            isDragging = true;
            startY = e.clientY !== undefined ? e.clientY : (e.touches && e.touches[0].clientY);
            startRaw = getRaw();
            pointer.classList.remove('motorized-moving');
            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onEnd);
            document.addEventListener('touchmove', onMove);
            document.addEventListener('touchend', onEnd);
        };

        svg.addEventListener('mousedown', onStart);
        svg.addEventListener('touchstart', onStart, { passive: true });

        svg.addEventListener('wheel', (e) => {
            e.preventDefault();
            const deltaRaw = e.deltaY < 0 ? 1 : -1;
            setRawValue(getRaw() + deltaRaw);
        }, { passive: false });

        setRawValue(currentRaw);
    });
}

// ============================================================================
// Effects & Speaker Simulation Controls
// ============================================================================

function updateModLabels() {
    if (!dom.fxModType || !dom.fxModParam3Label || !dom.fxModParam4Label) return;
    const config = MOD_PARAMS_CONFIG[dom.fxModType.value] || { p3: 'Param 3', p4: 'Param 4' };
    dom.fxModParam3Label.textContent = config.p3;
    dom.fxModParam4Label.textContent = config.p4;
}

function bindSliderDisplay(slider, display) {
    if (!slider || !display) return;
    slider.dataset.raw = String(decimalToRawMidpoint(parseFloat(slider.value) || 0));
    slider.addEventListener('input', () => {
        const dec = clampDecimalValue(parseFloat(slider.value));
        const raw = decimalToRawMidpoint(dec);
        slider.dataset.raw = String(raw);
        display.textContent = dec.toFixed(1);
    });
}

function getSliderTuple(slider) {
    if (!slider) return [0, 0];
    if (slider.dataset.raw !== undefined) {
        return toRawDecimalTuple(slider.dataset.raw);
    }
    const raw = decimalToRawMidpoint(parseFloat(slider.value) || 0);
    return toRawDecimalTuple(raw);
}

function setSliderFromPreset(slider, label, entry) {
    if (entry === undefined || !slider || !label) return;
    const [raw, dec] = resolvePresetScale10Tuple(entry, 0);
    slider.dataset.raw = String(raw);
    slider.value = dec.toFixed(1);
    label.textContent = dec.toFixed(1);
}

function initEffectsControls() {
    if (dom.fxModType) {
        dom.fxModType.addEventListener('change', updateModLabels);
    }

    bindSliderDisplay(dom.fxComp, dom.fxCompVal);
    bindSliderDisplay(dom.fxModSpeed, dom.fxModSpeedVal);
    bindSliderDisplay(dom.fxModDepth, dom.fxModDepthVal);
    bindSliderDisplay(dom.fxModParam3, dom.fxModParam3Val);
    bindSliderDisplay(dom.fxModParam4, dom.fxModParam4Val);
    bindSliderDisplay(dom.fxDelayTime, dom.fxDelayTimeVal);
    bindSliderDisplay(dom.fxDelayFeedback, dom.fxDelayFeedbackVal);
    bindSliderDisplay(dom.fxDelayLevel, dom.fxDelayLevelVal);
    bindSliderDisplay(dom.fxReverbLevel, dom.fxReverbLevelVal);
}

// ============================================================================
// Controller Mapping UI (8 Tabs) & Live MIDI CC Knobs
// ============================================================================

function getActiveControllersList() {
    return state.controllers
        .map((ctrl, idx) => ({ ctrl, idx }))
        .filter(({ ctrl }) => isControllerLiveActive(ctrl));
}

function sendControllerLiveCc(slotIndex, valueDecimal) {
    const ctrl = state.controllers[slotIndex];
    if (!ctrl || !isControllerLiveActive(ctrl)) return;

    const clampedDec = clampDecimalValue(valueDecimal);
    state.liveCcValues[slotIndex] = clampedDec;

    const ccNum = Math.max(0, Math.min(127, Math.round(Number(ctrl.source))));
    const channel = dom.midiCcChannelSelect
        ? Math.max(0, Math.min(15, parseInt(dom.midiCcChannelSelect.value, 10) || 0))
        : 0;
    const ccValue = Math.max(0, Math.min(127, Math.round((clampedDec / 10) * 127)));

    const statusByte = 0xb0 | channel;

    if (midiBridge.output) {
        try {
            midiBridge.output.send([statusByte, ccNum, ccValue]);
            if (dom.ctrlLiveTxStatus) {
                dom.ctrlLiveTxStatus.textContent = `TX Ch${channel + 1} CC${ccNum} = ${ccValue} (${clampedDec.toFixed(1)})`;
                dom.ctrlLiveTxStatus.className = 'text-[11px] font-mono text-emerald-400';
            }
        } catch (err) {
            if (dom.ctrlLiveTxStatus) {
                dom.ctrlLiveTxStatus.textContent = `TX Error: ${err.message}`;
                dom.ctrlLiveTxStatus.className = 'text-[11px] font-mono text-red-400';
            }
        }
    } else if (dom.ctrlLiveTxStatus) {
        dom.ctrlLiveTxStatus.textContent = `Local ${clampedDec.toFixed(1)} → CC${ccNum}=${ccValue} (No MIDI OUT)`;
        dom.ctrlLiveTxStatus.className = 'text-[11px] font-mono text-amber-300';
    }
}

function renderLiveControllerKnobs() {
    if (!dom.ctrlLiveSection || !dom.ctrlLiveKnobsContainer) return;

    const activeList = getActiveControllersList();
    if (dom.activeCtrlBadge) {
        dom.activeCtrlBadge.textContent = String(activeList.length);
    }

    if (activeList.length === 0) {
        dom.ctrlLiveSection.classList.add('hidden');
        dom.ctrlLiveKnobsContainer.innerHTML = '';
        return;
    }

    dom.ctrlLiveSection.classList.remove('hidden');
    const labelsMap = getCtrlTargetLabelsMap();

    dom.ctrlLiveKnobsContainer.innerHTML = activeList.map(({ ctrl, idx }) => {
        const targetLabel = labelsMap[ctrl.target] || ctrl.target.toUpperCase();
        const currentVal = clampDecimalValue(state.liveCcValues[idx] ?? ctrl.min);
        const startRaw = decimalToRawMidpoint(currentVal);
        const angle = rawToAngle(startRaw);

        return `
        <div class="flex flex-col items-center w-full max-w-[195px]" data-live-ctrl-slot="${idx}">
            <div class="text-[10px] font-mono font-bold uppercase tracking-wider text-amber-400">C${ctrl.slot} · CC ${ctrl.source}</div>
            <div class="text-[11px] font-mono text-neutral-200 text-center truncate w-full mb-1" title="${targetLabel}">${targetLabel}</div>

            <svg class="live-cc-knob-svg knob-svg w-28 h-28 select-none cursor-ns-resize" viewBox="110 110 292 292" data-slot-idx="${idx}">
                <ellipse class="knobShadow" cx="256" cy="256" rx="70" ry="70" style="fill: #303030; stroke: #202020; stroke-width: 4px;"/>
                <ellipse cx="256" cy="256" rx="45" ry="45" style="fill: #060606; stroke: #000000; stroke-width: 3px;"/>
                <g class="fill-amber-100 stroke-[3.5] stroke-amber-100" stroke-linecap="round">
                    <text class="stroke-none" style="white-space: pre; font-family: Arial, sans-serif; font-size: 26.49px; font-weight: bold;" text-anchor="middle" dominant-baseline="central" x="204.00" y="346.07">0</text>
                    <line x1="169.40" y1="306.00" x2="160.74" y2="311.00"/>
                    <line x1="156.00" y1="256.00" x2="146.00" y2="256.00"/>
                    <line x1="169.40" y1="206.00" x2="160.74" y2="201.00"/>
                    <line x1="206.00" y1="169.40" x2="201.00" y2="160.74"/>
                    <line class="stroke-7" x1="256.00" y1="156.00" x2="256.00" y2="146.00"/>
                    <line x1="306.00" y1="169.40" x2="311.00" y2="160.74"/>
                    <line x1="342.60" y1="206.00" x2="351.26" y2="201.00"/>
                    <line x1="356.00" y1="256.00" x2="366.00" y2="256.00"/>
                    <line x1="342.60" y1="306.00" x2="351.26" y2="311.00"/>
                    <text class="stroke-none" style="white-space: pre; font-family: Arial, sans-serif; font-size: 26.49px; font-weight: bold;" text-anchor="middle" dominant-baseline="central" x="308.00" y="346.07">10</text>
                </g>
                <g class="liveCcPointer" style="transform: rotate(${angle}deg); transform-origin: 256px 256px;">
                    <path d="M 249.387 189.974 Q 256 137.152 262.613 189.974 L 275.84 295.617 Q 282.453 348.438 269.227 348.438 L 242.773 348.438 Q 229.547 348.438 236.16 295.617 Z" style="stroke: #555555; fill: #080808; stroke-width: 3px; stroke-linejoin: bevel; stroke-linecap: round;"/>
                    <path style="fill: none; stroke: #fff8e7; stroke-width: 6px; stroke-linecap: round;" d="M 256 162.01 L 256 204.425"/>
                </g>
            </svg>

            <input type="number" class="liveCcValueInput w-20 text-center bg-black text-amber-200 font-mono text-xs py-1 px-2 rounded border border-red-800 focus:outline-none focus:border-amber-500 mt-1" value="${currentVal.toFixed(1)}" min="0" max="10" step="0.1">
            <div class="text-[10px] font-mono text-neutral-400 mt-1">${ctrl.min.toFixed(1)} – ${ctrl.max.toFixed(1)}</div>
        </div>
        `;
    }).join('');

    dom.ctrlLiveKnobsContainer.querySelectorAll('[data-live-ctrl-slot]').forEach((card) => {
        const slotIdx = parseInt(card.getAttribute('data-live-ctrl-slot'), 10);
        const ctrl = state.controllers[slotIdx];
        const svg = card.querySelector('.live-cc-knob-svg');
        const pointer = card.querySelector('.liveCcPointer');
        const input = card.querySelector('.liveCcValueInput');

        const updateFromDecimal = (decVal, emitMidi = true) => {
            const minDec = Math.min(ctrl.min, ctrl.max);
            const maxDec = Math.max(ctrl.min, ctrl.max);
            const clamped = Math.max(minDec, Math.min(maxDec, clampDecimalValue(decVal)));
            const rounded = Math.round(clamped * 10) / 10;
            const raw = decimalToRawMidpoint(rounded);

            input.value = rounded.toFixed(1);
            if (pointer) {
                pointer.style.transform = `rotate(${rawToAngle(raw)}deg)`;
            }
            if (emitMidi) {
                sendControllerLiveCc(slotIdx, rounded);
            }
        };

        input.addEventListener('input', () => {
            const parsed = parseFloat(input.value);
            if (!isNaN(parsed)) {
                updateFromDecimal(parsed, true);
            }
        });

        input.addEventListener('blur', () => {
            const parsed = parseFloat(input.value);
            updateFromDecimal(isNaN(parsed) ? ctrl.min : parsed, true);
        });

        let isDragging = false;
        let startY = 0;
        let startVal = state.liveCcValues[slotIdx] ?? ctrl.min;

        const onMove = (e) => {
            if (!isDragging) return;
            const clientY = e.clientY !== undefined ? e.clientY : (e.touches && e.touches[0].clientY);
            const deltaY = startY - clientY;
            const deltaDec = (deltaY / 160) * 10;
            updateFromDecimal(startVal + deltaDec, true);
        };

        const onEnd = () => {
            isDragging = false;
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onEnd);
            document.removeEventListener('touchmove', onMove);
            document.removeEventListener('touchend', onEnd);
        };

        svg.addEventListener('mousedown', (e) => {
            isDragging = true;
            startY = e.clientY;
            startVal = state.liveCcValues[slotIdx] ?? ctrl.min;
            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onEnd);
        });

        svg.addEventListener('touchstart', (e) => {
            isDragging = true;
            startY = e.touches[0].clientY;
            startVal = state.liveCcValues[slotIdx] ?? ctrl.min;
            document.addEventListener('touchmove', onMove);
            document.addEventListener('touchend', onEnd);
        }, { passive: true });

        svg.addEventListener('wheel', (e) => {
            e.preventDefault();
            const cur = state.liveCcValues[slotIdx] ?? ctrl.min;
            const step = e.deltaY < 0 ? 0.1 : -0.1;
            updateFromDecimal(cur + step, true);
        }, { passive: false });
    });
}

function renderControllerSubTabs() {
    if (!dom.ctrlSubTabs) return;
    dom.ctrlSubTabs.innerHTML = state.controllers.map((ctrl) => {
        const isSelected = ctrl.slot === state.activeCtrlSlot;
        const isActive = isControllerLiveActive(ctrl);
        const activeClasses = isSelected
            ? 'bg-amber-600 text-slate-950 border-amber-400 font-bold'
            : isActive
                ? 'bg-neutral-900 text-amber-300 border-amber-600/60 hover:bg-neutral-800'
                : 'bg-neutral-900 text-neutral-400 border-neutral-800 hover:text-neutral-200';

        return `
        <button type="button" data-ctrl-tab="${ctrl.slot}" role="tab" aria-selected="${isSelected}"
            class="px-2 py-1.5 rounded border font-mono text-xs transition-all flex items-center justify-center gap-1 ${activeClasses}">
            <span>C${ctrl.slot}</span>
            <span class="w-1.5 h-1.5 rounded-full ${isActive ? 'bg-emerald-400' : 'bg-neutral-600'}"></span>
        </button>
        `;
    }).join('');

    dom.ctrlSubTabs.querySelectorAll('[data-ctrl-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
            state.activeCtrlSlot = parseInt(btn.getAttribute('data-ctrl-tab'), 10) || 1;
            syncControllerEditorFromState();
            renderControllerSubTabs();
        });
    });
}

function syncControllerEditorFromState() {
    const ctrl = state.controllers[state.activeCtrlSlot - 1] || state.controllers[0];
    if (!ctrl) return;

    if (dom.ctrlActiveSlotTitle) {
        dom.ctrlActiveSlotTitle.textContent = `Controller ${ctrl.slot} (${formatSourceLabel(ctrl.source)})`;
    }

    const isLive = isControllerLiveActive(ctrl);
    if (dom.ctrlActiveSlotStatus) {
        dom.ctrlActiveSlotStatus.textContent = isLive ? `Live CC ${ctrl.source}` : 'Inactive (EP or OFF)';
        dom.ctrlActiveSlotStatus.className = isLive
            ? 'text-[11px] font-mono px-2 py-0.5 rounded bg-teal-950/80 border border-teal-700 text-teal-300'
            : 'text-[11px] font-mono px-2 py-0.5 rounded bg-neutral-900 border border-neutral-700 text-neutral-400';
    }

    const isEp = Number(ctrl.source) === 0;
    if (dom.ctrlSourceTypeSelect) {
        dom.ctrlSourceTypeSelect.value = isEp ? 'ep' : 'cc';
    }
    if (dom.ctrlSourceCcSelect) {
        dom.ctrlSourceCcSelect.disabled = isEp;
        if (!isEp && ALLOWED_CC_NUMBERS.includes(Number(ctrl.source))) {
            dom.ctrlSourceCcSelect.value = String(ctrl.source);
        }
    }
    if (dom.ctrlTargetSelect) {
        dom.ctrlTargetSelect.value = ctrl.target;
    }
    if (dom.ctrlMinInput) {
        dom.ctrlMinInput.value = Number(ctrl.min).toFixed(1);
    }
    if (dom.ctrlMaxInput) {
        dom.ctrlMaxInput.value = Number(ctrl.max).toFixed(1);
    }
}

function initControllerMapping() {
    if (dom.ctrlSourceCcSelect) {
        dom.ctrlSourceCcSelect.innerHTML = ALLOWED_CC_NUMBERS
            .map((cc) => `<option value="${cc}">CC ${cc}</option>`)
            .join('');
    }

    if (dom.ctrlTargetSelect) {
        const targetsMap = getCtrlTargetsMap();
        const labelsMap = getCtrlTargetLabelsMap();
        dom.ctrlTargetSelect.innerHTML = Object.entries(targetsMap)
            .sort(([a], [b]) => Number(a) - Number(b))
            .map(([, key]) => `<option value="${key}">${labelsMap[key] || key}</option>`)
            .join('');
    }

    const commitSlotChange = (mutator) => {
        const idx = state.activeCtrlSlot - 1;
        const current = state.controllers[idx];
        if (!current) return;
        mutator(current);
        state.controllers[idx] = normalizeControllerSlot(current, current.slot);
        syncControllerEditorFromState();
        renderControllerSubTabs();
        renderLiveControllerKnobs();
    };

    if (dom.ctrlSourceTypeSelect) {
        dom.ctrlSourceTypeSelect.addEventListener('change', () => {
            commitSlotChange((slot) => {
                if (dom.ctrlSourceTypeSelect.value === 'ep') {
                    slot.source = 0;
                } else {
                    const ccVal = parseInt(dom.ctrlSourceCcSelect?.value, 10);
                    slot.source = ALLOWED_CC_NUMBERS.includes(ccVal) ? ccVal : 1;
                }
            });
        });
    }

    if (dom.ctrlSourceCcSelect) {
        dom.ctrlSourceCcSelect.addEventListener('change', () => {
            commitSlotChange((slot) => {
                const ccVal = parseInt(dom.ctrlSourceCcSelect.value, 10);
                slot.source = ALLOWED_CC_NUMBERS.includes(ccVal) ? ccVal : 1;
            });
        });
    }

    if (dom.ctrlTargetSelect) {
        dom.ctrlTargetSelect.addEventListener('change', () => {
            commitSlotChange((slot) => {
                slot.target = dom.ctrlTargetSelect.value;
            });
        });
    }

    if (dom.ctrlMinInput) {
        dom.ctrlMinInput.addEventListener('change', () => {
            commitSlotChange((slot) => {
                slot.min = parseFloat(dom.ctrlMinInput.value);
            });
        });
    }

    if (dom.ctrlMaxInput) {
        dom.ctrlMaxInput.addEventListener('change', () => {
            commitSlotChange((slot) => {
                slot.max = parseFloat(dom.ctrlMaxInput.value);
            });
        });
    }

    renderControllerSubTabs();
    syncControllerEditorFromState();
    renderLiveControllerKnobs();
}

// ============================================================================
// Storage & Preset Serialization ([raw, decimal] Tuple Format)
// ============================================================================

function loadLibraryFromStorage() {
    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored) {
            return JSON.parse(stored);
        }
    } catch (err) {
        console.error('Failed to load presets from storage:', err);
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(DEFAULT_PRESETS));
    return { ...DEFAULT_PRESETS };
}

function saveLibraryToStorage(library) {
    try {
        const sortedLibrary = Object.fromEntries(
            Object.entries(library).sort(([a], [b]) => a.localeCompare(b))
        );
        localStorage.setItem(STORAGE_KEY, JSON.stringify(sortedLibrary));
    } catch (err) {
        showStatus('Error saving preset.', 'error');
    }
}

function getCurrentSettings() {
    const settings = {
        ampMode: AMP_MODES[state.currentAmpIndex].name,
        compEnable: dom.fxCompEnable ? dom.fxCompEnable.checked : false,
        compVal: getSliderTuple(dom.fxComp),
        modEnable: dom.fxModEnable ? dom.fxModEnable.checked : false,
        modType: dom.fxModType ? dom.fxModType.value : '',
        modSpeed: getSliderTuple(dom.fxModSpeed),
        modDepth: getSliderTuple(dom.fxModDepth),
        modParam3: getSliderTuple(dom.fxModParam3),
        modParam4: getSliderTuple(dom.fxModParam4),
        delayEnable: dom.fxDelayEnable ? dom.fxDelayEnable.checked : false,
        delayType: dom.fxDelayType ? dom.fxDelayType.value : '',
        delayTime: getSliderTuple(dom.fxDelayTime),
        delayFeedback: getSliderTuple(dom.fxDelayFeedback),
        delayLevel: getSliderTuple(dom.fxDelayLevel),
        reverbEnable: dom.fxReverbEnable ? dom.fxReverbEnable.checked : false,
        reverbType: dom.fxReverbType ? dom.fxReverbType.value : '',
        reverbLevel: getSliderTuple(dom.fxReverbLevel),
        spSimEnable: dom.spSimEnable ? dom.spSimEnable.checked : false,
        spSimType: dom.spSimType ? dom.spSimType.value : '',
        controllers: state.controllers.map((c, idx) => normalizeControllerSlot(c, idx + 1))
    };

    KNOBS_CONFIG.forEach((knob) => {
        if (state.knobRefs[knob.id]) {
            settings[knob.id] = state.knobRefs[knob.id].getTuple();
        }
    });

    return settings;
}

function applyMotorizedSettings(settings) {
    if (settings.ampMode) {
        setAmpModeByName(settings.ampMode);
    }

    KNOBS_CONFIG.forEach((knob) => {
        if (settings[knob.id] !== undefined && state.knobRefs[knob.id]) {
            state.knobRefs[knob.id].setMotorizedTuple(settings[knob.id], MOTOR_ANIMATION_DURATION_MS);
        }
    });

    if (dom.fxCompEnable) dom.fxCompEnable.checked = !!settings.compEnable;
    setSliderFromPreset(dom.fxComp, dom.fxCompVal, settings.compVal);

    if (dom.fxModEnable) dom.fxModEnable.checked = !!settings.modEnable;
    if (settings.modType !== undefined && dom.fxModType) dom.fxModType.value = settings.modType;
    updateModLabels();
    setSliderFromPreset(dom.fxModSpeed, dom.fxModSpeedVal, settings.modSpeed);
    setSliderFromPreset(dom.fxModDepth, dom.fxModDepthVal, settings.modDepth);
    setSliderFromPreset(dom.fxModParam3, dom.fxModParam3Val, settings.modParam3);
    setSliderFromPreset(dom.fxModParam4, dom.fxModParam4Val, settings.modParam4);

    if (dom.fxDelayEnable) {
        dom.fxDelayEnable.checked = settings.delayEnable !== undefined ? !!settings.delayEnable : (settings.delayType !== 'Off');
    }
    if (settings.delayType && settings.delayType !== 'Off' && dom.fxDelayType) {
        dom.fxDelayType.value = settings.delayType;
    }
    setSliderFromPreset(dom.fxDelayTime, dom.fxDelayTimeVal, settings.delayTime);
    setSliderFromPreset(dom.fxDelayFeedback, dom.fxDelayFeedbackVal, settings.delayFeedback);
    setSliderFromPreset(dom.fxDelayLevel, dom.fxDelayLevelVal, settings.delayLevel);

    if (dom.fxReverbEnable) {
        dom.fxReverbEnable.checked = settings.reverbEnable !== undefined ? !!settings.reverbEnable : (settings.reverbType !== 'Off');
    }
    if (settings.reverbType && settings.reverbType !== 'Off' && dom.fxReverbType) {
        dom.fxReverbType.value = settings.reverbType;
    }
    setSliderFromPreset(dom.fxReverbLevel, dom.fxReverbLevelVal, settings.reverbLevel);

    if (dom.spSimEnable) {
        dom.spSimEnable.checked = settings.spSimEnable !== undefined ? !!settings.spSimEnable : (settings.spSimType !== 'Off');
    }
    if (settings.spSimType && settings.spSimType !== 'Off' && dom.spSimType) {
        dom.spSimType.value = settings.spSimType;
    }

    const incomingCtrls = Array.isArray(settings.controllers) ? settings.controllers : [];
    state.controllers = Array.from({ length: 8 }, (_, idx) => {
        const matched = incomingCtrls.find((c) => c && Number(c.slot) === idx + 1) || incomingCtrls[idx];
        const normalized = normalizeControllerSlot(matched, idx + 1);
        state.liveCcValues[idx] = normalized.min;
        return normalized;
    });

    renderControllerSubTabs();
    syncControllerEditorFromState();
    renderLiveControllerKnobs();
}

// ============================================================================
// Searchable Preset Dropdown & CRUD Actions
// ============================================================================

function updateItemHighlight() {
    if (!dom.presetDropdownMenu) return;
    const items = dom.presetDropdownMenu.querySelectorAll('.dropdown-item');
    items.forEach((item, index) => {
        if (index === state.currentFocusIndex) {
            item.classList.add('bg-neutral-800', 'text-amber-300');
            item.scrollIntoView({ block: 'nearest' });
        } else {
            item.classList.remove('bg-neutral-800', 'text-amber-300');
        }
    });
}

function closeDropdown() {
    if (dom.presetDropdownMenu) {
        dom.presetDropdownMenu.classList.add('hidden');
    }
    state.currentFocusIndex = -1;
}

function renderPresetDropdown(filter = '', selectName = null) {
    if (!dom.presetDropdownMenu) return;
    const library = loadLibraryFromStorage();

    dom.presetDropdownMenu.innerHTML = '';
    state.currentFocusIndex = -1;

    const lowerFilter = filter.toLowerCase();
    const matchingKeys = Object.keys(library).filter((name) =>
        name.toLowerCase().includes(lowerFilter)
    );

    if (matchingKeys.length === 0) {
        const emptyDiv = document.createElement('div');
        emptyDiv.className = 'px-3 py-2 text-neutral-500 text-xs italic';
        emptyDiv.textContent = 'No Presets found';
        dom.presetDropdownMenu.appendChild(emptyDiv);
        return;
    }

    matchingKeys.forEach((name, index) => {
        const item = document.createElement('div');
        item.className = 'dropdown-item px-3 py-2 text-slate-200 hover:bg-neutral-800 hover:text-amber-300 cursor-pointer transition-colors border-b border-neutral-800/50 last:border-none';
        item.textContent = name;

        if (selectName && name.toLowerCase() === selectName.toLowerCase()) {
            state.currentFocusIndex = index;
        }

        item.addEventListener('click', () => {
            if (dom.presetNameInput) {
                dom.presetNameInput.value = name;
            }
            loadSelectedPreset();
            closeDropdown();
        });

        dom.presetDropdownMenu.appendChild(item);
    });

    updateItemHighlight();
}

function refreshPresetSuggestions(selectedName = null) {
    if (selectedName && dom.presetNameInput) {
        dom.presetNameInput.value = selectedName;
    }
    renderPresetDropdown('', dom.presetNameInput ? dom.presetNameInput.value : null);
}

function handleSavePreset() {
    if (!dom.presetNameInput) return;
    const name = dom.presetNameInput.value.trim();
    if (!name) {
        showStatus('Please enter a preset name!', 'error');
        return;
    }

    const library = loadLibraryFromStorage();
    library[name] = getCurrentSettings();
    saveLibraryToStorage(library);
    refreshPresetSuggestions(name);
    showStatus(`Preset "${name}" saved!`);
}

function loadSelectedPreset() {
    if (!dom.presetNameInput) return;
    const selectedName = dom.presetNameInput.value.trim();
    if (!selectedName) return;

    const library = loadLibraryFromStorage();
    if (library[selectedName]) {
        applyMotorizedSettings(library[selectedName]);
        showStatus(`Preset "${selectedName}" loaded.`);
    } else {
        showStatus(`Preset "${selectedName}" not found.`, 'error');
    }
}

async function handleDeletePreset() {
    if (!dom.presetNameInput) return;
    const selectedName = dom.presetNameInput.value.trim();
    if (!selectedName) return;

    const decision = await openConfirmModal({
        title: 'Delete Preset',
        message: `Are you sure to delete preset "${selectedName}"?`,
        buttons: [
            {
                label: 'Cancel',
                value: 'cancel',
                cancel: true,
                className: 'bg-neutral-800 hover:bg-neutral-700 text-neutral-300 border border-neutral-700 font-mono text-xs px-3.5 py-2 rounded transition-all'
            },
            {
                label: 'Delete',
                value: 'delete',
                className: 'bg-red-900/80 hover:bg-red-800 text-red-200 border border-red-700 font-mono text-xs font-semibold px-3.5 py-2 rounded transition-all'
            }
        ]
    });

    if (decision !== 'delete') return;

    const library = loadLibraryFromStorage();
    if (library[selectedName]) {
        delete library[selectedName];
        saveLibraryToStorage(library);
        dom.presetNameInput.value = '';
        refreshPresetSuggestions();
        showStatus(`Preset "${selectedName}" deleted.`);
    }
}

function formatPresetJsonForExport(library) {
    const rawJson = JSON.stringify(library, null, 2);
    return rawJson.replace(/\[\s*(\d+),\s*(\d+(?:\.\d+)?)\s*\]/g, '[$1, $2]');
}

function handleExportPresets() {
    const library = loadLibraryFromStorage();
    const formattedJson = formatPresetJsonForExport(library);
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(formattedJson);
    const anchor = document.createElement('a');
    anchor.setAttribute('href', dataStr);
    anchor.setAttribute('download', 'dg60fx_presets.json');
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    showStatus('Presets exported to JSON.');
}

async function handleImportPresets(e) {
    const file = e.target.files[0];
    if (!file) return;

    const mode = await openConfirmModal({
        title: 'Import Presets',
        message: 'How to handle local presets? Note, that presets with the same name will always overwrite existing ones.',
        buttons: [
            {
                label: 'Cancel',
                value: 'cancel',
                cancel: true,
                className: 'bg-neutral-800 hover:bg-neutral-700 text-neutral-300 border border-neutral-700 font-mono text-xs px-3.5 py-2 rounded transition-all'
            },
            {
                label: 'Merge',
                value: 'merge',
                className: 'bg-neutral-800 hover:bg-neutral-700 text-amber-300 border border-amber-600/40 font-mono text-xs font-semibold px-3.5 py-2 rounded transition-all'
            },
            {
                label: 'Overwrite',
                value: 'overwrite',
                className: 'bg-amber-600 hover:bg-amber-500 text-slate-950 font-mono text-xs font-bold px-3.5 py-2 rounded transition-all'
            }
        ]
    });

    if (!mode || mode === 'cancel') {
        e.target.value = '';
        return;
    }

    const overwriteAll = mode === 'overwrite';
    const reader = new FileReader();

    reader.onload = (event) => {
        try {
            const importedLibrary = JSON.parse(event.target.result);
            if (typeof importedLibrary === 'object' && importedLibrary !== null && !Array.isArray(importedLibrary)) {
                const nextLibrary = overwriteAll
                    ? { ...importedLibrary }
                    : Object.assign(loadLibraryFromStorage(), importedLibrary);

                saveLibraryToStorage(nextLibrary);
                refreshPresetSuggestions();
                showStatus(
                    overwriteAll
                        ? 'Local presets replaced with imported presets!'
                        : 'Presets imported successfully!'
                );
            } else {
                showStatus('Invalid JSON format.', 'error');
            }
        } catch (err) {
            showStatus('Error reading file.', 'error');
        } finally {
            e.target.value = '';
        }
    };

    reader.readAsText(file);
}

function initDropdownAndPresets() {
    document.addEventListener('keydown', (e) => {
        if (!dom.presetDropdownMenu || dom.presetDropdownMenu.classList.contains('hidden')) return;

        const items = dom.presetDropdownMenu.querySelectorAll('.dropdown-item');

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (items.length > 0) {
                state.currentFocusIndex = (state.currentFocusIndex + 1) % items.length;
                updateItemHighlight();
            }
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (items.length > 0) {
                state.currentFocusIndex = (state.currentFocusIndex - 1 + items.length) % items.length;
                updateItemHighlight();
            }
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (state.currentFocusIndex >= 0 && items[state.currentFocusIndex]) {
                items[state.currentFocusIndex].click();
            } else {
                loadSelectedPreset();
            }
            closeDropdown();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            closeDropdown();
        }
    });

    if (dom.presetNameInput) {
        dom.presetNameInput.addEventListener('keydown', (e) => {
            if (dom.presetDropdownMenu && dom.presetDropdownMenu.classList.contains('hidden')) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    renderPresetDropdown('', dom.presetNameInput.value);
                    dom.presetDropdownMenu.classList.remove('hidden');
                }
            }
        });

        dom.presetNameInput.addEventListener('input', (e) => {
            const val = e.target.value;
            renderPresetDropdown(val, val);
            if (dom.presetDropdownMenu) {
                dom.presetDropdownMenu.classList.remove('hidden');
            }
        });

        dom.presetNameInput.addEventListener('focus', () => {
            renderPresetDropdown(dom.presetNameInput.value, dom.presetNameInput.value);
            if (dom.presetDropdownMenu) {
                dom.presetDropdownMenu.classList.remove('hidden');
            }
        });

        dom.presetNameInput.addEventListener('change', loadSelectedPreset);
    }

    if (dom.toggleDropdownBtn) {
        dom.toggleDropdownBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (!dom.presetDropdownMenu) return;
            if (dom.presetDropdownMenu.classList.contains('hidden')) {
                renderPresetDropdown('', dom.presetNameInput ? dom.presetNameInput.value : null);
                dom.presetDropdownMenu.classList.remove('hidden');
            } else {
                closeDropdown();
            }
        });
    }

    document.addEventListener('click', (e) => {
        if (!e.target.closest('#presetNameInput') && !e.target.closest('#toggleDropdownBtn') && !e.target.closest('#presetDropdownMenu')) {
            closeDropdown();
        }
    });

    if (dom.floatingAlertClose) {
        dom.floatingAlertClose.addEventListener('click', hideAlert);
    }
    if (dom.savePresetBtn) {
        dom.savePresetBtn.addEventListener('click', handleSavePreset);
    }
    if (dom.loadPresetBtn) {
        dom.loadPresetBtn.addEventListener('click', loadSelectedPreset);
    }
    if (dom.deletePresetBtn) {
        dom.deletePresetBtn.addEventListener('click', handleDeletePreset);
    }
    if (dom.exportBtn) {
        dom.exportBtn.addEventListener('click', handleExportPresets);
    }
    if (dom.importInput) {
        dom.importInput.addEventListener('change', handleImportPresets);
    }
}

// ============================================================================
// Application Bootstrap
// ============================================================================

const midiBridge = {
    access: null,
    input: null,
    output: null,
    autoReceive: true,
    captureNextAsTemplate: false,
    bulkActive: false,
    bulkPackets: [],
    bulkTimer: null
};

function initApp() {
    registerServiceWorker();
    initTabs();
    initAmpModeSwitch();
    initKnobs();
    initEffectsControls();
    initControllerMapping();
    initDropdownAndPresets();

    updateModLabels();
    refreshPresetSuggestions();
    initMidiBridge();

    const initialKeys = Object.keys(loadLibraryFromStorage());
    if (initialKeys.length > 0 && dom.presetNameInput) {
        dom.presetNameInput.value = initialKeys[0];
        loadSelectedPreset();
    }
}

initApp();

// ============================================================================
// Web MIDI SysEx Sync & Multi-Packet Bulk Backup
// ============================================================================

function updateTemplateUi() {
    const badge = document.getElementById('templateBadge');
    const info = document.getElementById('templateInfoText');
    const sendBtn = document.getElementById('sendPatchToAmpBtn');
    const quickSendBtn = document.getElementById('quickSendMidiBtn');

    const rec = window.DG60SysEx?.loadTemplateRecord();
    const hasOut = Boolean(midiBridge.output);

    if (sendBtn) sendBtn.disabled = !hasOut;
    if (quickSendBtn) quickSendBtn.disabled = !hasOut;

    if (!badge || !info) return;
    if (!rec) {
        badge.textContent = 'Built-in 148B';
        badge.className = 'text-[11px] font-mono px-2 py-0.5 rounded bg-teal-950/70 border border-teal-700/60 text-teal-300';
        info.textContent = 'Using built-in 148-byte DG frame automatically. Optionally load or capture a custom .syx template.';
    } else {
        badge.textContent = `Custom (${rec.length}B)`;
        badge.className = 'text-[11px] font-mono px-2 py-0.5 rounded bg-amber-950/80 border border-amber-700 text-amber-300';
        info.textContent = `Custom template in localStorage (${rec.source}, ${new Date(rec.savedAt).toLocaleString()}).`;
    }
}

function sendCurrentPatchViaSysEx() {
    if (!midiBridge.output) {
        showStatus('Connect and select a MIDI Output first.', 'error');
        return;
    }
    try {
        const templateBytes = window.DG60SysEx?.loadTemplateBytes() || window.DG60SysEx?.createBasePatchBytes();
        const packet = window.DG60SysEx.jsonToSysEx(getCurrentSettings(), templateBytes);
        midiBridge.output.send(packet);
        showStatus(`Sent ${packet.length}-byte patch dump to amp.`);
    } catch (err) {
        showStatus(`SysEx send failed: ${err.message}`, 'error');
    }
}

async function finalizeBulkCapture() {
    if (!midiBridge.bulkActive) return;
    midiBridge.bulkActive = false;
    clearTimeout(midiBridge.bulkTimer);
    midiBridge.bulkTimer = null;

    const bulkBtn = document.getElementById('startBulkBackupBtn');
    const statusEl = document.getElementById('bulkCaptureStatus');
    const labelInput = document.getElementById('bulkBackupLabelInput');

    if (bulkBtn) bulkBtn.textContent = 'Arm Bulk Backup';

    if (midiBridge.bulkPackets.length === 0) {
        if (statusEl) statusEl.textContent = 'No SysEx packets captured.';
        showStatus('No bulk SysEx packets received.', 'error');
        return;
    }

    const label = (labelInput?.value || '').trim() || `DG60FX Full Backup (${new Date().toLocaleDateString()})`;

    try {
        const saved = await window.DG60SysEx.saveBulkBackup(midiBridge.bulkPackets, label);
        if (statusEl) {
            statusEl.textContent = `Saved "${saved.label}": ${saved.packetCount} packets (${saved.totalBytes} bytes).`;
        }
        showStatus(`Full backup saved (${saved.packetCount} packets, ${saved.totalBytes}B).`);
        await renderBulkBackupList();
    } catch (err) {
        if (statusEl) statusEl.textContent = `Save error: ${err.message}`;
        showStatus(`Failed to save bulk backup: ${err.message}`, 'error');
    } finally {
        midiBridge.bulkPackets = [];
    }
}

function handleIncomingMidiMessage(event) {
    const data = event.data;
    if (!data || data.length === 0) return;

    // 1. Multi-packet bulk dump capture mode (handles multi-chunk SysEx & 1-2s gaps)
    if (midiBridge.bulkActive) {
        if (data[0] === 0xf0) {
            midiBridge.bulkPackets.push(new Uint8Array(data));
        } else if (midiBridge.bulkPackets.length > 0) {
            const lastIdx = midiBridge.bulkPackets.length - 1;
            const prev = midiBridge.bulkPackets[lastIdx];
            const merged = new Uint8Array(prev.length + data.length);
            merged.set(prev, 0);
            merged.set(data, prev.length);
            midiBridge.bulkPackets[lastIdx] = merged;
        }

        const totalBytes = midiBridge.bulkPackets.reduce((sum, p) => sum + p.length, 0);
        const statusEl = document.getElementById('bulkCaptureStatus');
        if (statusEl) {
            statusEl.textContent = `Capturing stream: ${midiBridge.bulkPackets.length} packets (${totalBytes} bytes) · waiting up to ${(BULK_PACKET_IDLE_TIMEOUT_MS / 1000).toFixed(1)}s...`;
        }
        clearTimeout(midiBridge.bulkTimer);
        midiBridge.bulkTimer = setTimeout(finalizeBulkCapture, BULK_PACKET_IDLE_TIMEOUT_MS);
        return;
    }

    if (data[0] !== 0xf0) return;

    // 2. Single-patch dump (148 bytes, F0 ... F7)
    if (data.length === 148 && data[data.length - 1] === 0xf7) {
        const u8 = new Uint8Array(data);

        if (midiBridge.captureNextAsTemplate) {
            midiBridge.captureNextAsTemplate = false;
            const capBtn = document.getElementById('captureTemplateNextBtn');
            if (capBtn) capBtn.textContent = 'Capture Next Dump as Template';
            try {
                window.DG60SysEx.saveTemplateBytes(u8, 'MIDI IN');
                updateTemplateUi();
                showStatus('Captured 148-byte patch as reference template!');
            } catch (err) {
                showStatus(err.message, 'error');
            }
        }

        if (midiBridge.autoReceive) {
            const decoded = window.DG60SysEx.sysExToJson(u8);
            applyMotorizedSettings(decoded);
            if (dom.presetNameInput && !dom.presetNameInput.value.trim()) {
                dom.presetNameInput.value = 'Amp Dump';
            }
            showStatus(`Received single patch from amp (${decoded.ampMode}).`);
        }
    }
}

function bindSelectedMidiInput() {
    if (!midiBridge.access) return;
    for (const inp of midiBridge.access.inputs.values()) {
        inp.onmidimessage = null;
    }
    const inSelect = document.getElementById('midiInputSelect');
    midiBridge.input = inSelect ? midiBridge.access.inputs.get(inSelect.value) || null : null;
    if (midiBridge.input) {
        midiBridge.input.onmidimessage = handleIncomingMidiMessage;
    }
}

function bindSelectedMidiOutput() {
    if (!midiBridge.access) return;
    const outSelect = document.getElementById('midiOutputSelect');
    midiBridge.output = outSelect ? midiBridge.access.outputs.get(outSelect.value) || null : null;
    updateTemplateUi();
    if (dom.ctrlLiveTxStatus) {
        dom.ctrlLiveTxStatus.textContent = midiBridge.output
            ? `MIDI OUT: ${midiBridge.output.name || 'Connected'}`
            : 'MIDI OUT: Standby';
        dom.ctrlLiveTxStatus.className = midiBridge.output
            ? 'text-[11px] font-mono text-emerald-400'
            : 'text-[11px] font-mono text-neutral-400';
    }
}

function refreshMidiPorts() {
    if (!midiBridge.access) return;
    const inSelect = document.getElementById('midiInputSelect');
    const outSelect = document.getElementById('midiOutputSelect');
    const bulkBtn = document.getElementById('startBulkBackupBtn');
    const capBtn = document.getElementById('captureTemplateNextBtn');
    const connBadge = document.getElementById('midiConnBadge');
    const tabDot = document.getElementById('midiTabDot');

    const inputs = Array.from(midiBridge.access.inputs.values());
    const outputs = Array.from(midiBridge.access.outputs.values());

    if (inSelect) {
        inSelect.innerHTML = inputs.length
            ? inputs.map((i) => `<option value="${i.id}">${i.name || 'MIDI Input'}</option>`).join('')
            : '<option value="">-- No MIDI Input --</option>';
        inSelect.disabled = inputs.length === 0;
    }
    if (outSelect) {
        outSelect.innerHTML = outputs.length
            ? outputs.map((o) => `<option value="${o.id}">${o.name || 'MIDI Output'}</option>`).join('')
            : '<option value="">-- No MIDI Output --</option>';
        outSelect.disabled = outputs.length === 0;
    }
    if (bulkBtn) bulkBtn.disabled = inputs.length === 0;
    if (capBtn) capBtn.disabled = inputs.length === 0;

    if (connBadge) {
        connBadge.textContent = `Connected (${inputs.length} IN / ${outputs.length} OUT)`;
        connBadge.className = 'text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-teal-950/80 border border-teal-700 text-teal-300';
    }
    if (tabDot) {
        tabDot.className = 'inline-block w-2 h-2 rounded-full bg-emerald-400';
        tabDot.title = 'MIDI Connected';
    }

    bindSelectedMidiInput();
    bindSelectedMidiOutput();
}

async function renderBulkBackupList() {
    const listEl = document.getElementById('bulkBackupList');
    if (!listEl || !window.DG60SysEx) return;
    try {
        const items = await window.DG60SysEx.getAllBulkBackups();
        if (!items.length) {
            listEl.innerHTML = '<div class="text-xs font-mono text-neutral-500">No bulk backups saved yet.</div>';
            return;
        }
        listEl.innerHTML = items.map((item) => `
            <div class="flex flex-wrap items-center justify-between gap-2 text-xs font-mono bg-neutral-900 border border-neutral-800 rounded px-3 py-2">
                <div class="min-w-0">
                    <div class="text-amber-200 truncate">${item.label}</div>
                    <div class="text-[11px] text-neutral-400">${item.packetCount} packets · ${item.totalBytes} bytes · ${new Date(item.createdAt).toLocaleString()}</div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                    <button type="button" data-download-backup="${item.id}" class="bg-neutral-800 hover:bg-neutral-700 text-amber-200 border border-neutral-700 px-2.5 py-1 rounded text-[11px]">.syx</button>
                    <button type="button" data-delete-backup="${item.id}" class="bg-red-950/60 hover:bg-red-900 text-red-300 border border-red-800/50 px-2 py-1 rounded text-[11px]">Del</button>
                </div>
            </div>
        `).join('');
    } catch (err) {
        listEl.innerHTML = `<div class="text-xs font-mono text-red-400">IndexedDB error: ${err.message}</div>`;
    }
}

function initMidiBridge() {
    const connectBtn = document.getElementById('connectMidiBtn');
    const inSelect = document.getElementById('midiInputSelect');
    const outSelect = document.getElementById('midiOutputSelect');
    const sendBtn = document.getElementById('sendPatchToAmpBtn');
    const quickSendBtn = document.getElementById('quickSendMidiBtn');
    const autoRecvCheckbox = document.getElementById('autoReceivePatchCheckbox');
    const templateFileInput = document.getElementById('templateSyxInput');
    const captureTemplateBtn = document.getElementById('captureTemplateNextBtn');
    const bulkBtn = document.getElementById('startBulkBackupBtn');
    const listEl = document.getElementById('bulkBackupList');

    updateTemplateUi();
    renderBulkBackupList();

    if (autoRecvCheckbox) {
        midiBridge.autoReceive = autoRecvCheckbox.checked;
        autoRecvCheckbox.addEventListener('change', () => {
            midiBridge.autoReceive = autoRecvCheckbox.checked;
        });
    }

    if (connectBtn) {
        connectBtn.addEventListener('click', async () => {
            if (!navigator.requestMIDIAccess) {
                showStatus('Web MIDI is not supported in this browser.', 'error');
                return;
            }
            try {
                midiBridge.access = await navigator.requestMIDIAccess({ sysex: true });
                midiBridge.access.onstatechange = refreshMidiPorts;
                refreshMidiPorts();
                showStatus('Web MIDI (SysEx) enabled.');
            } catch (err) {
                showStatus(`MIDI error: ${err.message}`, 'error');
            }
        });
    }

    if (inSelect) inSelect.addEventListener('change', bindSelectedMidiInput);
    if (outSelect) outSelect.addEventListener('change', bindSelectedMidiOutput);
    if (sendBtn) sendBtn.addEventListener('click', sendCurrentPatchViaSysEx);
    if (quickSendBtn) quickSendBtn.addEventListener('click', sendCurrentPatchViaSysEx);

    if (captureTemplateBtn) {
        captureTemplateBtn.addEventListener('click', () => {
            midiBridge.captureNextAsTemplate = !midiBridge.captureNextAsTemplate;
            captureTemplateBtn.textContent = midiBridge.captureNextAsTemplate
                ? 'Waiting for Single Dump...'
                : 'Capture Next Dump as Template';
            if (midiBridge.captureNextAsTemplate) {
                showStatus('Trigger a single patch dump on the amp to save it as template.');
            }
        });
    }

    if (templateFileInput) {
        templateFileInput.addEventListener('change', (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => {
                try {
                    const rec = window.DG60SysEx.saveTemplateBytes(new Uint8Array(reader.result), file.name);
                    updateTemplateUi();
                    showStatus(`Saved ${rec.length}-byte template from "${file.name}".`);
                } catch (err) {
                    showStatus(err.message, 'error');
                } finally {
                    e.target.value = '';
                }
            };
            reader.readAsArrayBuffer(file);
        });
    }

    if (bulkBtn) {
        bulkBtn.addEventListener('click', () => {
            if (midiBridge.bulkActive) {
                finalizeBulkCapture();
            } else {
                midiBridge.bulkActive = true;
                midiBridge.bulkPackets = [];
                bulkBtn.textContent = 'Finish Bulk Backup';
                const statusEl = document.getElementById('bulkCaptureStatus');
                if (statusEl) {
                    statusEl.textContent = 'Armed: start full Bulk Dump on the amp now...';
                }
                showStatus('Bulk backup armed. Trigger full dump on the DG60FX.');
            }
        });
    }

    if (listEl) {
        listEl.addEventListener('click', async (e) => {
            const dlId = e.target.getAttribute('data-download-backup');
            const delId = e.target.getAttribute('data-delete-backup');

            if (dlId) {
                const all = await window.DG60SysEx.getAllBulkBackups();
                const found = all.find((item) => item.id === Number(dlId));
                if (!found) return;
                const blob = window.DG60SysEx.buildBulkSyxBlob(found);
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `dg60fx-bulk-backup-${found.id}.syx`;
                document.body.appendChild(a);
                a.click();
                a.remove();
                URL.revokeObjectURL(url);
                showStatus(`Exported "${found.label}" (.syx).`);
            } else if (delId) {
                const confirmed = await openConfirmModal({
                    title: 'Delete Bulk Backup',
                    message: 'Delete this stored full amp bulk backup from local storage?',
                    buttons: [
                        {
                            label: 'Cancel',
                            value: 'cancel',
                            cancel: true,
                            className: 'bg-neutral-800 hover:bg-neutral-700 text-neutral-300 border border-neutral-700 font-mono text-xs px-3.5 py-2 rounded transition-all'
                        },
                        {
                            label: 'Delete',
                            value: 'delete',
                            className: 'bg-red-900/80 hover:bg-red-800 text-red-200 border border-red-700 font-mono text-xs font-semibold px-3.5 py-2 rounded transition-all'
                        }
                    ]
                });
                if (confirmed === 'delete') {
                    await window.DG60SysEx.deleteBulkBackup(Number(delId));
                    await renderBulkBackupList();
                    showStatus('Bulk backup deleted.');
                }
            }
        });
    }
}
