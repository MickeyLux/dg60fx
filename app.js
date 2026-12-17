/**
 * Yamaha DG60FX-112 Preset Library - Application Logic
 * Handles amp/FX/controller controls, motorized knob animations, commit-on-release live MIDI CC output,
 * automatic Web MIDI SysEx connection & port rebind, 3s idle auto-send patch dump,
 * preset persistence, searchable dropdowns, modals, and toasts.
 */

// ============================================================================
// Constants & Configuration
// ============================================================================

const STORAGE_KEY = 'dg_presets_v5';
const AUTO_HIDE_MS = 3000;
const AUTO_SEND_IDLE_MS = 3000;
const MIN_KNOB_ANGLE = 210;
const MAX_KNOB_ANGLE = 510;
const KNOB_RAW_DRAG_SENSITIVITY = 1.25; // ~204 px drag spans full 0..255 raw range
const AMP_DRAG_STEP_PX = 25;
const MOTOR_ANIMATION_DURATION_MS = 650;
const BULK_PACKET_IDLE_TIMEOUT_MS = 4500; // Accounts for 1-2s inter-packet delays during bulk dump
const BULK_RESTORE_FRAME_DELAY_MS = 1500; // Pause (ms) between SysEx frames when sending a full backup back to the amp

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
    return window.DG60SysEx?.CTRL_TARGET_LABELS || {};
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

function isControllerAssigned(ctrl) {
    return ctrl && isValidSourceValue(ctrl.source) && ctrl.target !== 'off';
}

function isControllerLiveActive(ctrl) {
    return isControllerAssigned(ctrl) && Number(ctrl.source) !== 0;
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
    resetLiveCcCacheBtn: document.getElementById('resetLiveCcCacheBtn'),
    midiCcChannelSelect: document.getElementById('midiCcChannelSelect'),
    ctrlSubTabs: document.getElementById('ctrlSubTabs'),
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
    lastSentCc: Array.from({ length: 8 }, () => null),
    alertHideTimer: null,
    knobRefs: {},
    suppressAutoSend: false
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
    dom.floatingAlert.className = `fixed! top-auto! right-auto! left-1/2! bottom-18! md:bottom-6! -translate-x-1/2! z-60! w-max max-w-[calc(100vw-2rem)] px-4 py-3 rounded-xl shadow-[0_12px_30px_rgba(0,0,0,0.85)] text-xs font-mono flex items-center gap-3 border is-visible ${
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

function setAmpModeByIndex(index, triggerAutoSend = true) {
    const clampedIndex = Math.max(0, Math.min(AMP_MODES.length - 1, index));
    const changed = state.currentAmpIndex !== clampedIndex;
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
    if (changed && triggerAutoSend) {
        scheduleAutoSendPatchDump('Amp mode changed');
    }
}

function setAmpModeByName(name, triggerAutoSend = true) {
    const normalized = (name || '').toLowerCase();
    const index = AMP_MODES.findIndex((m) => m.name.toLowerCase() === normalized);
    if (index !== -1) {
        setAmpModeByIndex(index, triggerAutoSend);
    }
}

function initAmpModeSwitch() {
    if (dom.ampModeSelect) {
        dom.ampModeSelect.addEventListener('change', () => {
            const selectedAngle = parseInt(dom.ampModeSelect.value, 10);
            const index = AMP_MODES.findIndex((m) => m.angle === selectedAngle);
            if (index !== -1) {
                setAmpModeByIndex(index, true);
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
        setAmpModeByIndex(startIndex + stepChange, true);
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
        setAmpModeByIndex(state.currentAmpIndex + change, true);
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
    return MIN_KNOB_ANGLE + (clampRawByte(raw) / 255) * (MAX_KNOB_ANGLE - MIN_KNOB_ANGLE) - 2;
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

        const setRawValue = (raw, triggerAutoSend = false) => {
            const nextRaw = clampRawByte(raw);
            const changed = nextRaw !== currentRaw;
            currentRaw = nextRaw;
            pointer.classList.remove('motorized-moving');
            const mappedDecimal = rawToDecimalDisplay(currentRaw);
            input.value = mappedDecimal.toFixed(1);
            if (svgText) {
                svgText.textContent = mappedDecimal.toFixed(1);
            }
            updateGaugeFromRaw(currentRaw);
            if (changed && triggerAutoSend) {
                scheduleAutoSendPatchDump(`${knob.label} changed`);
            }
        };

        const setDecimalFromInput = (val, formatInput = true, triggerAutoSend = false) => {
            const clampedDec = clampDecimalValue(val);
            const nextRaw = decimalToRawMidpoint(clampedDec);
            const changed = nextRaw !== currentRaw;
            currentRaw = nextRaw;
            pointer.classList.remove('motorized-moving');
            if (formatInput) {
                input.value = clampedDec.toFixed(1);
            }
            if (svgText) {
                svgText.textContent = clampedDec.toFixed(1);
            }
            updateGaugeFromRaw(currentRaw);
            if (changed && triggerAutoSend) {
                scheduleAutoSendPatchDump(`${knob.label} changed`);
            }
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
                setDecimalFromInput(val, false, true);
            }
        });

        input.addEventListener('blur', () => {
            const val = parseFloat(input.value);
            setDecimalFromInput(isNaN(val) ? 0 : val, true, true);
        });

        let isDragging = false;
        let startY = 0;
        let startRaw = 0;

        const onMove = (e) => {
            if (!isDragging) return;
            const currentY = e.clientY !== undefined ? e.clientY : (e.touches && e.touches[0].clientY);
            const deltaY = startY - currentY;
            setRawValue(startRaw + deltaY * KNOB_RAW_DRAG_SENSITIVITY, true);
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
            setRawValue(getRaw() + deltaRaw, true);
        }, { passive: false });

        setRawValue(currentRaw, false);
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

function bindSliderDisplay(slider, display, labelName = 'FX parameter') {
    if (!slider || !display) return;
    slider.dataset.raw = String(decimalToRawMidpoint(parseFloat(slider.value) || 0));
    slider.addEventListener('input', () => {
        const dec = clampDecimalValue(parseFloat(slider.value));
        const raw = decimalToRawMidpoint(dec);
        slider.dataset.raw = String(raw);
        display.textContent = dec.toFixed(1);
        scheduleAutoSendPatchDump(`${labelName} changed`);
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
    if (dom.fxCompEnable) {
        dom.fxCompEnable.addEventListener('change', () => scheduleAutoSendPatchDump('Compressor toggle'));
    }
    if (dom.fxModEnable) {
        dom.fxModEnable.addEventListener('change', () => scheduleAutoSendPatchDump('Modulation toggle'));
    }
    if (dom.fxModType) {
        dom.fxModType.addEventListener('change', () => {
            updateModLabels();
            scheduleAutoSendPatchDump('Modulation type');
        });
    }
    if (dom.fxDelayEnable) {
        dom.fxDelayEnable.addEventListener('change', () => scheduleAutoSendPatchDump('Delay toggle'));
    }
    if (dom.fxDelayType) {
        dom.fxDelayType.addEventListener('change', () => scheduleAutoSendPatchDump('Delay type'));
    }
    if (dom.fxReverbEnable) {
        dom.fxReverbEnable.addEventListener('change', () => scheduleAutoSendPatchDump('Reverb toggle'));
    }
    if (dom.fxReverbType) {
        dom.fxReverbType.addEventListener('change', () => scheduleAutoSendPatchDump('Reverb type'));
    }
    if (dom.spSimEnable) {
        dom.spSimEnable.addEventListener('change', () => scheduleAutoSendPatchDump('Speaker Sim toggle'));
    }
    if (dom.spSimType) {
        dom.spSimType.addEventListener('change', () => scheduleAutoSendPatchDump('Speaker Sim type'));
    }

    bindSliderDisplay(dom.fxComp, dom.fxCompVal, 'Compressor');
    bindSliderDisplay(dom.fxModSpeed, dom.fxModSpeedVal, 'Mod Speed');
    bindSliderDisplay(dom.fxModDepth, dom.fxModDepthVal, 'Mod Depth');
    bindSliderDisplay(dom.fxModParam3, dom.fxModParam3Val, 'Mod Param 3');
    bindSliderDisplay(dom.fxModParam4, dom.fxModParam4Val, 'Mod Param 4');
    bindSliderDisplay(dom.fxDelayTime, dom.fxDelayTimeVal, 'Delay Time');
    bindSliderDisplay(dom.fxDelayFeedback, dom.fxDelayFeedbackVal, 'Delay Feedback');
    bindSliderDisplay(dom.fxDelayLevel, dom.fxDelayLevelVal, 'Delay Level');
    bindSliderDisplay(dom.fxReverbLevel, dom.fxReverbLevelVal, 'Reverb Level');
}

// ============================================================================
// Controller Mapping UI (8 Tabs) & Commit-on-Release Live MIDI CC Knobs
// ============================================================================

function getActiveControllersList() {
    return state.controllers
        .map((ctrl, idx) => ({ ctrl, idx }))
        .filter(({ ctrl }) => isControllerLiveActive(ctrl));
}

function resetLiveCcCache(slotIndex = null) {
    if (typeof slotIndex === 'number' && slotIndex >= 0 && slotIndex < state.lastSentCc.length) {
        state.lastSentCc[slotIndex] = null;
    } else {
        state.lastSentCc = Array.from({ length: 8 }, () => null);
    }
}

function mapDecimalToFullCc(valueDecimal) {
    const clampedDec = clampDecimalValue(valueDecimal);
    return Math.max(0, Math.min(127, Math.round((clampedDec / 10) * 127)));
}

function updateLiveCcPreview(slotIndex, valueDecimal) {
    const ctrl = state.controllers[slotIndex];
    if (!ctrl) return;
    const rounded = Math.round(clampDecimalValue(valueDecimal) * 10) / 10;
    state.liveCcValues[slotIndex] = rounded;
    const ccValue = mapDecimalToFullCc(rounded);
    const ccNum = Math.max(0, Math.min(127, Math.round(Number(ctrl.source))));

    if (dom.ctrlLiveTxStatus) {
        const pending = state.lastSentCc[slotIndex] !== ccValue ? ' (on release)' : '';
        dom.ctrlLiveTxStatus.textContent = `Preview ${rounded.toFixed(1)} → CC${ccNum}=${ccValue}${pending}`;
        dom.ctrlLiveTxStatus.className = 'text-[11px] font-mono text-amber-300';
    }
}

function commitControllerLiveCc(slotIndex, valueDecimal) {
    const ctrl = state.controllers[slotIndex];
    if (!ctrl || !isControllerLiveActive(ctrl)) return;

    const rounded = Math.round(clampDecimalValue(valueDecimal) * 10) / 10;
    state.liveCcValues[slotIndex] = rounded;

    const ccNum = Math.max(0, Math.min(127, Math.round(Number(ctrl.source))));
    const channel = dom.midiCcChannelSelect
        ? Math.max(0, Math.min(15, parseInt(dom.midiCcChannelSelect.value, 10) || 0))
        : 0;
    const ccValue = mapDecimalToFullCc(rounded);

    // Do not flood the MIDI bus when the quantized 7-bit CC value did not change
    if (state.lastSentCc[slotIndex] === ccValue) {
        if (dom.ctrlLiveTxStatus) {
            dom.ctrlLiveTxStatus.textContent = `Unchanged CC${ccNum}=${ccValue} (${rounded.toFixed(1)})`;
            dom.ctrlLiveTxStatus.className = 'text-[11px] font-mono text-neutral-400';
        }
        return;
    }

    const statusByte = 0xb0 | channel;
    const sent = sendMidiBytesSafe([statusByte, ccNum, ccValue]);
    state.lastSentCc[slotIndex] = ccValue;

    if (sent) {
        if (dom.ctrlLiveTxStatus) {
            dom.ctrlLiveTxStatus.textContent = `TX Ch${channel + 1} CC${ccNum} = ${ccValue} (${rounded.toFixed(1)})`;
            dom.ctrlLiveTxStatus.className = 'text-[11px] font-mono text-emerald-400';
        }
    } else if (dom.ctrlLiveTxStatus) {
        dom.ctrlLiveTxStatus.textContent = `Cached CC${ccNum}=${ccValue} (${rounded.toFixed(1)}) · No MIDI OUT`;
        dom.ctrlLiveTxStatus.className = 'text-[11px] font-mono text-amber-300';
    }
}

function syncActiveControllersToAmp(isAutoSend = false) {
    const activeList = getActiveControllersList();
    if (!activeList.length) return 0;

    // Force fresh CC transmission after a patch dump so the amp reflects current UI live CC positions
    resetLiveCcCache();

    let sentCount = 0;
    for (const { idx } of activeList) {
        const beforeCc = state.lastSentCc[idx];
        commitControllerLiveCc(idx, state.liveCcValues[idx] ?? 0.0);
        if (state.lastSentCc[idx] !== beforeCc) {
            sentCount++;
        }
    }

    if (sentCount > 0 && dom.ctrlLiveTxStatus) {
        const prefix = isAutoSend ? 'Auto-sync' : 'Synced';
        dom.ctrlLiveTxStatus.textContent = `${prefix}: ${sentCount} live CC${sentCount === 1 ? '' : 's'} sent`;
        dom.ctrlLiveTxStatus.className = 'text-[11px] font-mono text-emerald-400';
    }

    return sentCount;
}

function renderLiveControllerKnobs() {
    if (!dom.ctrlLiveSection || !dom.ctrlLiveKnobsContainer) return;

    const activeList = getActiveControllersList();
    const assignedCount = state.controllers.filter((ctrl) => isControllerAssigned(ctrl)).length;
    if (dom.activeCtrlBadge) {
        dom.activeCtrlBadge.textContent = String(assignedCount);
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
        const currentVal = clampDecimalValue(state.liveCcValues[idx] ?? 0.0);
        const startRaw = decimalToRawMidpoint(currentVal);
        const angle = rawToAngle(startRaw);

        return `
        <div class="flex flex-col items-center w-full max-w-[195px]" data-live-ctrl-slot="${idx}">
            <h3 class="text-xs font-black uppercase tracking-widest text-amber-100 -mb-2 lg:mb-1 font-brand" title="C${ctrl.slot} · CC ${ctrl.source}">${targetLabel}</h3>

            <svg class="live-cc-knob-svg knob-svg w-31 h-30 lg:w-37 lg:h-36 select-none cursor-ns-resize" viewBox="110 110 292 292" data-slot-idx="${idx}">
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

            <div class="-mt-2 lg:mt-2 flex flex-col items-center">
                <input type="number" class="liveCcValueInput w-20 text-center bg-black text-amber-200 font-mono text-xs py-1 px-2 rounded border border-red-800 focus:outline-none focus:border-amber-500 mt-1" value="${currentVal.toFixed(1)}" min="0" max="10" step="0.1">
                <div class="text-[10px] font-mono text-neutral-400 mt-1">${ctrl.min.toFixed(1)} – ${ctrl.max.toFixed(1)}</div>
            </div>
        </div>
        `;
    }).join('');

    dom.ctrlLiveKnobsContainer.querySelectorAll('[data-live-ctrl-slot]').forEach((card) => {
        const slotIdx = parseInt(card.getAttribute('data-live-ctrl-slot'), 10);
        const svg = card.querySelector('.live-cc-knob-svg');
        const pointer = card.querySelector('.liveCcPointer');
        const input = card.querySelector('.liveCcValueInput');

        // Fixed 0.0..10.0 knob scale; amp scales full 0..127 CC onto [min, max]
        const setVisualValue = (decVal) => {
            const clamped = clampDecimalValue(decVal);
            const rounded = Math.round(clamped * 10) / 10;
            const raw = decimalToRawMidpoint(rounded);

            input.value = rounded.toFixed(1);
            if (pointer) {
                pointer.style.transform = `rotate(${rawToAngle(raw)}deg)`;
            }
            return rounded;
        };

        input.addEventListener('input', () => {
            const parsed = parseFloat(input.value);
            if (!isNaN(parsed)) {
                const rounded = setVisualValue(parsed);
                updateLiveCcPreview(slotIdx, rounded);
            }
        });

        input.addEventListener('change', () => {
            const parsed = parseFloat(input.value);
            const rounded = setVisualValue(isNaN(parsed) ? 0.0 : parsed);
            commitControllerLiveCc(slotIdx, rounded);
        });

        input.addEventListener('blur', () => {
            const parsed = parseFloat(input.value);
            const rounded = setVisualValue(isNaN(parsed) ? 0.0 : parsed);
            commitControllerLiveCc(slotIdx, rounded);
        });

        let isDragging = false;
        let startY = 0;
        let startVal = state.liveCcValues[slotIdx] ?? 0.0;
        let latestVal = startVal;

        const onMove = (e) => {
            if (!isDragging) return;
            const clientY = e.clientY !== undefined ? e.clientY : (e.touches && e.touches[0].clientY);
            const deltaY = startY - clientY;
            const deltaDec = (deltaY / 160) * 10;
            latestVal = setVisualValue(startVal + deltaDec);
            updateLiveCcPreview(slotIdx, latestVal);
        };

        const onEnd = () => {
            if (!isDragging) return;
            isDragging = false;
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onEnd);
            document.removeEventListener('touchmove', onMove);
            document.removeEventListener('touchend', onEnd);
            commitControllerLiveCc(slotIdx, latestVal);
        };

        const onStart = (e) => {
            isDragging = true;
            startY = e.clientY !== undefined ? e.clientY : (e.touches && e.touches[0].clientY);
            startVal = state.liveCcValues[slotIdx] ?? 0.0;
            latestVal = startVal;
            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onEnd);
            document.addEventListener('touchmove', onMove);
            document.addEventListener('touchend', onEnd);
        };

        svg.addEventListener('mousedown', onStart);
        svg.addEventListener('touchstart', onStart, { passive: true });

        svg.addEventListener('wheel', (e) => {
            e.preventDefault();
            const cur = state.liveCcValues[slotIdx] ?? 0.0;
            const step = e.deltaY < 0 ? 0.1 : -0.1;
            const rounded = setVisualValue(cur + step);
            commitControllerLiveCc(slotIdx, rounded);
        }, { passive: false });
    });
}

function renderControllerSubTabs() {
    if (!dom.ctrlSubTabs) return;
    dom.ctrlSubTabs.innerHTML = state.controllers.map((ctrl) => {
        const isSelected = ctrl.slot === state.activeCtrlSlot;
        const isAssigned = isControllerAssigned(ctrl);
        const isLiveCc = isControllerLiveActive(ctrl);
        const isEpAssigned = isAssigned && Number(ctrl.source) === 0;

        const activeClasses = isSelected
            ? 'bg-amber-600 text-slate-950 border-amber-400 font-bold'
            : isAssigned
                ? 'bg-neutral-900 text-amber-300 border-amber-600/60 hover:bg-neutral-800'
                : 'bg-neutral-900 text-neutral-400 border-neutral-800 hover:text-neutral-200';

        const dotClass = isLiveCc
            ? 'bg-emerald-400'
            : isEpAssigned
                ? 'bg-yellow-400'
                : 'bg-neutral-600';

        return `
        <button type="button" data-ctrl-tab="${ctrl.slot}" role="tab" aria-selected="${isSelected}"
            class="px-2 py-1.5 rounded border font-mono text-xs transition-all flex items-center justify-center gap-1 ${activeClasses}">
            <span>C${ctrl.slot}</span>
            <span class="w-1.5 h-1.5 rounded-full ${dotClass}"></span>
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

function refreshCtrlTargetSelectOptions(activeSlotIndex) {
    if (!dom.ctrlTargetSelect) return;

    const targetsMap = getCtrlTargetsMap();
    const labelsMap = getCtrlTargetLabelsMap();
    const currentSlot = state.controllers[activeSlotIndex];
    const currentTarget = currentSlot ? currentSlot.target : 'OFF';

    // Collect all targets that are already in use (OFF may appear multiple times)
    const usedTargets = new Set(
        state.controllers
            .filter((slot, idx) => idx !== activeSlotIndex && slot && slot.target && slot.target !== 'OFF')
            .map((slot) => slot.target)
    );

    dom.ctrlTargetSelect.innerHTML = Object.entries(targetsMap)
        .sort(([a], [b]) => Number(a) - Number(b))
        .map(([, key]) => {
            const isDisabled = key !== 'OFF' && key !== currentTarget && usedTargets.has(key);
            const label = labelsMap[key] || key;
            return `<option value="${key}"${isDisabled ? ' disabled' : ''}>${label}</option>`;
        })
        .join('');

    dom.ctrlTargetSelect.value = currentTarget;
}

function syncControllerEditorFromState() {
    const ctrl = state.controllers[state.activeCtrlSlot - 1] || state.controllers[0];
    if (!ctrl) return;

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
    refreshCtrlTargetSelectOptions(state.activeCtrlSlot - 1);
    if (dom.ctrlMinInput) {
        dom.ctrlMinInput.value = Number(ctrl.min).toFixed(1);
    }
    if (dom.ctrlMaxInput) {
        dom.ctrlMaxInput.value = Number(ctrl.max).toFixed(1);
    }
}

function initControllerMapping() {
    if (dom.ctrlSourceCcSelect) {
        refreshCtrlTargetSelectOptions(state.activeCtrlSlot - 1);
    }

    if (dom.ctrlTargetSelect) {
        const targetsMap = getCtrlTargetsMap();
        const labelsMap = getCtrlTargetLabelsMap();
        dom.ctrlTargetSelect.innerHTML = Object.entries(targetsMap)
            .sort(([a], [b]) => Number(a) - Number(b))
            .map(([, key]) => `<option value="${key}">${labelsMap[key] || key}</option>`)
            .join('');
    }

    const commitSlotChange = (mutator, resetCacheForSlot = false) => {
        const idx = state.activeCtrlSlot - 1;
        const current = state.controllers[idx];
        if (!current) return;
        mutator(current);
        state.controllers[idx] = normalizeControllerSlot(current, current.slot);
        if (resetCacheForSlot) {
            resetLiveCcCache(idx);
        }
        syncControllerEditorFromState();
        renderControllerSubTabs();
        renderLiveControllerKnobs();
        scheduleAutoSendPatchDump(`Controller C${current.slot} updated`);
    };

    if (dom.resetLiveCcCacheBtn) {
        dom.resetLiveCcCacheBtn.addEventListener('click', () => {
            state.liveCcValues = Array.from({ length: 8 }, () => 0.0);
            resetLiveCcCache();
            renderLiveControllerKnobs();
            if (dom.ctrlLiveTxStatus) {
                dom.ctrlLiveTxStatus.textContent = 'UI CCs reset to 0.0 & cache cleared (no MIDI TX)';
                dom.ctrlLiveTxStatus.className = 'text-[11px] font-mono text-amber-300';
            }
            showStatus('UI live CC values reset to 0.0 and cache cleared.');
        });
    }

    if (dom.midiCcChannelSelect) {
        dom.midiCcChannelSelect.addEventListener('change', () => {
            resetLiveCcCache();
        });
    }

    if (dom.ctrlSourceTypeSelect) {
        dom.ctrlSourceTypeSelect.addEventListener('change', () => {
            commitSlotChange((slot) => {
                if (dom.ctrlSourceTypeSelect.value === 'ep') {
                    slot.source = 0;
                } else {
                    const ccVal = parseInt(dom.ctrlSourceCcSelect?.value, 10);
                    slot.source = ALLOWED_CC_NUMBERS.includes(ccVal) ? ccVal : 1;
                }
            }, true);
        });
    }

    if (dom.ctrlSourceCcSelect) {
        dom.ctrlSourceCcSelect.addEventListener('change', () => {
            commitSlotChange((slot) => {
                const ccVal = parseInt(dom.ctrlSourceCcSelect.value, 10);
                slot.source = ALLOWED_CC_NUMBERS.includes(ccVal) ? ccVal : 1;
            }, true);
        });
    }

    if (dom.ctrlTargetSelect) {
        dom.ctrlTargetSelect.addEventListener('change', () => {
            commitSlotChange((slot) => {
                slot.target = dom.ctrlTargetSelect.value;
            }, true);
        });
    }

    if (dom.ctrlMinInput) {
        dom.ctrlMinInput.addEventListener('change', () => {
            commitSlotChange((slot) => {
                slot.min = parseFloat(dom.ctrlMinInput.value);
            }, false);
        });
    }

    if (dom.ctrlMaxInput) {
        dom.ctrlMaxInput.addEventListener('change', () => {
            commitSlotChange((slot) => {
                slot.max = parseFloat(dom.ctrlMaxInput.value);
            }, false);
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

function applyMotorizedSettings(settings, options = {}) {
    const { fromIncomingMidi = false, triggerAutoSend = !fromIncomingMidi } = options;
    state.suppressAutoSend = true;

    try {
        if (settings.ampMode) {
            setAmpModeByName(settings.ampMode, false);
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
            state.liveCcValues[idx] = 0.0;
            return normalized;
        });
        resetLiveCcCache();

        renderControllerSubTabs();
        syncControllerEditorFromState();
        renderLiveControllerKnobs();
    } finally {
        state.suppressAutoSend = false;
    }

    if (fromIncomingMidi) {
        cancelPendingAutoSend();
    } else if (triggerAutoSend) {
        scheduleAutoSendPatchDump('Preset loaded');
    }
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

function loadSelectedPreset(triggerAutoSend = true) {
    if (!dom.presetNameInput) return;
    const selectedName = dom.presetNameInput.value.trim();
    if (!selectedName) return;

    const library = loadLibraryFromStorage();
    if (library[selectedName]) {
        applyMotorizedSettings(library[selectedName], { triggerAutoSend });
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

        dom.presetNameInput.addEventListener('change', () => loadSelectedPreset(true));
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
        dom.loadPresetBtn.addEventListener('click', () => loadSelectedPreset(true));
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
// Web MIDI SysEx Sync, Auto-Connect, 3s Idle Auto-Send & Multi-Packet Backup
// ============================================================================

const MIDI_PREFS_KEY = 'dg60fx_midi_ports_v1';

const midiBridge = {
    access: null,
    desiredInput: null,   // { id, name, manufacturer }
    desiredOutput: null,  // { id, name, manufacturer }
    input: null,
    output: null,
    autoReceive: true,
    autoSendEnabled: false,
    autoSendTimer: null,
    captureNextAsTemplate: false,
    bulkActive: false,
    bulkRestoring: false,
    bulkPackets: [],
    bulkTimer: null,
    rebindPromise: Promise.resolve()
};

function loadSavedMidiPrefs() {
    try {
        const raw = localStorage.getItem(MIDI_PREFS_KEY);
        if (!raw) return { inDesc: null, outDesc: null, autoSendEnabled: false };
        const parsed = JSON.parse(raw);
        return {
            inDesc: parsed?.inDesc || null,
            outDesc: parsed?.outDesc || null,
            autoSendEnabled: Boolean(parsed?.autoSendEnabled)
        };
    } catch {
        return { inDesc: null, outDesc: null, autoSendEnabled: false };
    }
}

function saveMidiPrefs() {
    try {
        localStorage.setItem(MIDI_PREFS_KEY, JSON.stringify({
            inDesc: midiBridge.desiredInput,
            outDesc: midiBridge.desiredOutput,
            autoSendEnabled: midiBridge.autoSendEnabled
        }));
    } catch {
        // Ignore storage errors
    }
}

function cancelPendingAutoSend() {
    if (midiBridge.autoSendTimer) {
        clearTimeout(midiBridge.autoSendTimer);
        midiBridge.autoSendTimer = null;
    }
}

function scheduleAutoSendPatchDump(reason = 'Patch edited') {
    if (!midiBridge.autoSendEnabled || state.suppressAutoSend) return;

    if (midiBridge.autoSendTimer) {
        clearTimeout(midiBridge.autoSendTimer);
    }

    midiBridge.autoSendTimer = setTimeout(() => {
        midiBridge.autoSendTimer = null;
        if (!midiBridge.autoSendEnabled) return;

        if (!midiBridge.output || midiBridge.output.state !== 'connected') {
            return;
        }

        const sent = sendCurrentPatchViaSysEx(true);
        
    }, AUTO_SEND_IDLE_MS);
}

function makePortDescriptor(port) {
    if (!port) return null;
    return {
        id: port.id || '',
        name: port.name || '',
        manufacturer: port.manufacturer || ''
    };
}

function findMatchingPort(portsMap, desc) {
    if (!portsMap || !desc) return null;
    const connected = Array.from(portsMap.values()).filter((p) => p.state === 'connected');
    if (desc.id) {
        const exactId = connected.find((p) => p.id === desc.id);
        if (exactId) return exactId;
    }
    if (desc.name) {
        const byNameAndMfg = connected.find(
            (p) => p.name === desc.name && (!desc.manufacturer || p.manufacturer === desc.manufacturer)
        );
        if (byNameAndMfg) return byNameAndMfg;
        return connected.find((p) => p.name === desc.name) || null;
    }
    return null;
}

function stripActiveSensing(data) {
    if (!data || data.length === 0) return new Uint8Array(0);
    if (!data.includes(0xfe)) return data;
    const filtered = [];
    for (let i = 0; i < data.length; i++) {
        if (data[i] !== 0xfe) filtered.push(data[i]);
    }
    return new Uint8Array(filtered);
}

function sendMidiBytesSafe(bytes) {
    let out = midiBridge.output;
    if ((!out || out.state !== 'connected') && midiBridge.access && midiBridge.desiredOutput) {
        const rebound = findMatchingPort(midiBridge.access.outputs, midiBridge.desiredOutput);
        if (rebound) {
            midiBridge.output = rebound;
            out = rebound;
        }
    }
    if (!out || out.state !== 'connected') {
        return false;
    }
    try {
        out.send(bytes);
        return true;
    } catch (err) {
        console.warn('MIDI send error, triggering port rebind:', err);
        schedulePortRebind(false);
        return false;
    }
}

function parsePatchToProgramChange(rawInput) {
    const clean = String(rawInput ?? '').trim();

    // Factory patches: e.g. 0.11 .. 4.12 -> PC 90 .. 127
    const factoryMatch = clean.match(/^([0-4])\.([1-3])([1-3])$/);
    if (factoryMatch) {
        const g = parseInt(factoryMatch[1], 10);
        const b = parseInt(factoryMatch[2], 10);
        const p = parseInt(factoryMatch[3], 10);
        const pc = 90 + g * 9 + (b - 1) * 3 + (p - 1);
        if (pc > 127) return null;
        return { pc, label: `${g}.${b}${p}` };
    }

    // User patches: 011 .. 933 -> PC 0 .. 89
    const userMatch = clean.match(/^([0-9])([1-3])([1-3])$/);
    if (userMatch) {
        const g = parseInt(userMatch[1], 10);
        const b = parseInt(userMatch[2], 10);
        const p = parseInt(userMatch[3], 10);
        const pc = g * 9 + (b - 1) * 3 + (p - 1);
        return { pc, label: `${g}${b}${p}` };
    }

    return null;
}

function updateMidiPcPreview() {
    const patchInput = document.getElementById('midiPatchInput');
    const preview = document.getElementById('midiPcPreview');
    if (!patchInput || !preview) return;

    const parsed = parsePatchToProgramChange(patchInput.value);
    if (!parsed) {
        preview.textContent = 'PC ?';
        preview.className = 'text-[11px] font-mono text-red-400';
        return;
    }
    preview.textContent = `PC ${parsed.pc}`;
    preview.className = 'text-[11px] font-mono text-neutral-400';
}

function updateMidiOutputControls() {
    const hasOut = Boolean(midiBridge.output && midiBridge.output.state === 'connected');
    const quickSendBtn = document.getElementById('quickSendMidiBtn');
    const patchInput = document.getElementById('midiPatchInput');
    const sendPcBtn = document.getElementById('sendMidiPcBtn');

    if (quickSendBtn) quickSendBtn.disabled = !hasOut;
    if (patchInput) patchInput.disabled = !hasOut;
    if (sendPcBtn) sendPcBtn.disabled = !hasOut;
    updateMidiPcPreview();
}

function formatProgramChangeToPatch(pc) {
    const clamped = Math.max(0, Math.min(127, Math.round(Number(pc) || 0)));

    if (clamped < 90) {
        const g = Math.floor(clamped / 9);
        const b = Math.floor((clamped % 9) / 3) + 1;
        const p = (clamped % 3) + 1;
        return `${g}${b}${p}`;
    }

    const offset = clamped - 90;
    const g = Math.floor(offset / 9);
    const b = Math.floor((offset % 9) / 3) + 1;
    const p = (offset % 3) + 1;
    return `${g}.${b}${p}`;
}

function stepMidiPatchInput(delta) {
    const patchInput = document.getElementById('midiPatchInput');
    if (!patchInput || patchInput.disabled) return;

    const current = parsePatchToProgramChange(patchInput.value);
    const basePc = current ? current.pc : 0;
    const nextPc = Math.max(0, Math.min(127, basePc + delta));

    patchInput.value = formatProgramChangeToPatch(nextPc);
    updateMidiPcPreview();
}

function sendProgramChangeToAmp() {
    const hasOut = Boolean(midiBridge.output && midiBridge.output.state === 'connected');
    const patchInput = document.getElementById('midiPatchInput');

    if (!hasOut) {
        showStatus('No MIDI Output connected.', 'error');
        return false;
    }

    const parsed = parsePatchToProgramChange(patchInput ? patchInput.value : '011');
    if (!parsed) {
        showStatus('Invalid patch (use 011–933 or 0.11–4.12).', 'error');
        return false;
    }

    const channel = dom.midiCcChannelSelect
        ? Math.max(0, Math.min(15, parseInt(dom.midiCcChannelSelect.value, 10) || 0))
        : 0;

    const statusByte = 0xc0 | channel;
    const sent = sendMidiBytesSafe([statusByte, parsed.pc]);

    if (sent) {
        showStatus(`Sent Patch ${parsed.label} (PC ${parsed.pc}) on Ch ${channel + 1}.`);
        return true;
    }

    showStatus('Failed to send Program Change.', 'error');
    return false;
}

function updateTemplateUi() {
    const badge = document.getElementById('templateBadge');
    const info = document.getElementById('templateInfoText');

    const rec = window.DG60SysEx?.loadTemplateRecord();
    updateMidiOutputControls();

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

function sendCurrentPatchViaSysEx(isAutoSend = false) {
    if (!midiBridge.output) {
        if (!isAutoSend) showStatus('No MIDI Output available.', 'error');
        return false;
    }
    try {
        const templateBytes = window.DG60SysEx?.loadTemplateBytes() || window.DG60SysEx?.createBasePatchBytes();
        const packet = window.DG60SysEx.jsonToSysEx(getCurrentSettings(), templateBytes);
        if (!sendMidiBytesSafe(packet)) {
            if (!isAutoSend) showStatus('MIDI Output not connected.', 'error');
            return false;
        }
        cancelPendingAutoSend();
        // syncActiveControllersToAmp(isAutoSend);
        if (!isAutoSend) {
            showStatus(`Sent ${packet.length}-byte patch dump to amp.`);
        }
        return true;
    } catch (err) {
        if (!isAutoSend) showStatus(`SysEx send failed: ${err.message}`, 'error');
        return false;
    }
}

function extractSyxFramesFromBytes(uint8Array) {
    if (!(uint8Array instanceof Uint8Array) || uint8Array.length === 0) {
        return [];
    }

    const frames = [];
    let frameStart = -1;

    for (let i = 0; i < uint8Array.length; i++) {
        const byte = uint8Array[i];
        if (byte === 0xf0) {
            frameStart = i;
        } else if (byte === 0xf7 && frameStart !== -1) {
            const rawFrame = uint8Array.slice(frameStart, i + 1);
            const cleaned = typeof stripActiveSensing === 'function'
                ? stripActiveSensing(rawFrame)
                : rawFrame;

            if (
                cleaned &&
                cleaned.length >= 2 &&
                cleaned[0] === 0xf0 &&
                cleaned[cleaned.length - 1] === 0xf7
            ) {
                frames.push(new Uint8Array(cleaned));
            }
            frameStart = -1;
        }
    }

    return frames;
}

async function importBulkSyxFile(file) {
    if (!file) return;

    const statusEl = document.getElementById('bulkCaptureStatus');
    const labelInput = document.getElementById('bulkBackupLabelInput');

    if (!window.DG60SysEx?.saveBulkBackup) {
        if (statusEl) statusEl.textContent = 'Import error: DG60SysEx storage unavailable.';
        showStatus('Bulk backup storage is unavailable.', 'error');
        return;
    }

    try {
        const arrayBuffer = await file.arrayBuffer();
        const frames = extractSyxFramesFromBytes(new Uint8Array(arrayBuffer));

        if (!frames.length) {
            if (statusEl) {
                statusEl.textContent = `Import failed for "${file.name}": no complete 0xF0..0xF7 SysEx frames found.`;
            }
            showStatus('No complete SysEx frames found in .syx file.', 'error');
            return;
        }

        const baseName = file.name.replace(/\.syx$/i, '').trim();
        const fallbackLabel = baseName || `Imported Bulk (${new Date().toLocaleDateString()})`;
        const label = (labelInput?.value || '').trim() || fallbackLabel;

        const saved = await window.DG60SysEx.saveBulkBackup(frames, label);
        await renderBulkBackupList();

        const totalBytes = frames.reduce((sum, frame) => sum + frame.length, 0);
        if (statusEl) {
            statusEl.textContent = `Imported "${saved.label}": ${frames.length} frames (${totalBytes} bytes).`;
        }
        showStatus(`Imported bulk backup "${saved.label}" (${frames.length} frames).`);
    } catch (err) {
        if (statusEl) {
            statusEl.textContent = `Import error: ${err.message}`;
        }
        showStatus(`Failed to import .syx file: ${err.message}`, 'error');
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
    const rawData = event.data;
    if (!rawData || rawData.length === 0) return;

    // Filter out 0xFE Active Sensing bytes everywhere before processing
    const data = stripActiveSensing(rawData);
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
            if (capBtn) capBtn.textContent = 'Arm Template Capture';
            try {
                window.DG60SysEx.saveTemplateBytes(u8, 'MIDI IN');
                updateTemplateUi();
    const hasConnectedOut = Boolean(midiBridge.output && midiBridge.output.state === 'connected');
    document.querySelectorAll('[data-send-backup]').forEach((btn) => {
        btn.disabled = !hasConnectedOut || midiBridge.bulkRestoring;
    });
                showStatus('Captured 148-byte patch as reference template!');
            } catch (err) {
                showStatus(err.message, 'error');
            }
        }

        if (midiBridge.autoReceive) {
            const decoded = window.DG60SysEx.sysExToJson(u8);
            applyMotorizedSettings(decoded, { fromIncomingMidi: true, triggerAutoSend: false });
            if (dom.presetNameInput/* && !dom.presetNameInput.value.trim() */) {
                dom.presetNameInput.value = 'Amp Dump';
            }
            showStatus(`Received single patch from amp (${decoded.ampMode}).`);
        }
    }
}

async function attachMidiInputPort(port) {
    if (!midiBridge.access) return;
    for (const inp of midiBridge.access.inputs.values()) {
        if (inp !== port) {
            inp.onmidimessage = null;
        }
    }
    midiBridge.input = port || null;
    if (midiBridge.input) {
        if (midiBridge.input.connection !== 'open') {
            try {
                await midiBridge.input.open();
            } catch {
                // Ignore open errors; browser may auto-open on message
            }
        }
        midiBridge.input.onmidimessage = handleIncomingMidiMessage;
    }
}

async function attachMidiOutputPort(port) {
    midiBridge.output = port || null;
    if (midiBridge.output && midiBridge.output.connection !== 'open') {
        try {
            await midiBridge.output.open();
        } catch {
            // Ignore open errors; send() can still work
        }
    }
    updateTemplateUi();
    updateMidiOutputControls();
    renderBulkBackupList();
    if (dom.ctrlLiveTxStatus) {
        const connectedOut = midiBridge.output && midiBridge.output.state === 'connected';
        dom.ctrlLiveTxStatus.textContent = connectedOut
            ? `MIDI OUT: ${midiBridge.output.name || 'Connected'}`
            : midiBridge.desiredOutput
                ? `MIDI OUT: Reconnecting (${midiBridge.desiredOutput.name || 'Port'})...`
                : 'MIDI OUT: Standby';
        dom.ctrlLiveTxStatus.className = connectedOut
            ? 'text-[11px] font-mono text-emerald-400'
            : 'text-[11px] font-mono text-neutral-400';
    }
}

async function performPortRebind(announceReconnect = false) {
    if (!midiBridge.access) return;

    const inSelect = document.getElementById('midiInputSelect');
    const outSelect = document.getElementById('midiOutputSelect');
    const bulkBtn = document.getElementById('startBulkBackupBtn');
    const capBtn = document.getElementById('captureTemplateNextBtn');
    const connBadge = document.getElementById('midiConnBadge');
    const tabDot = document.getElementById('midiTabDot');

    const inputs = Array.from(midiBridge.access.inputs.values());
    const outputs = Array.from(midiBridge.access.outputs.values());
    const connectedInputs = inputs.filter((p) => p.state === 'connected');
    const connectedOutputs = outputs.filter((p) => p.state === 'connected');

    if (!midiBridge.desiredInput && connectedInputs.length > 0) {
        midiBridge.desiredInput = makePortDescriptor(connectedInputs[0]);
    }
    if (!midiBridge.desiredOutput && connectedOutputs.length > 0) {
        midiBridge.desiredOutput = makePortDescriptor(connectedOutputs[0]);
    }

    const prevInId = midiBridge.input?.id || '';
    const prevOutId = midiBridge.output?.id || '';

    const matchedIn = findMatchingPort(midiBridge.access.inputs, midiBridge.desiredInput);
    const matchedOut = findMatchingPort(midiBridge.access.outputs, midiBridge.desiredOutput);

    if (inSelect) {
        const displayValue = matchedIn?.id || midiBridge.desiredInput?.id || '';
        const options = inputs.length
            ? inputs.map((i) => `<option value="${i.id}">${i.name || 'MIDI Input'}${i.state !== 'connected' ? ' (reconnecting)' : ''}</option>`).join('')
            : '<option value="">-- No MIDI Input --</option>';
        inSelect.innerHTML = options;
        if (displayValue && Array.from(inSelect.options).some((o) => o.value === displayValue)) {
            inSelect.value = displayValue;
        }
        inSelect.disabled = inputs.length === 0;
    }

    if (outSelect) {
        const displayValue = matchedOut?.id || midiBridge.desiredOutput?.id || '';
        const options = outputs.length
            ? outputs.map((o) => `<option value="${o.id}">${o.name || 'MIDI Output'}${o.state !== 'connected' ? ' (reconnecting)' : ''}</option>`).join('')
            : '<option value="">-- No MIDI Output --</option>';
        outSelect.innerHTML = options;
        if (displayValue && Array.from(outSelect.options).some((o) => o.value === displayValue)) {
            outSelect.value = displayValue;
        }
        outSelect.disabled = outputs.length === 0;
    }

    await attachMidiInputPort(matchedIn);
    await attachMidiOutputPort(matchedOut);

    if (matchedIn) midiBridge.desiredInput = makePortDescriptor(matchedIn);
    if (matchedOut) midiBridge.desiredOutput = makePortDescriptor(matchedOut);
    saveMidiPrefs();

    const hasActivePair = Boolean(matchedIn || matchedOut);
    if (bulkBtn) bulkBtn.disabled = !matchedIn;
    if (capBtn) capBtn.disabled = !matchedIn;

    if (connBadge) {
        if (hasActivePair) {
            connBadge.textContent = `Connected (${connectedInputs.length} IN / ${connectedOutputs.length} OUT)`;
            connBadge.className = 'text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-teal-950/80 border border-teal-700 text-teal-300';
        } else if (midiBridge.desiredInput || midiBridge.desiredOutput) {
            connBadge.textContent = 'Reconnecting MIDI...';
            connBadge.className = 'text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-amber-950/80 border border-amber-700 text-amber-300';
        } else {
            connBadge.textContent = 'No Ports Found';
            connBadge.className = 'text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-neutral-900 border border-neutral-700 text-neutral-400';
        }
    }

    if (tabDot) {
        tabDot.className = hasActivePair
            ? 'inline-block w-2 h-2 rounded-full bg-emerald-400'
            : (midiBridge.desiredInput || midiBridge.desiredOutput)
                ? 'inline-block w-2 h-2 rounded-full bg-amber-400'
                : 'inline-block w-2 h-2 rounded-full bg-neutral-600';
        tabDot.title = hasActivePair ? 'MIDI Connected' : 'MIDI Reconnecting / Disconnected';
    }

    if (announceReconnect && (matchedIn?.id !== prevInId || matchedOut?.id !== prevOutId) && (matchedIn || matchedOut)) {
        const names = [matchedIn?.name, matchedOut?.name].filter(Boolean).join(' / ');
        showStatus(`MIDI connected: ${names}`);
    }
}

function schedulePortRebind(announceReconnect = false) {
    midiBridge.rebindPromise = midiBridge.rebindPromise
        .then(() => performPortRebind(announceReconnect))
        .catch((err) => console.warn('MIDI rebind error:', err));
    return midiBridge.rebindPromise;
}

async function connectWebMidi(silentAuto = true) {
    const connBadge = document.getElementById('midiConnBadge');
    if (!navigator.requestMIDIAccess) {
        if (connBadge) {
            connBadge.textContent = 'Web MIDI Unsupported';
            connBadge.className = 'text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-red-950/80 border border-red-700 text-red-300';
        }
        if (!silentAuto) showStatus('Web MIDI is not supported in this browser.', 'error');
        return;
    }
    try {
        const saved = loadSavedMidiPrefs();
        if (!midiBridge.desiredInput && saved.inDesc) midiBridge.desiredInput = saved.inDesc;
        if (!midiBridge.desiredOutput && saved.outDesc) midiBridge.desiredOutput = saved.outDesc;

        midiBridge.access = await navigator.requestMIDIAccess({ sysex: true });
        midiBridge.access.onstatechange = () => {
            schedulePortRebind(true);
        };
        await schedulePortRebind(false);
        if (!silentAuto) {
            showStatus('Web MIDI (SysEx) connected.');
        }
    } catch (err) {
        if (connBadge) {
            connBadge.textContent = 'MIDI Permission Blocked';
            connBadge.className = 'text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-red-950/80 border border-red-700 text-red-300';
        }
        if (!silentAuto) {
            showStatus(`MIDI error: ${err.message}`, 'error');
        }
    }
}

function sleepMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
}

async function extractBackupSysExFrames(backupRecord) {
    if (Array.isArray(backupRecord?.packets) && backupRecord.packets.length > 0) {
        return backupRecord.packets
            .map((pkt) => (pkt instanceof Uint8Array ? pkt : new Uint8Array(pkt)))
            .filter((u8) => u8.length > 0);
    }
    if (window.DG60SysEx?.buildBulkSyxBlob) {
        const blob = window.DG60SysEx.buildBulkSyxBlob(backupRecord);
        const buf = new Uint8Array(await blob.arrayBuffer());
        const frames = [];
        let start = -1;
        for (let i = 0; i < buf.length; i++) {
            if (buf[i] === 0xf0) {
                start = i;
            } else if (buf[i] === 0xf7 && start !== -1) {
                frames.push(buf.slice(start, i + 1));
                start = -1;
            }
        }
        if (frames.length > 0) return frames;
        if (buf.length > 0) return [buf];
    }
    return [];
}

async function sendBulkBackupToAmp(backupRecord) {
    if (!midiBridge.output || midiBridge.output.state !== 'connected') {
        showStatus('No MIDI Output connected.', 'error');
        return;
    }
    if (midiBridge.bulkRestoring) {
        showStatus('Bulk backup restore is already in progress.', 'error');
        return;
    }

    const frames = await extractBackupSysExFrames(backupRecord);
    if (!frames.length) {
        showStatus('Backup contains no valid SysEx frames.', 'error');
        return;
    }

    const confirmed = await openConfirmModal({
        title: 'Send Full Backup to Amp',
        message: `Send "${backupRecord.label}" (${frames.length} SysEx frames, ${BULK_RESTORE_FRAME_DELAY_MS} ms interval) to the DG60FX-112?\n\nThis will overwrite the user patches stored in the amplifier.`,
        buttons: [
            {
                label: 'Cancel',
                value: 'cancel',
                cancel: true,
                className: 'bg-neutral-800 hover:bg-neutral-700 text-neutral-300 border border-neutral-700 font-mono text-xs px-3.5 py-2 rounded transition-all'
            },
            {
                label: 'Send to Amp',
                value: 'send',
                className: 'bg-amber-600 hover:bg-amber-500 text-slate-950 font-mono text-xs font-bold px-3.5 py-2 rounded transition-all'
            }
        ]
    });

    if (confirmed !== 'send') return;

    const statusEl = document.getElementById('bulkCaptureStatus');
    midiBridge.bulkRestoring = true;
    document.querySelectorAll('[data-send-backup]').forEach((btn) => {
        btn.disabled = true;
    });

    try {
        for (let i = 0; i < frames.length; i++) {
            if (statusEl) {
                statusEl.textContent = `Sending backup "${backupRecord.label}": frame ${i + 1} / ${frames.length}...`;
            }
            const ok = sendMidiBytesSafe(frames[i]);
            if (!ok) {
                throw new Error(`MIDI OUT disconnected at frame ${i + 1}/${frames.length}`);
            }
            if (i < frames.length - 1 && BULK_RESTORE_FRAME_DELAY_MS > 0) {
                await sleepMs(BULK_RESTORE_FRAME_DELAY_MS);
            }
        }
        if (statusEl) {
            statusEl.textContent = `Sent "${backupRecord.label}" (${frames.length} frames) to amp.`;
        }
        showStatus(`Backup "${backupRecord.label}" sent to amp (${frames.length} frames).`);
    } catch (err) {
        if (statusEl) {
            statusEl.textContent = `Restore error: ${err.message}`;
        }
        showStatus(`Failed to send backup: ${err.message}`, 'error');
    } finally {
        midiBridge.bulkRestoring = false;
        const hasConnectedOut = Boolean(midiBridge.output && midiBridge.output.state === 'connected');
        document.querySelectorAll('[data-send-backup]').forEach((btn) => {
            btn.disabled = !hasConnectedOut;
        });
    }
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
        const hasConnectedOut = Boolean(midiBridge.output && midiBridge.output.state === 'connected');
        listEl.innerHTML = items.map((item) => `
            <div class="flex flex-wrap items-center justify-between gap-2 text-xs font-mono bg-neutral-900 border border-neutral-800 rounded px-3 py-2">
                <div class="min-w-0">
                    <div class="text-amber-200 truncate">${item.label}</div>
                    <div class="text-[11px] text-neutral-400">${item.packetCount} packets · ${item.totalBytes} bytes · ${new Date(item.createdAt).toLocaleString()}</div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                    <button type="button" data-send-backup="${item.id}" ${hasConnectedOut && !midiBridge.bulkRestoring ? '' : 'disabled'} title="Send backup back to Amp" class="bg-amber-600 hover:bg-amber-500 disabled:opacity-45 disabled:cursor-not-allowed text-slate-950 font-bold px-2.5 py-1 rounded text-[11px]">To Amp</button>
                    <button type="button" data-download-backup="${item.id}" title="Download .syx file" class="bg-neutral-800 hover:bg-neutral-700 text-amber-200 border border-neutral-700 px-2.5 py-1 rounded text-[11px]">.syx</button>
                    <button type="button" data-delete-backup="${item.id}" title="Delete backup" class="bg-red-950/60 hover:bg-red-900 text-red-300 border border-red-800/50 px-2 py-1 rounded text-[11px]">Del</button>
                </div>
            </div>
        `).join('');
    } catch (err) {
        listEl.innerHTML = `<div class="text-xs font-mono text-red-400">IndexedDB error: ${err.message}</div>`;
    }
}

function initMidiBridge() {
    const inSelect = document.getElementById('midiInputSelect');
    const outSelect = document.getElementById('midiOutputSelect');
    const quickSendBtn = document.getElementById('quickSendMidiBtn');
    const patchInput = document.getElementById('midiPatchInput');
    const sendPcBtn = document.getElementById('sendMidiPcBtn');
    const autoRecvCheckbox = document.getElementById('autoReceivePatchCheckbox');
    const autoSendCheckbox = document.getElementById('autoSendPatchCheckbox');
    const templateFileInput = document.getElementById('templateSyxInput');
    const captureTemplateBtn = document.getElementById('captureTemplateNextBtn');
    const bulkBtn = document.getElementById('startBulkBackupBtn');
    const listEl = document.getElementById('bulkBackupList');
    const importBulkBtn = document.getElementById('importBulkSyxBtn');
    const bulkSyxInput = document.getElementById('bulkSyxInput');

    const saved = loadSavedMidiPrefs();
    midiBridge.desiredInput = saved.inDesc;
    midiBridge.desiredOutput = saved.outDesc;
    midiBridge.autoSendEnabled = saved.autoSendEnabled;

    updateTemplateUi();
    renderBulkBackupList();

    if (autoRecvCheckbox) {
        midiBridge.autoReceive = autoRecvCheckbox.checked;
        autoRecvCheckbox.addEventListener('change', () => {
            midiBridge.autoReceive = autoRecvCheckbox.checked;
        });
    }

    if (autoSendCheckbox) {
        autoSendCheckbox.checked = midiBridge.autoSendEnabled;
        autoSendCheckbox.addEventListener('change', () => {
            midiBridge.autoSendEnabled = autoSendCheckbox.checked;
            saveMidiPrefs();
            if (!midiBridge.autoSendEnabled) {
                cancelPendingAutoSend();
            }
        });
    }

    if (inSelect) {
        inSelect.addEventListener('change', () => {
            const port = midiBridge.access?.inputs.get(inSelect.value) || null;
            midiBridge.desiredInput = port ? makePortDescriptor(port) : null;
            saveMidiPrefs();
            schedulePortRebind(false);
        });
    }

    if (outSelect) {
        outSelect.addEventListener('change', () => {
            const port = midiBridge.access?.outputs.get(outSelect.value) || null;
            midiBridge.desiredOutput = port ? makePortDescriptor(port) : null;
            saveMidiPrefs();
            schedulePortRebind(false);
        });
    }

    // Re-check port state when tab/window regains visibility after USB/BLE sleep
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            if (midiBridge.access) {
                schedulePortRebind(false);
            } else {
                connectWebMidi(true);
            }
        }
    });

    if (quickSendBtn) quickSendBtn.addEventListener('click', () => sendCurrentPatchViaSysEx(false));

    if (sendPcBtn) sendPcBtn.addEventListener('click', () => sendProgramChangeToAmp());

    if (patchInput) {
        patchInput.addEventListener('input', () => updateMidiPcPreview());
        patchInput.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowUp') {
                e.preventDefault();
                stepMidiPatchInput(1);
            } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                stepMidiPatchInput(-1);
            } else if (e.key === 'Enter') {
                e.preventDefault();
                sendProgramChangeToAmp();
            }
        });
    }

    if (captureTemplateBtn) {
        captureTemplateBtn.addEventListener('click', () => {
            midiBridge.captureNextAsTemplate = !midiBridge.captureNextAsTemplate;
            captureTemplateBtn.textContent = midiBridge.captureNextAsTemplate
                ? 'Waiting for Single Dump...'
                : 'Arm Template Capture';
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
            const targetBtn = e.target.closest('button');
            if (!targetBtn) return;
            const sendId = targetBtn.getAttribute('data-send-backup');
            const dlId = targetBtn.getAttribute('data-download-backup');
            const delId = targetBtn.getAttribute('data-delete-backup');

            if (sendId) {
                const all = await window.DG60SysEx.getAllBulkBackups();
                const found = all.find((item) => item.id === Number(sendId));
                if (!found) return;
                await sendBulkBackupToAmp(found);
            } else if (dlId) {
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

    if (importBulkBtn && bulkSyxInput) {
        importBulkBtn.addEventListener('click', () => {
            bulkSyxInput.click();
        });

        bulkSyxInput.addEventListener('change', async () => {
            const file = bulkSyxInput.files && bulkSyxInput.files[0];
            bulkSyxInput.value = '';
            if (file) {
                await importBulkSyxFile(file);
            }
        });
    }

    // Automatically request Web MIDI SysEx access on startup
    connectWebMidi(true);
}

// ============================================================================
// Application Bootstrap
// ============================================================================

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
        loadSelectedPreset(false);
    }
}

initApp();
