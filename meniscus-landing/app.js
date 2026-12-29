import 'number-flow';
import { fragment } from './meniscus-shader.js';

function updateNumberFlow(el, numValue, { prefix = '', suffix = '', format = undefined, digits = undefined } = {}) {
  if (!el) return;
  if (typeof el.update === 'function') {
    el.numberPrefix = prefix;
    el.numberSuffix = suffix;
    if (format) el.format = format;
    if (digits) el.digits = digits;
    el.update(numValue);
  } else {
    el.textContent = `${prefix}${numValue}${suffix}`;
  }
}

function setFieldError(fieldEl, statusId) {
  if (!fieldEl) return;
  fieldEl.setAttribute('aria-invalid', 'true');
  if (statusId) fieldEl.setAttribute('aria-describedby', statusId);
}

function clearFieldError(fieldEl) {
  if (!fieldEl) return;
  fieldEl.removeAttribute('aria-invalid');
  fieldEl.removeAttribute('aria-describedby');
}

function syncRadioGroup(groupEl, activeEl) {
  if (!groupEl) return;
  const radios = [...groupEl.querySelectorAll('[role="radio"]')];
  if (radios.length === 0) return;
  const fallbackFirst = !activeEl || !radios.includes(activeEl);
  radios.forEach((btn, idx) => {
    const active = btn === activeEl;
    btn.classList.toggle('is-selected', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
    btn.tabIndex = active || (fallbackFirst && idx === 0) ? 0 : -1;
  });
}

function initRadioGroup(groupEl, onSelect) {
  if (!groupEl) return;
  const radios = [...groupEl.querySelectorAll('[role="radio"]')];
  if (radios.length === 0) return;
  const current = radios.find(r => r.getAttribute('aria-checked') === 'true' || r.classList.contains('is-selected')) || radios[0];
  syncRadioGroup(groupEl, current);

  radios.forEach(btn => {
    btn.addEventListener('click', () => {
      syncRadioGroup(groupEl, btn);
      onSelect(btn);
    });
  });

  groupEl.addEventListener('keydown', event => {
    const target = event.target?.closest('[role="radio"]');
    const idx = radios.indexOf(target);
    if (idx === -1) return;
    let next = -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (idx + 1) % radios.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (idx - 1 + radios.length) % radios.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = radios.length - 1;
    if (next === -1) return;
    event.preventDefault();
    syncRadioGroup(groupEl, radios[next]);
    radios[next].focus();
    onSelect(radios[next]);
  });
}

async function downloadAuthenticatedIcs(token, refCode, statusEl) {
  if (!token) {
    if (statusEl) statusEl.textContent = 'Check your confirmation email for your calendar invite.';
    return;
  }
  try {
    const res = await fetch('/api/bookings/ics', {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) {
      if (statusEl) statusEl.textContent = 'Could not download calendar invite.';
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `meniscus-${refCode || 'session'}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    if (statusEl) statusEl.textContent = 'Could not reach booking service for calendar invite.';
  }
}

const AVAILABILITY_CACHE_TTL_MS = 60_000;
const availabilityCache = new Map();
function clearAvailabilityCache() {
  availabilityCache.clear();
}

const SESSION_PREP_CLIENT = {
  initial: {
    cat: 'ngakso',
    title: 'Pre-Session Preparation · Vocal Resonance & Settling',
    body: 'Keep warm water or herbal tea nearby. If joining online, a quiet space where you can rest your eyes during the five acoustic resonance tones (E · YAM · RAM · BAM · LAM) is ideal.',
    checklist: [
      'Keep warm water or mild herbal tea within reach.',
      'Choose a quiet space where you can rest your eyes and exhale audibly.',
      'Avoid a heavy meal 60 minutes prior so the diaphragm moves freely.'
    ]
  },
  ongoing: {
    cat: 'nejang',
    title: 'Pre-Session Preparation · Breath & Movement (Né-Jang)',
    body: 'Wear comfortable, unrestrictive clothing for gentle seated joint-clearing movements (Né-Jang) and soft lower-belly vessel breath (Bumpachen).',
    checklist: [
      'Wear loose, unrestrictive clothing around the waist and shoulders.',
      'Prepare a comfortable cushion or upright chair with space to circle your arms.',
      'Have warm water nearby and let your practitioner know of any dizziness or blood-pressure considerations.'
    ]
  },
  immersion: {
    cat: 'horme',
    title: 'Pre-Session Preparation · Warm Herbal Compress (Hor-mé)',
    body: 'For online sessions, you may optionally prepare 1 tsp freshly ground nutmeg (or cumin) tied in a small cotton square with a small bowl of warm sesame oil so we can work through the tension points together.',
    checklist: [
      'In-person: warm spiced-oil compresses and tea are prepared for you — arrive 5 minutes early.',
      'Online (optional): tie 1 tsp ground nutmeg or cumin in a small cotton cloth beside warm sesame oil.',
      'Please note any spice, sesame oil, or heat sensitivities during intake so we tailor your compress.'
    ]
  }
};

function escapeHtmlText(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderSessionPrepCard(el, sessionId, prepOverride = null) {
  if (!el) return;
  const prep = prepOverride || SESSION_PREP_CLIENT[sessionId] || SESSION_PREP_CLIENT.initial;
  if (!prep) {
    el.hidden = true;
    el.innerHTML = '';
    return;
  }
  const items = Array.isArray(prep.checklist) ? prep.checklist : [];
  el.hidden = false;
  el.innerHTML = `
    <span class="session-prep-kicker">${escapeHtmlText(prep.title || 'Session Preparation')}</span>
    <p class="session-prep-body">${escapeHtmlText(prep.body || '')}</p>
    ${items.length ? `<ul class="session-prep-list">${items.map(i => `<li>${escapeHtmlText(i)}</li>`).join('')}</ul>` : ''}
  `;
}

function getCalendarMonthStr(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function formatCalendarMonthLabel(date) {
  return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

function formatShortYmdLabel(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  if (!m) return String(ymd || '');
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function getDefaultMaxBookableMonth(horizonDays = 60, now = new Date()) {
  const maxDate = new Date(now.getTime() + Math.max(1, horizonDays) * 86_400_000);
  return getCalendarMonthStr(maxDate);
}

function isAtOrBeforeCurrentMonth(date, now = new Date()) {
  return (
    date.getFullYear() < now.getFullYear() ||
    (date.getFullYear() === now.getFullYear() && date.getMonth() <= now.getMonth())
  );
}

function isAtOrAfterMaxMonth(date, maxMonthStr) {
  if (!maxMonthStr) return false;
  return getCalendarMonthStr(date) >= maxMonthStr;
}

/**
 * Shared availability calendar state controller used by both
 * Booking Step II (#bstep-2) and Self-Serve Rescheduling (#manage-reschedule-bench).
 * Tracks explicit states: 'idle' | 'loading' | 'ready' | 'empty' | 'error'.
 */
function createAvailabilityCalendarController({
  calSheetEl,
  prevBtn,
  nextBtn,
  monthLabelEl,
  daysGridEl,
  slotHeadingEl,
  slotListEl,
  recoveryEl,
  statusEl,
  tzCaptionEl,
  dateDatasetKey = 'calYmd',
  dateAttrName = 'data-cal-ymd',
  slotDatasetKey = 'slotUtc',
  slotAttrName = 'data-slot-utc',
  useCache = false,
  enableAlternateMode = false,
  enableWaitlist = false,
  loadingStatusText = 'Checking openings...',
  getRequestParams,
  onSelectionChange,
  onSwitchMode,
  onOpenWaitlist,
  onDrop
}) {
  const clientTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Toronto';
  if (tzCaptionEl) tzCaptionEl.textContent = `Times shown in ${clientTz}`;

  let state = 'idle';
  let monthDate = new Date();
  monthDate.setDate(1);
  let monthAvailability = {};
  let maxBookableMonth = getDefaultMaxBookableMonth(60);
  let nextAvailableDate = null;
  let alternateMode = null;
  let alternateModeNextDate = null;
  let pendingTargetDateYmd = null;
  let selectedDateYmd = null;
  let selectedSlotUtc = null;
  let highlightedDates = new Set();
  let abortCtrl = null;
  let reqSeq = 0;

  function emitSelection() {
    onSelectionChange?.({
      dateYmd: selectedDateYmd,
      slotUtc: selectedSlotUtc,
      state,
      maxBookableMonth
    });
  }

  function syncMonthBounds() {
    if (prevBtn) prevBtn.disabled = isAtOrBeforeCurrentMonth(monthDate);
    if (nextBtn) nextBtn.disabled = isAtOrAfterMaxMonth(monthDate, maxBookableMonth);
  }

  function setLiveStatus(text, { isError = false } = {}) {
    if (!statusEl) return;
    statusEl.classList.toggle('is-error', isError);
    statusEl.textContent = text;
  }

  function renderRecoveryBlock({
    title,
    copy,
    isError = false,
    showRetry = false,
    showNextMonth = false,
    jumpDateYmd = null,
    altMode = null,
    altModeDateYmd = null,
    showWaitlist = false
  }) {
    if (!recoveryEl) return;
    recoveryEl.hidden = false;
    recoveryEl.classList.toggle('is-error', isError);
    recoveryEl.textContent = '';

    const titleEl = document.createElement('p');
    titleEl.className = 'slot-recovery-title';
    titleEl.textContent = title;
    recoveryEl.appendChild(titleEl);

    if (copy) {
      const copyEl = document.createElement('p');
      copyEl.className = 'slot-recovery-copy';
      copyEl.textContent = copy;
      recoveryEl.appendChild(copyEl);
    }

    const hasActions = showRetry || showNextMonth || jumpDateYmd || (altMode && altModeDateYmd) || showWaitlist;
    if (hasActions) {
      const actionsEl = document.createElement('div');
      actionsEl.className = 'slot-recovery-actions';

      if (showRetry) {
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'note-action note-release';
        retryBtn.dataset.calRetry = 'true';
        retryBtn.textContent = 'Retry';
        retryBtn.addEventListener('click', () => {
          loadMonth({ forceRefresh: true });
          onDrop?.(retryBtn, 0.34);
        });
        actionsEl.appendChild(retryBtn);
      }

      if (jumpDateYmd) {
        const jumpBtn = document.createElement('button');
        jumpBtn.type = 'button';
        jumpBtn.className = 'note-action note-release';
        jumpBtn.dataset.calJumpDate = jumpDateYmd;
        jumpBtn.textContent = `Jump to next opening (${formatShortYmdLabel(jumpDateYmd)}) →`;
        jumpBtn.addEventListener('click', () => {
          jumpToDate(jumpDateYmd);
          onDrop?.(jumpBtn, 0.34);
        });
        actionsEl.appendChild(jumpBtn);
      } else if (showNextMonth) {
        const nextMonthBtn = document.createElement('button');
        nextMonthBtn.type = 'button';
        nextMonthBtn.className = 'note-action note-release';
        nextMonthBtn.dataset.calNextMonth = 'true';
        nextMonthBtn.textContent = 'Check next month →';
        nextMonthBtn.addEventListener('click', () => {
          goToNextMonth();
          onDrop?.(nextMonthBtn, 0.34);
        });
        actionsEl.appendChild(nextMonthBtn);
      }

      if (altMode && altModeDateYmd) {
        const altLabel = altMode === 'online' ? 'Online' : 'In-person';
        const altBtn = document.createElement('button');
        altBtn.type = 'button';
        altBtn.className = 'note-action';
        altBtn.dataset.calSwitchMode = altMode;
        altBtn.textContent = `Switch to ${altLabel} (${formatShortYmdLabel(altModeDateYmd)})`;
        altBtn.addEventListener('click', () => {
          onSwitchMode?.(altMode, altModeDateYmd);
          onDrop?.(altBtn, 0.34);
        });
        actionsEl.appendChild(altBtn);
      }

      if (showWaitlist) {
        const wlBtn = document.createElement('button');
        wlBtn.type = 'button';
        wlBtn.className = 'note-action';
        wlBtn.dataset.calOpenWaitlist = 'true';
        wlBtn.textContent = 'Join 1:1 waitlist';
        wlBtn.addEventListener('click', () => {
          onOpenWaitlist?.();
          onDrop?.(wlBtn, 0.34);
        });
        actionsEl.appendChild(wlBtn);
      }

      recoveryEl.appendChild(actionsEl);
    }
  }

  function renderSlotPane() {
    if (!slotListEl || !slotHeadingEl) return;
    const monthLabel = formatCalendarMonthLabel(monthDate);
    const atMaxMonth = isAtOrAfterMaxMonth(monthDate, maxBookableMonth);

    if (state === 'loading') {
      slotHeadingEl.textContent = `${monthLabel} availability`;
      slotListEl.hidden = true;
      slotListEl.innerHTML = '';
      renderRecoveryBlock({
        title: `Checking open times for ${monthLabel}...`,
        copy: 'Fetching live availability.',
        isError: false,
        showRetry: false,
        showNextMonth: false
      });
      return;
    }

    if (state === 'error') {
      slotHeadingEl.textContent = `${monthLabel} availability`;
      slotListEl.hidden = true;
      slotListEl.innerHTML = '';
      renderRecoveryBlock({
        title: `Could not load open times for ${monthLabel}.`,
        copy: atMaxMonth
          ? 'Check your connection and retry.'
          : 'Check your connection or try the next month.',
        isError: true,
        showRetry: true,
        showNextMonth: !atMaxMonth
      });
      return;
    }

    if (state === 'empty') {
      slotHeadingEl.textContent = `${monthLabel} availability`;
      slotListEl.hidden = true;
      slotListEl.innerHTML = '';
      const hasJump = Boolean(nextAvailableDate);
      const hasAlt = Boolean(enableAlternateMode && alternateMode && alternateModeNextDate);
      const copy = hasJump
        ? `No openings remain in ${monthLabel}. Jump straight to the next available date within the 60-day window.`
        : atMaxMonth
          ? 'Bookings open up to 60 days ahead. Join the 1:1 waitlist for cancellation alerts or new windows.'
          : 'This month is full. Check the next month or join the 1:1 waitlist.';
      renderRecoveryBlock({
        title: `No open times in ${monthLabel}.`,
        copy,
        isError: false,
        showRetry: false,
        showNextMonth: !atMaxMonth && !hasJump,
        jumpDateYmd: hasJump ? nextAvailableDate : null,
        altMode: hasAlt ? alternateMode : null,
        altModeDateYmd: hasAlt ? alternateModeNextDate : null,
        showWaitlist: enableWaitlist
      });
      return;
    }

    if (recoveryEl) {
      recoveryEl.hidden = true;
      recoveryEl.classList.remove('is-error');
      recoveryEl.textContent = '';
    }
    slotListEl.hidden = false;
    slotListEl.classList?.remove?.('is-ready-fade');
    void slotListEl.offsetWidth;
    slotListEl.classList?.add?.('is-ready-fade');

    if (!selectedDateYmd || !monthAvailability[selectedDateYmd]) {
      slotHeadingEl.textContent = 'Select an open date';
      slotListEl.innerHTML = '';
      return;
    }

    const [y, m, d] = selectedDateYmd.split('-').map(Number);
    const dateObj = new Date(y, m - 1, d);
    slotHeadingEl.textContent = dateObj.toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'short',
      day: 'numeric'
    });

    const slots = monthAvailability[selectedDateYmd] || [];
    const hasSelected = slots.some(s => s.startUtc === selectedSlotUtc);
    slotListEl.innerHTML = slots
      .map((s, idx) => {
        const label = new Date(s.startUtc).toLocaleTimeString('en-US', {
          hour: 'numeric',
          minute: '2-digit'
        });
        const isSel = s.startUtc === selectedSlotUtc;
        const tabIdx = isSel || (!hasSelected && idx === 0) ? 0 : -1;
        return `<button type="button" class="slot-btn ${isSel ? 'is-selected' : ''}" role="option" aria-selected="${isSel ? 'true' : 'false'}" tabindex="${tabIdx}" ${slotAttrName}="${s.startUtc}">${label}</button>`;
      })
      .join('');

    const slotBtns = [...slotListEl.querySelectorAll(`[${slotAttrName}]`)];
    const activateSlot = btn => {
      selectedSlotUtc = btn.dataset[slotDatasetKey];
      slotBtns.forEach(b => {
        const active = b === btn;
        b.classList.toggle('is-selected', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
        b.tabIndex = active ? 0 : -1;
      });
      setLiveStatus('');
      emitSelection();
      onDrop?.(btn, 0.36);
    };

    slotBtns.forEach((btn, idx) => {
      btn.addEventListener('click', () => activateSlot(btn));
      btn.addEventListener('keydown', event => {
        let next = -1;
        if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (idx + 1) % slotBtns.length;
        else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = (idx - 1 + slotBtns.length) % slotBtns.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = slotBtns.length - 1;
        if (next === -1) return;
        event.preventDefault();
        slotBtns.forEach((b, i) => {
          b.tabIndex = i === next ? 0 : -1;
        });
        slotBtns[next].focus();
      });
    });
  }

  function renderCalendarGrid() {
    if (!daysGridEl) return;
    const year = monthDate.getFullYear();
    const month = monthDate.getMonth();
    const firstWeekday = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    let html = '';
    for (let i = 0; i < firstWeekday; i++) {
      html += `<span class="cal-day is-empty" aria-hidden="true"></span>`;
    }

    const availDates = Object.keys(monthAvailability);
    if (availDates.length === 0) {
      selectedDateYmd = null;
      selectedSlotUtc = null;
      pendingTargetDateYmd = null;
    } else {
      if (pendingTargetDateYmd && monthAvailability[pendingTargetDateYmd]) {
        selectedDateYmd = pendingTargetDateYmd;
        selectedSlotUtc = null;
        pendingTargetDateYmd = null;
      } else if (!selectedDateYmd || !monthAvailability[selectedDateYmd]) {
        selectedDateYmd = availDates[0];
        selectedSlotUtc = null;
      } else if (
        selectedSlotUtc &&
        !(monthAvailability[selectedDateYmd] || []).some(s => s.startUtc === selectedSlotUtc)
      ) {
        selectedSlotUtc = null;
      }
      pendingTargetDateYmd = null;
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const ymd = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const slots = monthAvailability[ymd] || [];
      const hasSlots = slots.length > 0;
      const isSelected = hasSlots && ymd === selectedDateYmd;
      const isSeriesDate = highlightedDates.has(ymd);
      const isTabStop = hasSlots && (isSelected || (!selectedDateYmd && ymd === availDates[0]));
      const fullLabel = new Date(year, month, d).toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric'
      });
      html += `<button type="button" class="cal-day ${hasSlots ? 'is-available' : ''} ${isSelected ? 'is-selected' : ''} ${isSeriesDate ? 'is-series-date' : ''}" ${dateAttrName}="${ymd}" aria-label="${fullLabel}${hasSlots ? `, ${slots.length} open times` : ', unavailable'}" aria-pressed="${isSelected ? 'true' : 'false'}" ${hasSlots ? `tabindex="${isTabStop ? 0 : -1}"` : 'disabled'}>${d}</button>`;
    }
    daysGridEl.innerHTML = html;

    const availBtns = [...daysGridEl.querySelectorAll(`[${dateAttrName}]:not([disabled])`)];
    if (availBtns.length > 0 && !availBtns.some(b => b.tabIndex === 0)) {
      availBtns[0].tabIndex = 0;
    }

    availBtns.forEach((btn, idx) => {
      btn.addEventListener('click', () => {
        selectedDateYmd = btn.dataset[dateDatasetKey];
        selectedSlotUtc = null;
        availBtns.forEach(b => {
          const active = b === btn;
          b.classList.toggle('is-selected', active);
          b.setAttribute('aria-pressed', active ? 'true' : 'false');
          b.tabIndex = active ? 0 : -1;
        });
        emitSelection();
        renderSlotPane();
        onDrop?.(btn, 0.32);
      });
      btn.addEventListener('keydown', event => {
        let next = -1;
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (idx + 1) % availBtns.length;
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (idx - 1 + availBtns.length) % availBtns.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = availBtns.length - 1;
        if (next === -1) return;
        event.preventDefault();
        availBtns.forEach((b, i) => {
          b.tabIndex = i === next ? 0 : -1;
        });
        availBtns[next].focus();
      });
    });

    emitSelection();
    renderSlotPane();
  }

  function applyLoadedAvailability(payload) {
    const days = payload && typeof payload === 'object' && 'days' in payload ? (payload.days || {}) : (payload || {});
    monthAvailability = days;
    if (payload?.maxBookableMonth) maxBookableMonth = payload.maxBookableMonth;
    nextAvailableDate = payload?.nextAvailableDate || null;
    alternateMode = payload?.alternateMode || null;
    alternateModeNextDate = payload?.alternateModeNextDate || null;

    const hasOpenings = Object.keys(monthAvailability).length > 0;
    state = hasOpenings ? 'ready' : 'empty';
    calSheetEl?.classList.remove('is-loading');
    daysGridEl?.removeAttribute('aria-busy');
    syncMonthBounds();
    if (hasOpenings) {
      setLiveStatus('');
    } else if (nextAvailableDate) {
      setLiveStatus(`No openings in ${formatCalendarMonthLabel(monthDate)} — next opening ${formatShortYmdLabel(nextAvailableDate)}.`);
    } else {
      setLiveStatus(`No openings in ${formatCalendarMonthLabel(monthDate)} within the 60-day booking window.`);
    }
    renderCalendarGrid();
  }

  function applyErrorState(liveMessage) {
    monthAvailability = {};
    nextAvailableDate = null;
    alternateModeNextDate = null;
    selectedDateYmd = null;
    selectedSlotUtc = null;
    state = 'error';
    calSheetEl?.classList.remove('is-loading');
    daysGridEl?.removeAttribute('aria-busy');
    syncMonthBounds();
    setLiveStatus(liveMessage, { isError: true });
    renderCalendarGrid();
  }

  async function loadMonth({ forceRefresh = false } = {}) {
    const reqParams = getRequestParams?.();
    if (!reqParams) return;

    syncMonthBounds();
    const monthStr = getCalendarMonthStr(monthDate);
    const monthLabel = formatCalendarMonthLabel(monthDate);
    if (monthLabelEl) monthLabelEl.textContent = monthLabel;

    const cacheKey = `${reqParams.session}|${reqParams.mode}|${monthStr}`;
    if (useCache && !forceRefresh) {
      const cached = availabilityCache.get(cacheKey);
      if (cached && Date.now() - cached.at < AVAILABILITY_CACHE_TTL_MS) {
        abortCtrl?.abort();
        abortCtrl = null;
        ++reqSeq;
        applyLoadedAvailability(cached.payload);
        return;
      }
    }

    abortCtrl?.abort();
    abortCtrl = new AbortController();
    const mySeq = ++reqSeq;

    state = 'loading';
    calSheetEl?.classList.add('is-loading');
    daysGridEl?.setAttribute('aria-busy', 'true');
    setLiveStatus(loadingStatusText);
    renderSlotPane();
    emitSelection();

    try {
      const res = await fetch(
        `/api/availability?session=${encodeURIComponent(reqParams.session)}&mode=${encodeURIComponent(reqParams.mode)}&month=${encodeURIComponent(monthStr)}`,
        {
          headers: reqParams.headers || undefined,
          signal: abortCtrl.signal
        }
      );
      if (mySeq !== reqSeq) return;
      if (!res.ok) {
        applyErrorState(`Could not load open times for ${monthLabel}.`);
        return;
      }
      const data = await res.json();
      if (mySeq !== reqSeq) return;
      const payload = {
        days: data.days || {},
        maxBookableMonth: data.maxBookableMonth || maxBookableMonth,
        nextAvailableDate: data.nextAvailableDate || null,
        alternateMode: data.alternateMode || null,
        alternateModeNextDate: data.alternateModeNextDate || null
      };
      if (useCache) {
        availabilityCache.set(cacheKey, { at: Date.now(), payload });
      }
      applyLoadedAvailability(payload);
    } catch (err) {
      if (err?.name === 'AbortError' || mySeq !== reqSeq) return;
      applyErrorState(`Could not load open times for ${monthLabel}.`);
    }
  }

  function goToPrevMonth() {
    if (isAtOrBeforeCurrentMonth(monthDate)) return;
    monthDate.setMonth(monthDate.getMonth() - 1);
    selectedDateYmd = null;
    selectedSlotUtc = null;
    emitSelection();
    loadMonth();
  }

  function goToNextMonth() {
    if (isAtOrAfterMaxMonth(monthDate, maxBookableMonth)) return;
    monthDate.setMonth(monthDate.getMonth() + 1);
    selectedDateYmd = null;
    selectedSlotUtc = null;
    emitSelection();
    loadMonth();
  }

  function jumpToDate(ymd) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
    if (!m) return;
    monthDate = new Date(Number(m[1]), Number(m[2]) - 1, 1);
    pendingTargetDateYmd = ymd;
    selectedDateYmd = ymd;
    selectedSlotUtc = null;
    syncMonthBounds();
    emitSelection();
    loadMonth();
  }

  function resetSelection({ resetMonth = false } = {}) {
    selectedDateYmd = null;
    selectedSlotUtc = null;
    pendingTargetDateYmd = null;
    if (resetMonth) {
      monthDate = new Date();
      monthDate.setDate(1);
    }
    syncMonthBounds();
    emitSelection();
  }

  function abort() {
    abortCtrl?.abort();
    abortCtrl = null;
    ++reqSeq;
    calSheetEl?.classList.remove('is-loading');
    daysGridEl?.removeAttribute('aria-busy');
  }

  prevBtn?.addEventListener('click', () => {
    goToPrevMonth();
    onDrop?.(prevBtn, 0.25);
  });

  nextBtn?.addEventListener('click', () => {
    goToNextMonth();
    onDrop?.(nextBtn, 0.25);
  });

  syncMonthBounds();

  function setHighlightedDates(ymdList) {
    highlightedDates = new Set(Array.isArray(ymdList) ? ymdList.filter(Boolean) : []);
    if (!daysGridEl) return;
    daysGridEl.querySelectorAll(`[${dateAttrName}]`).forEach(btn => {
      btn.classList.toggle('is-series-date', highlightedDates.has(btn.dataset[dateDatasetKey]));
    });
  }

  return {
    loadMonth,
    goToPrevMonth,
    goToNextMonth,
    jumpToDate,
    resetSelection,
    setHighlightedDates,
    abort,
    getState: () => ({
      state,
      selectedDateYmd,
      selectedSlotUtc,
      maxBookableMonth,
      monthDate: new Date(monthDate.getTime())
    })
  };
}

let lazyLoadBookingConfig = null;
let lazyLoadSavedInquiry = null;
let lazyLoadSanctuary = null;
let bookingConfigLoaded = false;
let savedInquiryLoaded = false;
let sanctuaryViewLoaded = false;

function ensureBookingDataLoaded({ skipSavedInquiry = false } = {}) {
  if (!bookingConfigLoaded && lazyLoadBookingConfig) {
    bookingConfigLoaded = true;
    lazyLoadBookingConfig();
  }
  if (skipSavedInquiry) {
    savedInquiryLoaded = true;
  } else if (!savedInquiryLoaded && lazyLoadSavedInquiry) {
    savedInquiryLoaded = true;
    lazyLoadSavedInquiry();
  }
}

function ensureSanctuaryDataLoaded() {
  if (!sanctuaryViewLoaded && lazyLoadSanctuary) {
    sanctuaryViewLoaded = true;
    lazyLoadSanctuary();
  }
}

const PHI = 1.618034;
const INV_PHI = 0.618034;
const INV_PHI2 = 0.381966;
const CALM_SWELL = 0.96;
const FOLDED_SWELL = 1.28;

const STUDY_OPTICS = {
  default: [1.0, 1.0],
  refraction: [1.85, 1.18],
  proportion: [1.05, 1.52],
  archive: [0.72, 0.68]
};

const SESSION_TO_STUDY = {
  ongoing: 'proportion',
  initial: 'refraction',
  immersion: 'archive'
};

// Optical regime weights for GLSL uRegime: [vessel, resonance, warmth, viscosity]
const OPTICAL_REGIMES = {
  default:    { optics: STUDY_OPTICS.default,    regime: [0.0, 0.0, 0.0, 0.0],  datum: '' },
  proportion: { optics: STUDY_OPTICS.proportion, regime: [1.0, 0.0, 0.0, 0.35], datum: 'vessel' },
  refraction: { optics: STUDY_OPTICS.refraction, regime: [0.0, 1.0, 0.0, 0.0],  datum: 'resonance' },
  archive:    { optics: STUDY_OPTICS.archive,    regime: [0.0, 0.0, 1.0, 0.72], datum: 'warmth' }
};
const PREVIEW_BLEND = 0.40;

const canvas = document.querySelector('#surface');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const finePointer = matchMedia('(hover: hover) and (pointer: fine)');

let raf = 0, time = 12, lastDraw = 0, lost = false, draw = null, syncViewport = null;
let resizeRaf = 0;
let resScale = 1.0;
let slowFrames = 0;
let fastFrames = 0;

const TRAIL_NODES = 6;
const trail = new Float32Array(TRAIL_NODES * 2).fill(1000);
let targetMouse = [1000, 1000];
let trailEnergy = 0;
let pointerActive = false;

// Reading-tide swell, session optical regimes, cymatics & signed surface-tension hold state
let currentSwell = PHI;
let targetSwell = PHI;
let currentOptics = [1.0, 1.0];
let targetOptics = [1.0, 1.0];
let currentRegime = [0.0, 0.0, 0.0, 0.0];
let targetRegime = [0.0, 0.0, 0.0, 0.0];
let currentCymatic = [0.0, 0.0, 26.0, 0.0];
let currentToneTint = [0.56, 0.80, 0.94, 0.0];
let targetToneTint = [0.56, 0.80, 0.94, 0.0];
let committedRegimeKey = 'default';
let previewRegimeKey = null;
let previewToneKey = null;
let bookingSelectedSession = 'ongoing';
let cymaticWave = {
  active: false,
  elKey: '',
  startMs: 0,
  durationMs: 4400,
  origin: [0, 0],
  freq: 25.5,
  tint: [0.56, 0.80, 0.94],
  tintPeak: 0.85,
  ampPeak: 0.92
};
let reducedToneKey = '';
let reducedToneTimer = 0;
let arrivalBloomTimer = 0;
let rippleOrigin = [0, 0];
let rippleRadius = 0;
let rippleAmp = 0;
let rippleVelocity = 0.46;
let tensionHold = false;
let holdTimer = 0;
let downX = 0, downY = 0;
let datumPulseTimer = 0;
let archiveEchoTimer = 0;
let markPulseTimer = 0;

// Opt-in Somatic Breath Pacer Studio state (coupled live to uBreath in GLSL)
const BREATH_CADENCES = {
  settling:  {
    id: 'settling',
    label: '4 · 2 · 6',
    buttonLabel: 'Breathe · 4–2–6',
    phases: [
      { key: 'inhale', label: 'Inhale', dur: 4 },
      { key: 'hold',   label: 'Hold softly', dur: 2 },
      { key: 'exhale', label: 'Exhale', dur: 6 }
    ]
  },
  box: {
    id: 'box',
    label: '4 · 4 · 4 · 4',
    buttonLabel: 'Breathe · 4–4–4–4',
    phases: [
      { key: 'inhale', label: 'Inhale', dur: 4 },
      { key: 'hold',   label: 'Hold softly', dur: 4 },
      { key: 'exhale', label: 'Exhale', dur: 4 },
      { key: 'rest',   label: 'Rest empty', dur: 4 }
    ]
  },
  coherence: {
    id: 'coherence',
    label: '5 · 5',
    buttonLabel: 'Breathe · 5–5',
    phases: [
      { key: 'inhale', label: 'Inhale', dur: 5 },
      { key: 'exhale', label: 'Exhale', dur: 5 }
    ]
  }
};
const BREATH_RING_CIRCUMFERENCE = 2 * Math.PI * 64;
let activeBreathCadence = 'settling';
let selectedBreathTone = 'water';
let breathActive = false;
let breathSoundEnabled = false;
let breathStartMs = 0;
let breathBlend = 0;
let breathPhaseVal = 0.5;
let lastBreathStage = '';
let lastBreathCycle = 0;
let breathIntervalId = 0;
let breathReturnFocus = null;

// Pure Web Audio API Harmonic Resonator (Five Vocal Resonance Tones + Soft Singing Bowl)
let audioCtx = null;
const TONE_RESONATORS = {
  earth: { freq: 128.0, optics: [0.76, 0.84], label: 'LAM · 128 Hz', datum: 'LAM 128 Hz', tint: [0.88, 0.80, 0.60], waveFreq: 22.0 },
  water: { freq: 144.0, optics: [0.92, 1.15], label: 'BAM · 144 Hz', datum: 'BAM 144 Hz', tint: [0.56, 0.80, 0.94], waveFreq: 25.5 },
  fire:  { freq: 160.0, optics: [1.35, 1.48], label: 'RAM · 160 Hz', datum: 'RAM 160 Hz', tint: [0.95, 0.74, 0.60], waveFreq: 29.0 },
  wind:  { freq: 192.0, optics: [1.55, 1.10], label: 'YAM · 192 Hz', datum: 'YAM 192 Hz', tint: [0.58, 0.84, 0.75], waveFreq: 33.5 },
  space: { freq: 216.0, optics: [1.82, 1.25], label: 'E · 216 Hz',   datum: 'E 216 Hz',   tint: [0.62, 0.72, 0.96], waveFreq: 38.0 }
};

function syncDatumWhisper(){
  const datumBtn = document.querySelector('#horizon-datum');
  const datumState = document.querySelector('#datum-state');
  if(!datumBtn || !datumState) return;

  let text = '';
  let attr = '';

  const liveToneKey = (cymaticWave.active && cymaticWave.elKey) || reducedToneKey;
  if(liveToneKey && TONE_RESONATORS[liveToneKey]){
    text = ` · ${TONE_RESONATORS[liveToneKey].datum}`;
    attr = liveToneKey;
  } else if(!reduced.matches && previewToneKey && TONE_RESONATORS[previewToneKey]){
    text = ` · ${TONE_RESONATORS[previewToneKey].datum}`;
    attr = previewToneKey;
  } else {
    const activeKey = (!reduced.matches && previewRegimeKey && OPTICAL_REGIMES[previewRegimeKey])
      ? previewRegimeKey
      : committedRegimeKey;
    const preset = OPTICAL_REGIMES[activeKey];
    if(preset && preset.datum){
      text = ` · ${preset.datum}`;
      attr = preset.datum;
    }
  }

  if(datumState.textContent !== text) datumState.textContent = text;
  if(attr) datumBtn.setAttribute('data-optical-regime', attr);
  else datumBtn.removeAttribute('data-optical-regime');
}

function recomputeOpticalTargets(){
  const base = OPTICAL_REGIMES[committedRegimeKey] || OPTICAL_REGIMES.default;
  let nextOptics = [...base.optics];
  let nextRegime = [...base.regime];

  if(!reduced.matches && previewRegimeKey && OPTICAL_REGIMES[previewRegimeKey] && previewRegimeKey !== committedRegimeKey){
    const prev = OPTICAL_REGIMES[previewRegimeKey];
    nextOptics = [
      nextOptics[0] + (prev.optics[0] - nextOptics[0]) * PREVIEW_BLEND,
      nextOptics[1] + (prev.optics[1] - nextOptics[1]) * PREVIEW_BLEND
    ];
    nextRegime = nextRegime.map((v, i) => v + (prev.regime[i] - v) * PREVIEW_BLEND);
  }

  targetOptics = nextOptics;
  targetRegime = nextRegime;

  if(!cymaticWave.active){
    if(!reduced.matches && previewToneKey && TONE_RESONATORS[previewToneKey]){
      const spec = TONE_RESONATORS[previewToneKey];
      targetToneTint = [spec.tint[0], spec.tint[1], spec.tint[2], 0.34];
    } else if(!reducedToneKey){
      targetToneTint[3] = 0.0;
    }
  }

  if(reduced.matches){
    currentOptics = [...base.optics];
    currentRegime = [...base.regime];
    if(!reducedToneKey){
      currentToneTint[3] = 0.0;
      targetToneTint[3] = 0.0;
    }
    currentCymatic[3] = 0.0;
    paintStaticIfReduced();
  }
  syncDatumWhisper();
}

function resolveToneOriginUV(originEl){
  if(originEl && typeof originEl.getBoundingClientRect === 'function'){
    const r = originEl.getBoundingClientRect();
    if(r.width > 0 || r.height > 0){
      return toUV(r.left + r.width * 0.5, r.top + r.height * 0.5);
    }
  }
  if(breathActive) return [0, 0];
  return toUV(innerWidth * INV_PHI, innerHeight * INV_PHI2);
}

function triggerToneCymatics(elKey, { duration = 4.4, originEl = null } = {}){
  const spec = TONE_RESONATORS[elKey] || TONE_RESONATORS.water;
  const durationMs = Math.max(800, duration * 1000);
  clearTimeout(reducedToneTimer);
  reducedToneTimer = 0;

  if(reduced.matches){
    cymaticWave.active = false;
    cymaticWave.elKey = '';
    currentCymatic = [0, 0, spec.waveFreq, 0];
    reducedToneKey = elKey;
    currentToneTint = [spec.tint[0], spec.tint[1], spec.tint[2], 0.52];
    targetToneTint = [...currentToneTint];
    syncDatumWhisper();
    paintStaticIfReduced();
    reducedToneTimer = setTimeout(() => {
      reducedToneKey = '';
      currentToneTint[3] = 0.0;
      targetToneTint[3] = 0.0;
      syncDatumWhisper();
      paintStaticIfReduced();
    }, durationMs);
    return;
  }

  const [ux, uy] = resolveToneOriginUV(originEl);
  reducedToneKey = '';
  cymaticWave = {
    active: true,
    elKey,
    startMs: performance.now(),
    durationMs,
    origin: [ux, uy],
    freq: spec.waveFreq,
    tint: spec.tint,
    tintPeak: 0.85,
    ampPeak: 0.92
  };
  currentCymatic[0] = ux;
  currentCymatic[1] = uy;
  currentCymatic[2] = spec.waveFreq;
  targetToneTint = [spec.tint[0], spec.tint[1], spec.tint[2], 0.85];
  syncDatumWhisper();
}

function triggerSilentCymaticPulse(ux, uy, waveFreq = 29.5, durationSec = 2.1){
  if(reduced.matches || document.hidden) return;
  cymaticWave = {
    active: true,
    elKey: '',
    startMs: performance.now(),
    durationMs: durationSec * 1000,
    origin: [ux, uy],
    freq: waveFreq,
    tint: [0.62, 0.72, 0.96],
    tintPeak: 0.24,
    ampPeak: 0.62
  };
  currentCymatic[0] = ux;
  currentCymatic[1] = uy;
  currentCymatic[2] = waveFreq;
}

function ensureAudioContext(){
  const Ctx = window.AudioContext;
  if(!Ctx) return null;
  if(!audioCtx) audioCtx = new Ctx();
  if(audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  return audioCtx;
}

function playResonantTone(elKey, { peakGain = 0.095, duration = 4.4, originEl = null } = {}){
  triggerToneCymatics(elKey, { duration, originEl });
  const ctx = ensureAudioContext();
  if(!ctx) return;
  const spec = TONE_RESONATORS[elKey] || TONE_RESONATORS.water;
  const now = ctx.currentTime;

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(spec.freq * 4.4, now);
  filter.frequency.exponentialRampToValueAtTime(spec.freq * 2.1, now + duration);
  filter.Q.value = 0.8;

  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.gain.linearRampToValueAtTime(peakGain, now + 0.16);
  master.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  filter.connect(master);
  master.connect(ctx.destination);

  // Warm bronze-bowl / resonant vocal overtone triad with organic 0.65Hz beating
  const partials = [
    { f: spec.freq,         gain: 0.62, type: 'sine' },
    { f: spec.freq + 0.65,  gain: 0.28, type: 'sine' },
    { f: spec.freq * 2.0,   gain: 0.16, type: 'sine' },
    { f: spec.freq * 3.0,   gain: 0.045, type: 'triangle' }
  ];

  partials.forEach(p => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = p.type;
    osc.frequency.setValueAtTime(p.f, now);
    g.gain.setValueAtTime(p.gain, now);
    osc.connect(g);
    g.connect(filter);
    osc.start(now);
    osc.stop(now + duration + 0.08);
  });
}

function uvSpan(){
  return innerHeight * (1 - INV_PHI) + Math.min(innerWidth, innerHeight) * INV_PHI;
}

function toUV(clientX, clientY){
  const span = Math.max(1, uvSpan());
  return [
    (clientX - innerWidth / 2) / span,
    (innerHeight / 2 - clientY) / span
  ];
}

function resetTrail(x = 1000, y = 1000){
  for(let i = 0; i < TRAIL_NODES; i++){
    trail[i * 2] = x;
    trail[i * 2 + 1] = y;
  }
}

function triggerCapillaryDrop(clientX, clientY, strength = 0.55, velocity = 0.46){
  if(reduced.matches || document.hidden) return;
  clearTimeout(archiveEchoTimer);
  const [ux, uy] = toUV(clientX, clientY);
  rippleOrigin[0] = ux;
  rippleOrigin[1] = uy;
  rippleRadius = 0.012;
  rippleVelocity = velocity;
  const prevPos = Math.max(0, rippleAmp);
  rippleAmp = Math.min(0.95, Math.max(prevPos * 0.35 + strength, strength));
}

function scheduleArrivalBloom(){
  clearTimeout(arrivalBloomTimer);
  if(reduced.matches || document.hidden) return;
  arrivalBloomTimer = setTimeout(() => {
    arrivalBloomTimer = 0;
    if(reduced.matches || document.hidden || tensionHold) return;
    triggerCapillaryDrop(innerWidth * INV_PHI, innerHeight * INV_PHI2, 0.62, 0.28);
  }, 140);
}

function dropFromElement(el, strength = 0.52){
  if(!el || reduced.matches) return;
  const r = el.getBoundingClientRect();
  triggerCapillaryDrop(r.left + r.width * INV_PHI2, r.top + r.height * 0.5, strength);
}

const gl = canvas.getContext('webgl', {
  alpha: false,
  antialias: false,
  depth: false,
  stencil: false,
  powerPreference: 'low-power'
});

function stop(){
  cancelAnimationFrame(raf);
  raf = lastDraw = 0;
}

function paintStaticIfReduced(){
  if(reduced.matches && draw && !lost) draw();
}

function updateBreathReadout(now){
  const cadence = BREATH_CADENCES[activeBreathCadence] || BREATH_CADENCES.settling;
  const cycleSec = cadence.phases.reduce((sum, p) => sum + p.dur, 0);
  const elapsedSec = Math.max(0, (now - breathStartMs) / 1000);
  const cycleNum = Math.floor(elapsedSec / cycleSec) + 1;
  const tIn = elapsedSec % cycleSec;

  let acc = 0;
  let activePhase = cadence.phases[0];
  let phaseOffset = 0;
  for(const p of cadence.phases){
    if(tIn < acc + p.dur){
      activePhase = p;
      phaseOffset = tIn - acc;
      break;
    }
    acc += p.dur;
  }

  const stage = activePhase.label;
  const phaseKey = activePhase.key;
  const phaseFrac = Math.min(1, Math.max(0, phaseOffset / Math.max(0.01, activePhase.dur)));
  const remaining = Math.max(1, Math.ceil(activePhase.dur - phaseOffset));

  if(phaseKey === 'inhale'){
    breathPhaseVal = 0.5 - 0.5 * Math.cos(phaseFrac * Math.PI);
  } else if(phaseKey === 'hold'){
    breathPhaseVal = 1.0;
  } else if(phaseKey === 'exhale'){
    breathPhaseVal = 0.5 + 0.5 * Math.cos(phaseFrac * Math.PI);
  } else {
    breathPhaseVal = 0.0;
  }

  const ringEl = document.querySelector('#breath-ring-live');
  if(ringEl){
    ringEl.setAttribute('data-breath-phase', phaseKey);
    if(reduced.matches){
      ringEl.style.transform = '';
      ringEl.style.strokeDasharray = BREATH_RING_CIRCUMFERENCE.toFixed(2);
      const strokeProgress = phaseKey === 'exhale' ? (1 - phaseFrac) : phaseFrac;
      ringEl.style.strokeDashoffset = (BREATH_RING_CIRCUMFERENCE * (1 - strokeProgress)).toFixed(2);
    } else {
      ringEl.style.strokeDasharray = '';
      ringEl.style.strokeDashoffset = '';
      const sc = 0.72 + breathPhaseVal * 0.62;
      ringEl.style.transform = `scale(${sc.toFixed(4)})`;
    }
  }
  const phaseEl = document.querySelector('#breath-phase-label');
  const countEl = document.querySelector('#breath-count-label');
  const cycleEl = document.querySelector('#breath-cycle-label');
  if(phaseEl && phaseEl.textContent !== stage) phaseEl.textContent = stage;
  if(countEl && countEl.textContent !== String(remaining)) countEl.textContent = String(remaining);
  if(cycleEl && (lastBreathCycle !== cycleNum || !cycleEl.textContent.includes(cadence.label))){
    lastBreathCycle = cycleNum;
    cycleEl.textContent = `Breath ${cycleNum} · ${cadence.label}`;
  }
  if(lastBreathStage !== `${cadence.id}:${phaseKey}`){
    lastBreathStage = `${cadence.id}:${phaseKey}`;
    if(!reduced.matches){
      const vesselEl = document.querySelector('#breath-vessel');
      if(vesselEl){
        const r = vesselEl.getBoundingClientRect();
        triggerCapillaryDrop(r.left + r.width * 0.5, r.top + r.height * 0.5, phaseKey === 'inhale' ? 0.58 : 0.42);
      }
    }
    if(breathSoundEnabled){
      const toneKey = selectedBreathTone || (phaseKey === 'inhale' ? 'earth' : phaseKey === 'hold' ? 'wind' : 'water');
      playResonantTone(toneKey, { peakGain: 0.048, duration: 3.6 });
    }
  }
}

// Single VSync-locked requestAnimationFrame loop (native 60fps active / 15fps ambient + DPR step-down)
function loop(now){
  if(reduced.matches || document.hidden || lost || !draw) return;
  raf = requestAnimationFrame(loop);

  const swellSettling = Math.abs(targetSwell - currentSwell) > 0.004;
  const opticsSettling = Math.abs(targetOptics[0] - currentOptics[0]) > 0.005 || Math.abs(targetOptics[1] - currentOptics[1]) > 0.005;
  const regimeSettling =
    Math.abs(targetRegime[0] - currentRegime[0]) > 0.004 ||
    Math.abs(targetRegime[1] - currentRegime[1]) > 0.004 ||
    Math.abs(targetRegime[2] - currentRegime[2]) > 0.004 ||
    Math.abs(targetRegime[3] - currentRegime[3]) > 0.004;
  const toneTintSettling =
    Math.abs(targetToneTint[3] - currentToneTint[3]) > 0.004 ||
    (currentToneTint[3] > 0.004 && (
      Math.abs(targetToneTint[0] - currentToneTint[0]) > 0.004 ||
      Math.abs(targetToneTint[1] - currentToneTint[1]) > 0.004 ||
      Math.abs(targetToneTint[2] - currentToneTint[2]) > 0.004
    ));
  const cymaticActive = cymaticWave.active || currentCymatic[3] > 0.003;
  const breathTargetBlend = breathActive ? 1 : 0;
  const breathSettling = breathActive || Math.abs(breathTargetBlend - breathBlend) > 0.004;
  const activeFluid = trailEnergy > 0.012 || Math.abs(rippleAmp) > 0.004 || tensionHold || swellSettling || opticsSettling || regimeSettling || toneTintSettling || cymaticActive || breathSettling;
  const minInterval = activeFluid ? 0 : 66.6;
  const elapsed = lastDraw ? (now - lastDraw) : 0;
  if(lastDraw && minInterval > 0 && elapsed < (minInterval - 4)) return;

  const dt = lastDraw ? Math.min(elapsed / 1000, 0.1) : 1 / 60;
  if(lastDraw) time = (time + dt) % 10240.0;
  lastDraw = now;

  // Frame-time-guarded adaptive DPR resolution step-down when active frames exceed 18ms
  if(activeFluid && elapsed > 0){
    if(elapsed > 18){
      slowFrames++;
      fastFrames = 0;
      if(slowFrames >= 8 && resScale > 0.58){
        resScale = Math.max(0.58, resScale - 0.14);
        slowFrames = 0;
        resize(false);
      }
    } else if(elapsed < 13 && resScale < 1.0){
      fastFrames++;
      slowFrames = 0;
      if(fastFrames >= 45){
        resScale = Math.min(1.0, resScale + 0.1);
        fastFrames = 0;
        resize(false);
      }
    } else {
      slowFrames = Math.max(0, slowFrames - 1);
    }
  }

  if(pointerActive && targetMouse[0] < 900){
    const follow = 1 - Math.pow(1 - INV_PHI2, dt * 26);
    if(trail[0] > 900){
      resetTrail(targetMouse[0], targetMouse[1]);
    } else {
      trail[0] += (targetMouse[0] - trail[0]) * follow;
      trail[1] += (targetMouse[1] - trail[1]) * follow;
    }
    for(let i = 1; i < TRAIL_NODES; i++){
      const idx = i * 2, prevIdx = (i - 1) * 2;
      trail[idx]   += (trail[prevIdx]   - trail[idx])   * follow;
      trail[idx+1] += (trail[prevIdx+1] - trail[idx+1]) * follow;
    }
  }

  // Unhurried wake exhalation: INV_PHI (~0.618s) time constant
  trailEnergy *= Math.exp(-dt / INV_PHI);
  if(trailEnergy < 0.003) trailEnergy = 0;

  // Signed surface-tension concave dimple (-0.52) vs free outward capillary wave
  if(tensionHold && targetMouse[0] < 900){
    rippleOrigin[0] = trail[0];
    rippleOrigin[1] = trail[1];
    rippleRadius = 0.022;
    rippleAmp += (-0.52 - rippleAmp) * Math.min(1, dt * 7.0);
  } else if(Math.abs(rippleAmp) > 0.002){
    rippleRadius += dt * rippleVelocity;
    rippleAmp *= Math.exp(-dt / (rippleVelocity < 0.35 ? 1.18 : 0.78));
    if(Math.abs(rippleAmp) < 0.002) rippleAmp = 0;
  }

  // Sheltered reading-tide swell interpolation (~1.5s settle)
  if(swellSettling){
    currentSwell += (targetSwell - currentSwell) * Math.min(1, dt * 1.8);
  } else {
    currentSwell = targetSwell;
  }

  // Study-coupled optical dispersion & wave-comb interpolation (~1.4s ease)
  if(opticsSettling){
    const step = Math.min(1, dt * 2.2);
    currentOptics[0] += (targetOptics[0] - currentOptics[0]) * step;
    currentOptics[1] += (targetOptics[1] - currentOptics[1]) * step;
  } else {
    currentOptics[0] = targetOptics[0];
    currentOptics[1] = targetOptics[1];
  }

  // Session optical regime blend (Laminar Vessel / Acoustic Cymatics / Hor-me Warmth, ~1.5s ease)
  if(regimeSettling){
    const rStep = Math.min(1, dt * 2.1);
    for(let i = 0; i < 4; i++){
      currentRegime[i] += (targetRegime[i] - currentRegime[i]) * rStep;
    }
  } else {
    for(let i = 0; i < 4; i++) currentRegime[i] = targetRegime[i];
  }

  // Pitch-coupled acoustic cymatic standing-wave envelope (synced to tone duration)
  if(cymaticWave.active){
    const ageMs = Math.max(0, now - cymaticWave.startMs);
    if(ageMs >= cymaticWave.durationMs){
      cymaticWave.active = false;
      cymaticWave.elKey = '';
      currentCymatic[3] = 0;
      if(previewToneKey && TONE_RESONATORS[previewToneKey]){
        const spec = TONE_RESONATORS[previewToneKey];
        targetToneTint = [spec.tint[0], spec.tint[1], spec.tint[2], 0.34];
      } else {
        targetToneTint[3] = 0.0;
      }
      syncDatumWhisper();
    } else {
      const frac = ageMs / cymaticWave.durationMs;
      const attack = Math.min(1, ageMs / 180);
      const decay = Math.exp(-frac * 3.1) * (1 - frac * 0.15);
      const env = attack * decay;
      currentCymatic[0] = cymaticWave.origin[0];
      currentCymatic[1] = cymaticWave.origin[1];
      currentCymatic[2] = cymaticWave.freq;
      currentCymatic[3] = env * cymaticWave.ampPeak;
      targetToneTint[0] = cymaticWave.tint[0];
      targetToneTint[1] = cymaticWave.tint[1];
      targetToneTint[2] = cymaticWave.tint[2];
      targetToneTint[3] = env * cymaticWave.tintPeak;
    }
  } else if(currentCymatic[3] > 0.002){
    currentCymatic[3] *= Math.exp(-dt * 4.5);
    if(currentCymatic[3] < 0.002) currentCymatic[3] = 0;
  }

  // Elemental thin-film tint interpolation
  if(toneTintSettling){
    const tStep = Math.min(1, dt * 3.2);
    for(let i = 0; i < 4; i++){
      currentToneTint[i] += (targetToneTint[i] - currentToneTint[i]) * tStep;
    }
  } else {
    for(let i = 0; i < 4; i++) currentToneTint[i] = targetToneTint[i];
  }

  // Somatic 4-2-6 Breath Pacer coupling (4s inhale · 2s soft vessel hold · 6s exhale)
  breathBlend += (breathTargetBlend - breathBlend) * Math.min(1, dt * 3.0);
  if(breathBlend < 0.002) breathBlend = 0;
  if(breathActive){
    updateBreathReadout(now);
  }

  draw();
}

function start(){
  stop();
  if(!reduced.matches && !document.hidden && !lost && draw){
    raf = requestAnimationFrame(loop);
  }
}

const ledgerBounds = new WeakMap();

function resize(paint = true){
  const w = Math.max(1, innerWidth), h = Math.max(1, innerHeight);
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const baseScale = Math.min(dpr, 1180 / Math.max(w, h), Math.sqrt(620000 / (w * h)));
  const scale = Math.max(0.35, baseScale * resScale);
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  if(syncViewport && !lost) syncViewport();
  document.querySelectorAll('.work-ledger').forEach(l => ledgerBounds.delete(l));
  if(paint && draw && !lost) draw();
  syncRailLock();
  updateRailIndicators();
}

function scheduleResize(){
  if(resizeRaf) return;
  resizeRaf = requestAnimationFrame(() => {
    resizeRaf = 0;
    resize(true);
  });
}

function setup(){
  if(!gl) return;
  function compile(type, source){
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if(!gl.getShaderParameter(shader, gl.COMPILE_STATUS)){
      const error = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw Error(error);
    }
    return shader;
  }
  const vertex = compile(gl.VERTEX_SHADER, 'attribute vec2 aPos;void main(){gl_Position=vec4(aPos,0.0,1.0);}');
  const pixel = compile(gl.FRAGMENT_SHADER, fragment);
  const program = gl.createProgram();
  gl.attachShader(program, vertex);
  gl.attachShader(program, pixel);
  gl.bindAttribLocation(program, 0, 'aPos');
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(pixel);
  if(!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);

  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const u = Object.fromEntries([
    'uRes', 'uTime', 'uTrail[0]', 'uTrailEnergy', 'uSwell', 'uRipple', 'uOptics', 'uBreath', 'uRegime', 'uCymatic', 'uToneTint'
  ].map(n => [n, gl.getUniformLocation(program, n)]));

  syncViewport = () => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(u.uRes, canvas.width, canvas.height);
  };
  syncViewport();

  draw = () => {
    gl.uniform1f(u.uTime, time);
    gl.uniform2fv(u['uTrail[0]'], trail);
    gl.uniform1f(u.uTrailEnergy, trailEnergy);
    gl.uniform1f(u.uSwell, currentSwell);
    gl.uniform4f(u.uRipple, rippleOrigin[0], rippleOrigin[1], rippleRadius, rippleAmp);
    gl.uniform2f(u.uOptics, currentOptics[0], currentOptics[1]);
    gl.uniform2f(u.uBreath, breathBlend, breathPhaseVal);
    gl.uniform4f(u.uRegime, currentRegime[0], currentRegime[1], currentRegime[2], currentRegime[3]);
    gl.uniform4f(u.uCymatic, currentCymatic[0], currentCymatic[1], currentCymatic[2], currentCymatic[3]);
    gl.uniform4f(u.uToneTint, currentToneTint[0], currentToneTint[1], currentToneTint[2], currentToneTint[3]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
}

function sync(){
  resetTrail(1000, 1000);
  targetMouse = [1000, 1000];
  trailEnergy = 0;
  rippleAmp = 0;
  releaseTensionHold(false);
  pointerActive = false;
  if(reduced.matches){
    previewRegimeKey = null;
    previewToneKey = null;
    cymaticWave.active = false;
    cymaticWave.elKey = '';
    currentCymatic[3] = 0;
  }
  recomputeOpticalTargets();
  currentSwell = targetSwell;
  currentOptics = [...targetOptics];
  currentRegime = [...targetRegime];
  currentToneTint = [...targetToneTint];
  const ringEl = document.querySelector('#breath-ring-live');
  if(ringEl && !reduced.matches){
    ringEl.style.strokeDasharray = '';
    ringEl.style.strokeDashoffset = '';
  }
  if(draw && !lost) draw();
  start();
}

canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); lost = true; stop(); });
canvas.addEventListener('webglcontextrestored', () => { lost = false; try { setup(); resize(false); sync(); } catch { canvas.hidden = true; } });
window.addEventListener('resize', scheduleResize, { passive: true });
window.addEventListener('scroll', () => {
  document.querySelectorAll('.work-ledger').forEach(l => ledgerBounds.delete(l));
}, { passive: true });
reduced.addEventListener('change', sync);

function canInteract(event){
  return !reduced.matches && !document.hidden && !event.target.closest('textarea, .brief-form');
}

function feedTracer(clientX, clientY, boost = 0){
  const [nx, ny] = toUV(clientX, clientY);
  if(!pointerActive || trail[0] > 900){
    resetTrail(nx, ny);
  }
  const dx = nx - targetMouse[0];
  const dy = ny - targetMouse[1];
  const speed = Math.hypot(dx, dy);
  targetMouse[0] = nx;
  targetMouse[1] = ny;
  pointerActive = true;
  trailEnergy = Math.min(1, Math.max(trailEnergy, INV_PHI2 + Math.min(speed * 14, INV_PHI) + boost));
}

function releaseTensionHold(rebound = false){
  clearTimeout(holdTimer);
  holdTimer = 0;
  if(tensionHold){
    tensionHold = false;
    document.body.classList.remove('is-tension-hold');
    if(rebound && !reduced.matches){
      rippleRadius = 0.022;
      rippleAmp = 0.84;
    }
  }
}

window.addEventListener('pointermove', event => {
  if(holdTimer && !tensionHold && Math.hypot(event.clientX - downX, event.clientY - downY) > 10){
    clearTimeout(holdTimer);
    holdTimer = 0;
  }
  if(!canInteract(event)) return;
  feedTracer(event.clientX, event.clientY);
}, { passive: true });

window.addEventListener('pointerdown', event => {
  if(!canInteract(event)) return;
  downX = event.clientX;
  downY = event.clientY;
  feedTracer(event.clientX, event.clientY, INV_PHI2);

  // Open-water concave surface-tension hold when pressing directly on unoccupied water
  const onContent = event.target.closest('a, button, .stage-view, .surface-epigraph');
  if(currentView === 'index' && !onContent && event.button === 0){
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => {
      tensionHold = true;
      document.body.classList.add('is-tension-hold');
    }, 150);
  }
}, { passive: true });

window.addEventListener('pointerup', event => {
  releaseTensionHold(true);
  if(event.pointerType === 'touch'){
    pointerActive = false;
    targetMouse = [1000, 1000];
  }
}, { passive: true });

window.addEventListener('pointercancel', () => releaseTensionHold(false), { passive: true });
document.documentElement.addEventListener('pointerleave', () => {
  releaseTensionHold(false);
  pointerActive = false;
  targetMouse = [1000, 1000];
  if(previewRegimeKey || previewToneKey){
    previewRegimeKey = null;
    previewToneKey = null;
    recomputeOpticalTargets();
  }
});
document.addEventListener('visibilitychange', () => { if(document.hidden) stop(); else start(); });

// Unified pointer, horizontal touch scrub (10px dead zone), and keyboard optical bench
document.querySelectorAll('.work-ledger').forEach(ledger => {
  function refreshBounds(){
    const rect = ledger.getBoundingClientRect();
    const b = { left: rect.left, width: Math.max(1, rect.width) };
    ledgerBounds.set(ledger, b);
    return b;
  }

  let touchScrub = null;

  function applySeamNormalized(norm, plateEl = null){
    const clamped = Math.max(0, Math.min(1, norm));
    const u = clamped * 2 - 1;
    ledger.style?.setProperty?.('--seam-x', `${(clamped * 100).toFixed(1)}%`);
    ledger.style?.setProperty?.('--seam-u', u.toFixed(3));
    if(plateEl){
      plateEl.style?.setProperty?.('--seam-x', `${(clamped * 100).toFixed(1)}%`);
      plateEl.style?.setProperty?.('--seam-u', u.toFixed(3));
    }
  }

  ledger.addEventListener('pointerenter', () => {
    refreshBounds();
  }, { passive: true });

  ledger.addEventListener('pointerdown', event => {
    refreshBounds();
    if(event.pointerType !== 'mouse'){
      const item = event.target?.closest?.('.ledger-item') || null;
      const plate = event.target?.closest?.('.specimen-plate') || null;
      touchScrub = { x: event.clientX, y: event.clientY, locked: null, item, plate };
    }
  }, { passive: true });

  ledger.addEventListener('pointermove', event => {
    const b = ledgerBounds.get(ledger) || refreshBounds();
    if(event.pointerType !== 'mouse'){
      if(!touchScrub || touchScrub.locked === 'v') return;
      const dx = Math.abs(event.clientX - touchScrub.x);
      const dy = Math.abs(event.clientY - touchScrub.y);
      if(!touchScrub.locked){
        if(dx < 10 && dy < 10) return;
        touchScrub.locked = dx >= dy ? 'h' : 'v';
        if(touchScrub.locked === 'v') return;
        touchScrub.item?.classList?.add('is-scrubbing');
        touchScrub.plate?.classList?.add('is-scrubbing');
      }
      applySeamNormalized((event.clientX - b.left) / b.width, touchScrub.plate);
      return;
    }
    const plate = event.target?.closest?.('.specimen-plate') || null;
    applySeamNormalized((event.clientX - b.left) / b.width, plate);
  }, { passive: true });

  function endScrub(){
    if(touchScrub){
      touchScrub.item?.classList?.remove('is-scrubbing');
      touchScrub.plate?.classList?.remove('is-scrubbing');
      touchScrub = null;
    }
    ledger.style?.setProperty?.('--seam-u', '0');
  }

  ledger.addEventListener('pointerup', endScrub, { passive: true });
  ledger.addEventListener('pointercancel', endScrub, { passive: true });
  ledger.addEventListener('pointerleave', endScrub, { passive: true });

  ledger.querySelectorAll('.specimen-plate').forEach(plate => {
    let keyU = 0;
    plate.addEventListener('focus', () => {
      if(reduced.matches) return;
      keyU = 0.25;
      applySeamNormalized((keyU + 1) / 2, plate);
    });
    plate.addEventListener('blur', () => {
      keyU = 0;
      plate.style?.setProperty?.('--seam-u', '0');
      ledger.style?.setProperty?.('--seam-u', '0');
    });
    plate.addEventListener('keydown', event => {
      let nextU = null;
      if(event.key === 'ArrowRight') nextU = Math.min(1, keyU + 0.25);
      else if(event.key === 'ArrowLeft') nextU = Math.max(-1, keyU - 0.25);
      else if(event.key === 'Home') nextU = -1;
      else if(event.key === 'End') nextU = 1;
      if(nextU === null) return;
      event.preventDefault();
      keyU = Number(nextU.toFixed(2));
      if(!reduced.matches){
        applySeamNormalized((keyU + 1) / 2, plate);
      }
    });
  });
});

const titles = {
  sessions: 'Sessions',
  practice: 'Approach',
  booking: 'Booking',
  sanctuary: 'Practice Room',
  practitioner: 'Practitioner Queue',
  work: 'Sessions',
  about: 'Approach',
  contact: 'Booking'
};
const stageViews = {
  sessions: document.querySelector('#sessions-view'),
  practice: document.querySelector('#practice-view'),
  booking: document.querySelector('#booking-view'),
  sanctuary: document.querySelector('#sanctuary-view'),
  practitioner: document.querySelector('#practitioner-view')
};
let currentView = 'index';
let committedView = 'index';
let hoveredNavLink = null;
let keyboardInstant = false;
let hasBooted = false;
let veilTimer = 0;
let lastIndicatorKey = '';

// Sync stage tide & optical regime (re-awakens water halfway when all drawers fold shut)
function syncStageTide(){
  const activeStage = stageViews[currentView];
  if(!activeStage){
    targetSwell = PHI;
    committedRegimeKey = 'default';
  } else {
    const anyOpen = Boolean(activeStage.querySelector('.ledger-item.is-expanded'));
    targetSwell = anyOpen ? CALM_SWELL : FOLDED_SWELL;
    if(currentView === 'sessions' || currentView === 'practice' || currentView === 'work'){
      const expanded = activeStage.querySelector('.ledger-item.is-expanded');
      const key = expanded?.dataset.study;
      committedRegimeKey = OPTICAL_REGIMES[key] ? key : 'default';
    } else if(currentView === 'booking' || currentView === 'contact'){
      const key = SESSION_TO_STUDY[bookingSelectedSession];
      committedRegimeKey = OPTICAL_REGIMES[key] ? key : 'default';
    } else {
      committedRegimeKey = 'default';
    }
  }
  if(reduced.matches){
    currentSwell = targetSwell;
  }
  recomputeOpticalTargets();
}

function resolveOpticalPreviewFromTarget(target){
  if(!target || typeof target.closest !== 'function') return { regime: null, tone: null };
  const toneEl = target.closest('[data-tone-seed], [data-breath-tone]');
  if(toneEl){
    const toneKey = toneEl.dataset.toneSeed || toneEl.dataset.breathTone || '';
    if(TONE_RESONATORS[toneKey]) return { regime: null, tone: toneKey };
  }
  const sessionBtn = target.closest('[data-select-session], [data-book-session]');
  if(sessionBtn){
    const sId = sessionBtn.dataset.selectSession || sessionBtn.dataset.bookSession || '';
    const study = SESSION_TO_STUDY[sId];
    if(OPTICAL_REGIMES[study]) return { regime: study, tone: null };
  }
  const studyItem = target.closest('.ledger-item[data-study]');
  if(studyItem){
    const study = studyItem.dataset.study || '';
    if(OPTICAL_REGIMES[study]) return { regime: study, tone: null };
  }
  return { regime: null, tone: null };
}

function setOpticalPreview(regime, tone){
  if(reduced.matches) return;
  const nextRegime = regime || null;
  const nextTone = tone || null;
  if(nextRegime === previewRegimeKey && nextTone === previewToneKey) return;
  previewRegimeKey = nextRegime;
  previewToneKey = nextTone;
  recomputeOpticalTargets();
}

document.addEventListener('pointerover', event => {
  if(reduced.matches || event.pointerType === 'touch') return;
  const hit = resolveOpticalPreviewFromTarget(event.target);
  if(hit.regime || hit.tone){
    setOpticalPreview(hit.regime, hit.tone);
  }
}, { passive: true });

document.addEventListener('pointerout', event => {
  if(reduced.matches || event.pointerType === 'touch') return;
  if(!previewRegimeKey && !previewToneKey) return;
  const nextHit = resolveOpticalPreviewFromTarget(event.relatedTarget);
  setOpticalPreview(nextHit.regime, nextHit.tone);
}, { passive: true });

document.addEventListener('focusin', event => {
  if(reduced.matches) return;
  const hit = resolveOpticalPreviewFromTarget(event.target);
  if(hit.regime || hit.tone){
    setOpticalPreview(hit.regime, hit.tone);
  }
});

document.addEventListener('focusout', event => {
  if(reduced.matches) return;
  if(!previewRegimeKey && !previewToneKey) return;
  const nextHit = resolveOpticalPreviewFromTarget(event.relatedTarget);
  setOpticalPreview(nextHit.regime, nextHit.tone);
});

// Transform-immune layout measurement + capillary glide stretch + keyboard/hover preview
function updateRailIndicators(previewEl = hoveredNavLink){
  const indexNav = document.querySelector('.index-links');
  const indicator = indexNav?.querySelector('.rail-indicator');
  if(!indicator || !indexNav) return;

  const activeBtn = indexNav.querySelector('[data-dialog].is-active');
  const targetBtn = previewEl || activeBtn;

  if(targetBtn && indexNav.contains(targetBtn)){
    const inset = innerWidth <= 600 ? 9 : 1;
    const left = targetBtn.offsetLeft;
    const top = targetBtn.offsetTop + targetBtn.offsetHeight - inset;
    const width = targetBtn.offsetWidth;
    const isPreview = Boolean(previewEl && previewEl !== activeBtn);
    const key = `${left}:${top}:${width}`;
    const baseTransform = `translate3d(${left}px, ${top}px, 0) scaleX(${width})`;

    indicator.classList.toggle('is-preview', isPreview);
    indicator.style.transform = baseTransform;
    indicator.style.opacity = isPreview ? '0.52' : '1';

    if(lastIndicatorKey && lastIndicatorKey !== key && !reduced.matches && indicator.animate){
      indicator.animate([
        { transform: `${baseTransform} scaleY(1)` },
        { transform: `${baseTransform} scaleY(1.8)`, offset: 0.42 },
        { transform: `${baseTransform} scaleY(1)` }
      ], { duration: 240, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
    }
    lastIndicatorKey = key;
  } else {
    lastIndicatorKey = '';
    indicator.classList.remove('is-preview');
    indicator.style.opacity = '0';
  }
}

// Align left navigation rail with the active stage datum (sticky on desktop stages, Golden Horizon on home surface)
function syncRailLock(){
  const rail = document.querySelector('.directory-label');
  if(!rail) return;
  rail.style.transform = '';
}

document.querySelectorAll('.index-links [data-dialog]').forEach(link => {
  link.addEventListener('pointerenter', () => {
    if(!finePointer.matches) return;
    hoveredNavLink = link;
    updateRailIndicators(link);
  }, { passive: true });
  link.addEventListener('pointerleave', () => {
    if(hoveredNavLink === link) hoveredNavLink = null;
    updateRailIndicators(null);
  }, { passive: true });
  link.addEventListener('focusin', () => {
    hoveredNavLink = link;
    updateRailIndicators(link);
  });
  link.addEventListener('focusout', () => {
    if(hoveredNavLink === link) hoveredNavLink = null;
    updateRailIndicators(null);
  });
});

document.fonts?.ready?.then(() => {
  syncRailLock();
  updateRailIndicators();
});

function openStage(id, viaKeyboard = false){
  if(!titles[id]) return;
  if(currentView === id){
    closeStage(viaKeyboard);
    return;
  }
  keyboardInstant = viaKeyboard;
  const fromSurface = currentView === 'index';
  history.pushState({ portfolio: true, fromSurface }, '', `#${id}`);
  syncHash();
}

function closeStage(viaKeyboard = false){
  if(currentView === 'index') return;
  keyboardInstant = viaKeyboard;
  if(history.state?.fromSurface === true){
    history.back();
  } else {
    history.pushState(null, '', location.pathname + location.search);
    syncHash();
  }
}

// Cotton-paper note persistence & deferred visible auto-grow
const noteField = document.querySelector('#brief-note');
const clearNoteBtn = document.querySelector('#clear-note-btn');
const clearNoteSep = document.querySelector('#clear-note-sep');
const briefStatus = document.querySelector('#brief-status');

function syncNoteControls(){
  if(!noteField) return;
  const hasText = noteField.value.trim().length > 0;
  if(clearNoteBtn) clearNoteBtn.hidden = !hasText;
  if(clearNoteSep) clearNoteSep.hidden = !hasText;
  if(noteField.offsetParent !== null){
    noteField.style.height = 'auto';
    const sh = noteField.scrollHeight;
    noteField.style.height = `${Math.min(sh, 180)}px`;
    noteField.style.overflowY = sh > 180 ? 'auto' : 'hidden';
  }
}

try {
  const savedDraft = sessionStorage.getItem('meniscus.note');
  if(savedDraft && noteField){
    noteField.value = savedDraft;
    syncNoteControls();
  }
} catch {}

noteField?.addEventListener('input', () => {
  syncNoteControls();
  clearFieldError(noteField);
  if(briefStatus && briefStatus.textContent){
    briefStatus.textContent = '';
    briefStatus.classList.remove('is-error');
  }
  try { sessionStorage.setItem('meniscus.note', noteField.value); } catch {}
});

noteField?.addEventListener('keydown', event => {
  if((event.metaKey || event.ctrlKey) && event.key === 'Enter'){
    event.preventDefault();
    noteField.closest('#brief-form')?.requestSubmit();
  }
});

function applyViewCommit(id){
  const didChange = committedView !== id;
  veilTimer = 0;
  committedView = id;
  const isStage = Boolean(stageViews[id]);
  const epigraph = document.querySelector('#surface-epigraph');
  if(epigraph) epigraph.inert = isStage;

  document.body.classList.toggle('is-instant', keyboardInstant);
  if(keyboardInstant){
    requestAnimationFrame(() => {
      document.body.classList.remove('is-instant');
      keyboardInstant = false;
    });
  }

  document.querySelectorAll('.is-veiling').forEach(el => el.classList.remove('is-veiling'));
  Object.entries(stageViews).forEach(([key, section]) => {
    if(section) section.hidden = (key !== id);
  });
  document.body.classList.toggle('has-stage', isStage);
  if(id === 'booking') syncNoteControls();
  syncRailLock();

  if(didChange && hasBooted){
    const target = isStage ? stageViews[id]?.querySelector('h2') : document.querySelector('.masthead a');
    target?.focus({ preventScroll: true });
  }
}

function renderView(id, options = {}){
  if(hasBooted && id === currentView && (committedView === id || veilTimer)) return;
  currentView = id;
  previewRegimeKey = null;
  previewToneKey = null;
  releaseTensionHold(false);
  clearTimeout(veilTimer);
  veilTimer = 0;

  // Immediate 0ms chrome, title, rail filament & fluid swell response
  syncStageTide();
  if(id === 'booking') ensureBookingDataLoaded(options);
  if(id === 'sanctuary') ensureSanctuaryDataLoaded();

  document.title = id === 'index'
    ? 'Meniscus / air · Breathwork, restorative movement & vocal resonance'
    : `${titles[id]} · Meniscus / air`;
  document.querySelectorAll('.index-links [data-dialog]').forEach(link => {
    const active = link.dataset.dialog === id;
    link.classList.toggle('is-active', active);
    if(active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  updateRailIndicators();

  if(committedView !== id && hasBooted && !keyboardInstant && !reduced.matches){
    const outgoing = stageViews[committedView] || document.querySelector('#surface-epigraph');
    if(outgoing && !outgoing.hidden){
      outgoing.classList.add('is-veiling');
      veilTimer = setTimeout(() => applyViewCommit(id), 145);
      return;
    }
  }
  applyViewCommit(id);
}

function setBreathPacer(open){
  const overlay = document.querySelector('#breath-overlay');
  const toggleBtn = document.querySelector('#breath-toggle-btn');
  const nextActive = Boolean(open);
  if(nextActive === breathActive) return;

  if(nextActive){
    const activeEl = document.activeElement;
    const isValidOpener = activeEl instanceof HTMLElement
      && activeEl !== document.body
      && activeEl !== document.documentElement
      && !overlay?.contains(activeEl)
      && activeEl.getClientRects().length > 0;
    breathReturnFocus = isValidOpener ? activeEl : toggleBtn;
  }

  breathActive = nextActive;
  document.body.classList.toggle('is-breathing', breathActive);
  if(toggleBtn) toggleBtn.setAttribute('aria-pressed', breathActive ? 'true' : 'false');

  clearInterval(breathIntervalId);
  breathIntervalId = 0;

  if(breathActive){
    if(overlay && !overlay.open) overlay.showModal();
    breathStartMs = performance.now();
    lastBreathStage = '';
    lastBreathCycle = 0;
    targetSwell = PHI;
    triggerCapillaryDrop(innerWidth * 0.5, innerHeight * 0.5, 0.65);
    updateBreathReadout(breathStartMs);
    if(reduced.matches){
      breathIntervalId = setInterval(() => {
        if(breathActive) updateBreathReadout(performance.now());
      }, 250);
    }
    (document.querySelector('#breath-sound-btn') || overlay)?.focus({ preventScroll: true });
  } else {
    if(overlay && overlay.open) overlay.close();
    previewToneKey = null;
    syncStageTide();
    const returnEl = breathReturnFocus
      && document.contains(breathReturnFocus)
      && breathReturnFocus.getClientRects().length > 0
      ? breathReturnFocus
      : toggleBtn;
    breathReturnFocus = null;
    returnEl?.focus({ preventScroll: true });
  }
}

const breathOverlayEl = document.querySelector('#breath-overlay');
if(breathOverlayEl){
  breathOverlayEl.addEventListener('cancel', event => {
    event.preventDefault();
    flashShortcutKey('escape');
    setBreathPacer(false);
  });
}

document.addEventListener('click', event => {
  const breathToggle = event.target.closest('#breath-toggle-btn');
  if(breathToggle){
    event.preventDefault();
    setBreathPacer(!breathActive);
    return;
  }

  const breathClose = event.target.closest('#breath-close-btn');
  if(breathClose){
    event.preventDefault();
    setBreathPacer(false);
    return;
  }

  const breathSoundBtn = event.target.closest('#breath-sound-btn');
  if(breathSoundBtn){
    event.preventDefault();
    breathSoundEnabled = !breathSoundEnabled;
    breathSoundBtn.setAttribute('aria-pressed', breathSoundEnabled ? 'true' : 'false');
    breathSoundBtn.textContent = breathSoundEnabled ? 'Tone: on' : 'Tone: off';
    if(breathSoundEnabled) playResonantTone(selectedBreathTone || 'water', { peakGain: 0.052, duration: 3.0 });
    dropFromElement(breathSoundBtn, 0.36);
    return;
  }

  const breathCadenceChip = event.target.closest('[data-breath-cadence]');
  if(breathCadenceChip){
    event.preventDefault();
    const nextCadence = breathCadenceChip.dataset.breathCadence;
    if(BREATH_CADENCES[nextCadence]){
      activeBreathCadence = nextCadence;
      const spec = BREATH_CADENCES[nextCadence];
      document.querySelectorAll('[data-breath-cadence]').forEach(btn => {
        const active = btn === breathCadenceChip;
        btn.classList.toggle('is-selected', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      const toggleSpan = document.querySelector('#breath-toggle-btn span:last-child');
      if(toggleSpan) toggleSpan.textContent = spec.buttonLabel;
      const overlay = document.querySelector('#breath-overlay');
      if(overlay) overlay.setAttribute('aria-label', `Guided ${spec.label.replace(/\s+/g, '')} breath pacer`);
      breathStartMs = performance.now();
      lastBreathStage = '';
      lastBreathCycle = 0;
      if(breathActive) updateBreathReadout(breathStartMs);
      dropFromElement(breathCadenceChip, 0.38);
    }
    return;
  }

  const breathToneChip = event.target.closest('[data-breath-tone]');
  if(breathToneChip){
    event.preventDefault();
    const elKey = breathToneChip.dataset.breathTone || 'water';
    selectedBreathTone = elKey;
    document.querySelectorAll('[data-breath-tone]').forEach(btn => {
      const active = btn === breathToneChip;
      btn.classList.toggle('is-selected', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    playResonantTone(elKey, { peakGain: 0.068, duration: 3.8, originEl: breathToneChip });
    const spec = TONE_RESONATORS[elKey];
    if(spec){
      targetOptics = [...spec.optics];
      currentOptics = [...spec.optics];
      if(reduced.matches) paintStaticIfReduced();
    }
    dropFromElement(breathToneChip, 0.48);
    return;
  }

  const toneSeedBtn = event.target.closest('[data-tone-seed]');
  if(toneSeedBtn){
    event.preventDefault();
    const elKey = toneSeedBtn.dataset.toneSeed || 'water';
    playResonantTone(elKey, { originEl: toneSeedBtn });
    const spec = TONE_RESONATORS[elKey];
    if(spec){
      currentOptics = [...spec.optics];
      if(reduced.matches) paintStaticIfReduced();
    }
    dropFromElement(toneSeedBtn, 0.58);
    toneSeedBtn.classList.remove('is-ringing');
    void toneSeedBtn.offsetWidth;
    toneSeedBtn.classList.add('is-ringing');
    clearTimeout(toneSeedBtn._ringTimer);
    toneSeedBtn._ringTimer = setTimeout(() => toneSeedBtn.classList.remove('is-ringing'), 2200);
    return;
  }

  const skipLink = event.target.closest('.skip-link');
  if(skipLink){
    event.preventDefault();
    const target = stageViews[committedView]?.querySelector('h2') || document.querySelector('#surface-epigraph');
    target?.focus({ preventScroll: true });
    return;
  }

  const datumBtn = event.target.closest('#horizon-datum');
  if(datumBtn){
    event.preventDefault();
    if(reduced.matches){
      time = (time + 1.4) % 10240.0;
      paintStaticIfReduced();
    } else {
      triggerCapillaryDrop(innerWidth * INV_PHI, innerHeight * INV_PHI2, 0.78);
    }
    datumBtn.classList.add('is-pulsed');
    clearTimeout(datumPulseTimer);
    datumPulseTimer = setTimeout(() => datumBtn.classList.remove('is-pulsed'), 620);
    return;
  }

  const plateBtn = event.target.closest('.specimen-plate');
  if(plateBtn){
    event.preventDefault();
    const study = plateBtn.closest('.ledger-item')?.dataset.study;
    const svg = plateBtn.querySelector('svg');
    const r = (svg || plateBtn).getBoundingClientRect();
    plateBtn.classList.remove('is-sounding');
    void plateBtn.offsetWidth;
    plateBtn.classList.add('is-sounding');
    setTimeout(() => plateBtn.classList.remove('is-sounding'), 680);
    if(OPTICAL_REGIMES[study]){
      committedRegimeKey = study;
      previewRegimeKey = null;
      recomputeOpticalTargets();
    }
    if(reduced.matches){
      if(study === 'refraction') currentOptics = [2.95, 1.15];
      else if(study === 'proportion') currentOptics = [1.18, 2.55];
      else if(study === 'archive') currentOptics = [0.40, 0.42];
      time = (time + 0.9) % 10240.0;
      paintStaticIfReduced();
      return;
    }

    if(study === 'refraction'){
      currentOptics = [2.95, 1.15];
      const cx = r.left + r.width * 0.50;
      const cy = r.top + r.height * 0.51;
      triggerCapillaryDrop(cx, cy, 0.72);
      const [ux, uy] = toUV(cx, cy);
      triggerSilentCymaticPulse(ux, uy, 29.5, 2.1);
    } else if(study === 'proportion'){
      currentOptics = [1.18, 2.55];
      triggerCapillaryDrop(r.left + r.width * 0.57, r.top + r.height * 0.594, 0.72);
    } else if(study === 'archive'){
      currentOptics = [0.40, 0.42];
      clearTimeout(archiveEchoTimer);
      const [ux, uy] = toUV(r.left + r.width * 0.567, r.top + r.height * 0.50);
      rippleOrigin[0] = ux;
      rippleOrigin[1] = uy;
      rippleRadius = 0.018;
      rippleVelocity = 0.34;
      rippleAmp = -0.54;
      archiveEchoTimer = setTimeout(() => {
        if(!tensionHold && !reduced.matches){
          rippleRadius = 0.020;
          rippleVelocity = 0.38;
          rippleAmp = 0.74;
        }
      }, 160);
    }
    return;
  }

  const homeMark = event.target.closest('[data-surface-home]');
  if(homeMark){
    if(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    if(breathActive) setBreathPacer(false);
    if(reduced.matches){
      time = (time + 1.2) % 10240.0;
      paintStaticIfReduced();
    } else {
      triggerCapillaryDrop(event.clientX || innerWidth * 0.12, event.clientY || 64, currentView !== 'index' ? 0.62 : 0.52);
    }
    homeMark.classList.add('is-pulsed');
    clearTimeout(markPulseTimer);
    markPulseTimer = setTimeout(() => homeMark.classList.remove('is-pulsed'), 520);
    if(currentView !== 'index') closeStage(false);
    return;
  }

  const trigger = event.target.closest('[data-dialog]');
  if(trigger){
    if(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    if(breathActive) setBreathPacer(false);
    triggerCapillaryDrop(event.clientX || innerWidth * 0.2, event.clientY || innerHeight * INV_PHI2, 0.56);
    if(trigger.closest('.index-links') && currentView === trigger.dataset.dialog){
      closeStage(false);
    } else {
      openStage(trigger.dataset.dialog, false);
    }
    return;
  }

  const ledgerTrigger = event.target.closest('.ledger-trigger');
  if(ledgerTrigger){
    event.preventDefault();
    const item = ledgerTrigger.closest('.ledger-item');
    const ledger = item?.closest('.work-ledger');
    if(item){
      const expanding = !item.classList.contains('is-expanded');
      if(expanding && ledger){
        ledger.querySelectorAll('.ledger-item.is-expanded').forEach(sib => {
          if(sib !== item){
            sib.classList.remove('is-expanded');
            sib.querySelector('.ledger-trigger')?.setAttribute('aria-expanded', 'false');
          }
        });
      }
      item.classList.toggle('is-expanded', expanding);
      ledgerTrigger.setAttribute('aria-expanded', expanding ? 'true' : 'false');
      syncStageTide();
      triggerCapillaryDrop(event.clientX || innerWidth * 0.5, event.clientY || innerHeight * 0.45, expanding ? 0.42 : 0.26);
    }
    return;
  }

  const clearBtn = event.target.closest('#clear-note-btn');
  if(clearBtn && noteField){
    event.preventDefault();
    noteField.value = '';
    clearFieldError(noteField);
    try { sessionStorage.removeItem('meniscus.note'); } catch {}
    syncNoteControls();
    if(briefStatus){
      briefStatus.textContent = '';
      briefStatus.classList.remove('is-error');
    }
    noteField.focus();
    return;
  }
});

// Live Matrix Inquiry submission in 03 Booking -> 02 Questions & Correspondence
document.addEventListener('submit', async event => {
  const form = event.target.closest('#brief-form');
  if(!form) return;
  event.preventDefault();
  const btn = form.querySelector('#release-note-btn');
  const nameEl = form.querySelector('#brief-name');
  const emailEl = form.querySelector('#brief-email');
  const note = noteField?.value.trim() || '';

  clearFieldError(noteField);
  dropFromElement(btn || form, 0.82);

  if(!note || note.length < 3){
    setFieldError(noteField, 'brief-status');
    if(briefStatus){
      briefStatus.classList.add('is-error');
      briefStatus.textContent = 'Write at least 3 characters first.';
    }
    noteField?.focus();
    return;
  }

  if(btn) btn.disabled = true;
  if(briefStatus){
    briefStatus.classList.remove('is-error');
    briefStatus.textContent = 'Sending note...';
  }
  try {
    const res = await fetch('/api/inquiries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: nameEl?.value.trim() || '',
        email: emailEl?.value.trim() || '',
        message: note
      })
    });
    const data = await res.json();
    if(!res.ok){
      if(briefStatus){
        briefStatus.classList.add('is-error');
        briefStatus.textContent = data.error || 'Could not send note.';
      }
      return;
    }
    if(noteField) noteField.value = '';
    clearFieldError(noteField);
    try {
      sessionStorage.removeItem('meniscus.note');
      if(data.inquiryToken) localStorage.setItem('meniscus.inquiry_token', data.inquiryToken);
    } catch {}
    syncNoteControls();
    const isMatrixLive = data.matrix?.thread?.bridgeMode === 'matrix_live';
    if(briefStatus){
      briefStatus.classList.remove('is-error');
      briefStatus.textContent = isMatrixLive
        ? 'Correspondence thread opened below'
        : 'Note received — expect a reply from hello@meniscus.space';
    }
    if(isMatrixLive && typeof window.__renderInquiryMatrixState === 'function' && data.matrix){
      window.__renderInquiryMatrixState(data.matrix, data.inquiryToken);
    }
  } catch {
    if(briefStatus){
      briefStatus.classList.add('is-error');
      briefStatus.textContent = 'Could not send right now — please email hello@meniscus.space.';
    }
  } finally {
    if(btn) btn.disabled = false;
  }
});

function flashShortcutKey(keyName){
  const el = document.querySelector(`.shortcut-hint [data-key="${keyName}"]`);
  if(!el) return;
  el.classList.add('is-pressed');
  setTimeout(() => el.classList.remove('is-pressed'), 320);
}

window.addEventListener('keydown', event => {
  if(event.isComposing) return;

  const noMod = !event.metaKey && !event.ctrlKey && !event.altKey;

  // Arrow-key / Home / End roving focus inside .work-ledger and .index-links
  if(noMod){
    const navItem = event.target?.closest?.('.ledger-trigger, .index-links [data-dialog]');
    if(navItem){
      const group = navItem.closest('.work-ledger, .index-links');
      const items = group ? [...group.querySelectorAll(navItem.matches('.ledger-trigger') ? '.ledger-trigger' : '[data-dialog]')] : [];
      const idx = items.indexOf(navItem);
      if(idx !== -1 && items.length > 1){
        const isHoriz = group.classList.contains('index-links') && innerWidth <= 600;
        let next = -1;
        if(event.key === 'ArrowDown' || (isHoriz && event.key === 'ArrowRight')) next = (idx + 1) % items.length;
        else if(event.key === 'ArrowUp' || (isHoriz && event.key === 'ArrowLeft')) next = (idx - 1 + items.length) % items.length;
        else if(event.key === 'Home') next = 0;
        else if(event.key === 'End') next = items.length - 1;
        if(next !== -1){
          event.preventDefault();
          items[next].focus();
          return;
        }
      }
    }
  }

  const inFormControl = Boolean(event.target?.closest?.('input, textarea, select, [contenteditable="true"]'));

  if(noMod && event.key === 'Escape'){
    if(breathActive){
      event.preventDefault();
      flashShortcutKey('escape');
      setBreathPacer(false);
      return;
    }
    if(inFormControl) return;
    if(currentView !== 'index'){
      event.preventDefault();
      flashShortcutKey('escape');
      dropFromElement(document.querySelector('.masthead-mark'), 0.48);
      closeStage(true);
    }
    return;
  }

  // Modifier-gated global shortcuts (Alt+Shift + physical key code, WCAG 2.2 SC 2.1.4)
  if(inFormControl) return;
  if(!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return;
  if(event.code === 'KeyR'){
    event.preventDefault();
    flashShortcutKey('r');
    setBreathPacer(!breathActive);
  } else if(event.code === 'KeyS'){
    event.preventDefault();
    flashShortcutKey('s');
    dropFromElement(document.querySelector('.index-links [data-dialog="sessions"]'), 0.48);
    openStage('sessions', true);
  } else if(event.code === 'KeyP'){
    event.preventDefault();
    flashShortcutKey('p');
    dropFromElement(document.querySelector('.index-links [data-dialog="practice"]'), 0.48);
    openStage('practice', true);
  } else if(event.code === 'KeyB'){
    event.preventDefault();
    flashShortcutKey('b');
    dropFromElement(document.querySelector('.index-links [data-dialog="booking"]'), 0.48);
    openStage('booking', true);
  } else if(event.code === 'KeyN'){
    event.preventDefault();
    flashShortcutKey('n');
    dropFromElement(document.querySelector('.index-links [data-dialog="sanctuary"]'), 0.48);
    openStage('sanctuary', true);
  }
});

function syncHash(){
  const raw = location.hash.replace('#', '');
  if(raw === 'index'){
    history.replaceState(history.state, '', location.pathname + location.search);
  }
  const [rawBase, rawQuery] = raw.split('?');
  const params = new URLSearchParams(rawQuery || '');
  const tokenParam = params.get('token') || '';

  if(rawBase === 'manage' && tokenParam){
    renderView('booking');
    if(typeof window.__openManagePortalWithToken === 'function'){
      window.__openManagePortalWithToken(tokenParam);
    }
    return;
  }

  if(rawBase === 'inquiry' && tokenParam){
    renderView('booking', { skipSavedInquiry: true });
    if(typeof window.__openInquiryPortalWithToken === 'function'){
      window.__openInquiryPortalWithToken(tokenParam);
    }
    return;
  }

  if(rawBase === 'practitioner'){
    const actionToken = params.get('action_token') || '';
    renderView('practitioner');
    if(typeof window.__openPractitionerView === 'function'){
      window.__openPractitionerView({ actionToken });
    }
    return;
  }

  const aliasMap = {
    projects: 'sessions',
    work: 'sessions',
    about: 'practice',
    contact: 'booking',
    nejang: 'sanctuary',
    manage: 'booking',
    inquiry: 'booking'
  };
  const id = aliasMap[rawBase] || rawBase;
  renderView(titles[id] ? id : 'index');
}

// ============================================================================
// 04 / SANCTUARY — NÉ-JANG TWENTY-FOUR ABODES, KUN-YÉ TIMER & LUNAR LHA TIDE
// ============================================================================
const NEJANG_ABODES = [
  { n: 1, group: 'head', el: 'water', flower: 'Ears · Kidneys', title: 'Warming the Two Ears', cue: 'With the opposite hand, massage every ridge of the right ear (including the tragus) and fold it gently; exhale and switch to the left.', benefit: 'Nourishes the kidneys, spine, bladder, and memory; balances phlegm (beken).', tibetan: 'དང་པོ་རྣ་བ་གཡས་པ་མཉེ།། རྣ་བ་གཡོན་པའང་དེ་བཞིན་ནོ།།', buton: 'First: Massage the right ear, then in the same way the left. Pacifies wind in the muscles and skin.' },
  { n: 2, group: 'head', el: 'fire', flower: 'Eyes · Liver', title: 'Gazing into the Four Directions', cue: 'Open the eyes wide; look up and down, right and left, then circle clockwise and counter-clockwise while holding the vase breath.', benefit: 'Balances the liver, gallbladder, vision, and fiery bile (treepa).', tibetan: 'གཉིས་པ་མིག་གཉིས་རབ་ཏུ་བསྒྲལ། །ཕྱོགས་བཞི་དག་ཏུ་དྲང་པར་བྱ།།', buton: 'Second: Opening the two eyes widely, gaze into the four directions. Heals the eyes and balances lacrimation.' },
  { n: 3, group: 'head', el: 'wind', flower: 'Nose · Lungs', title: 'Stroking & Pulling the Nose Tip', cue: 'Stroke from the bridge of the nose down to the tip three times per breath, pinching and releasing the tip on the third stroke.', benefit: 'Opens the lungs, large intestine, sinuses, and the central king channel of the nose.', tibetan: 'གསུམ་པ་སྣ་རྩེ་མཉེ་ཞིང་འཐེན།།', buton: 'Third: Massage and pull the tip of the nose. Cures small intestine pain.' },
  { n: 4, group: 'head', el: 'space', flower: 'Tongue · Heart', title: 'Stretching the Tongue in Four Directions', cue: 'Extend the tongue out and down, then reach up toward the nose and down toward the chin, then left and right.', benefit: 'Opens the emotional & physical heart, small intestine, speech, and lifts sadness.', tibetan: 'བཞི་པ་ལྕེ་བརྐྱངས་ཕྱོགས་བཞི་དྲངས།།', buton: 'Fourth: Stick out the tongue and stretch it in the four directions. Good for brain disorders.' },
  { n: 5, group: 'head', el: 'wind', flower: 'Neck · Life-Wind', title: 'Nodding the Head Three Times', cue: 'Tuck the chin gently to the chest, then lift the chin to open the throat (3 to 5 times per breath, supporting the neck if tender).', benefit: 'Balances life-sustaining wind (sogdzin loong), clears migraines, and settles bloating.', tibetan: 'ལྔ་པ་མགོ་ལྕོག་ལན་གསུམ་བྱ།།', buton: 'Fifth: Nod the head three times. Balances abdominal bloating.' },
  { n: 6, group: 'head', el: 'space', flower: 'Crown · Wind Gate', title: 'Massaging the Crown Gate', cue: 'Rub the crown point at the top of the head warmly with your palm or the side of a soft vajra fist.', benefit: 'The tranquilizer point — pacifies all winds, quiets overthinking, and deepens sleep.', tibetan: 'དྲུག་པ་སྤྱི་གཙུག་དྲག་ཏུ་མཉེ།།', buton: 'Sixth: Vigorously massage the crown of the head. Helps stiffness of limbs.' },
  { n: 7, group: 'head', el: 'water', flower: 'Occiput · Kidneys', title: 'Cradling & Massaging the Back of the Head', cue: 'Interlace fingers behind the skull; rub up and down at the base of the occiput and squeeze gently with the heels of the palms.', benefit: 'Releases neck tension, strengthens eyes, kidneys, and spleen, and eases headaches.', tibetan: 'བདུན་པ་ལག་སྦྲེལ་ལྟག་པ་མཉེ།།', buton: 'Seventh: Interlace the hands and massage the back of the head. Stops loss of hair.' },
  { n: 8, group: 'head', el: 'space', flower: 'Brow · Mind', title: 'Smoothing Between the Eyebrows', cue: 'With the soft side of the hand or thumb, rub gently up and down between the eyebrows.', benefit: 'Settles emotional turbulence, clears the mind, balances wind, and supports bones.', tibetan: 'བརྒྱད་པ་སྨིན་མཚམས་དྲག་ཏུ་མཉེ།།', buton: 'Eighth: Vigorously massage in between the eyebrows. Heals bone problems.' },
  { n: 9, group: 'head', el: 'wind', flower: 'Head · Senses', title: 'Turning the Head Right & Left', cue: 'Turn the head smoothly 90 degrees to the right and then to the left within the held breath.', benefit: 'Strengthens all sense organs, relieves vertigo and toothaches, and sharpens memory.', tibetan: 'དགུ་པ་མགོ་བོ་གཡས་གཡོན་གཅུ།།', buton: 'Ninth: Twist your head to the right and then the left. Heals tooth problems.' },
  { n: 10, group: 'torso', el: 'wind', flower: 'Shoulders · Lungs', title: 'Massaging, Shrugging & Rolling the Shoulders', cue: 'Massage each shoulder with the opposite hand, shrug to the ears and drop, roll forward and back, then press tender points while moving.', benefit: 'Releases chest and diaphragm tension, supports heart and lungs.', tibetan: 'བཅུ་པ་ཕྲག་པ་མཉེ་གསིག་བསྐྱོད།།', buton: 'Tenth: Massage, shake, and move the shoulders. Heals heart problems.' },
  { n: 11, group: 'torso', el: 'water', flower: 'Axilla · Lymph', title: 'Clearing the Armpits & Flanks', cue: 'Rest one hand on the crown to open the armpit; massage the hollow of the armpit and sweep warmly down the side ribs to the waist.', benefit: 'Moves lymphatic flow; right side supports liver & lungs, left side supports heart & spleen.', tibetan: 'བཅུ་གཅིག་མཆན་ཁུང་གཡས་གཡོན་མཉེ།།', buton: 'Eleventh: Massage the right and left armpit. Heals eye problems.' },
  { n: 12, group: 'torso', el: 'space', flower: 'Chest · Heart Wind', title: 'Circling the Chest', cue: 'Place palms over the chest and circle inward, outward, and gently shake.', benefit: 'Pacifies fiery irritation (the anger point), calms overthinking, and deepens breath.', tibetan: 'བཅུ་གཉིས་ནུ་མ་མཉེ་ཞིང་བསྐྱོད།།', buton: 'Twelfth: Massage and move the breasts. Good for bile problems.' },
  { n: 13, group: 'torso', el: 'fire', flower: 'Navel · Inner Fire', title: 'Circling the Navel & Spine', cue: 'Holding the vase breath, circle the belly and lower back 7 times clockwise and 7 times counter-clockwise (hands on hips or knees).', benefit: 'Kindles digestive warmth (mé drod), relieves lower back ache, and clears stagnation.', tibetan: 'བཅུ་གསུམ་ལྟེ་བ་བསྐོར་ཞིང་སྤྲུག།', buton: 'Thirteenth: Rotate and shake the navel. Heals upper leg and stomach problems.' },
  { n: 14, group: 'head', el: 'earth', flower: 'Lips · Spleen', title: 'Sealing & Opening the Mouth', cue: 'Purse the lips tightly shut, then stretch the mouth and jaw wide open 3 or 7 times.', benefit: 'Harmonizes the stomach and spleen (lips are their flower) and melts jaw clenching.', tibetan: 'བཅུ་བཞི་ཁ་བསྡམས་དྲག་ཏུ་དབྱེ།།', buton: 'Fourteenth: Seal the mouth shut and then forcefully open it. Good for stomach pain.' },
  { n: 15, group: 'torso', el: 'wind', flower: 'Throat · Speech Wind', title: 'Circling & Massaging the Neck', cue: 'Circle the head gently clockwise and counter-clockwise while massaging the back of the neck.', benefit: 'Balances ascending wind (gyengyu loong), eases breathing, and softens neck tension.', tibetan: 'བཅོ་ལྔ་མགྲིན་པ་གཅུ་ཞིང་མཉེ།།', buton: 'Fifteenth: Twist and massage the neck. Good for navel problems.' },
  { n: 16, group: 'torso', el: 'space', flower: 'Heart · Internal Organs', title: 'Shaking the Heart Like a Bird in Water', cue: 'Lean the torso forward and flutter/shake the chest and shoulders like a bird shaking off rain, settling down with a strong exhale.', benefit: 'Releases deep visceral tension across the heart cage and internal organs.', tibetan: 'བཅུ་དྲུག་སྙིང་ག་དྲག་ཏུ་སྤྲུགས།།', buton: 'Sixteenth: Vigorously shake the heart. Good for constipation and urination.' },
  { n: 17, group: 'lower', el: 'wind', flower: 'Pelvis · Descending Wind', title: 'Opening the Inner Thighs', cue: 'Butterfly the knees gently, or rock back on the sit-bones holding the thighs to open and cross the legs.', benefit: 'Unblocks descending wind (tursel loong) and frees the pelvic basin.', tibetan: 'བཅུ་བདུན་འདོམས་གཉིས་རབ་ཏུ་བགྲོད།།', buton: 'Seventeenth: Thoroughly spread the two inner thighs. Good for the fontanelle.' },
  { n: 18, group: 'lower', el: 'fire', flower: 'Root · Pelvic Floor', title: 'Drawing Up the Root Lock', cue: 'Gently contract and lift the pelvic floor (mula bandha) 7 times while holding the breath, then exhale and soften completely.', benefit: 'Generates inner warmth, stabilizes descending wind, and supports pelvic vitality.', tibetan: 'བཅོ་བརྒྱད་བཤང་ལམ་འབྱེད་འཛུམ་བྱ།།', buton: 'Eighteenth: Constrict and release the anus. Good for stomach cramps.' },
  { n: 19, group: 'lower', el: 'water', flower: 'Ankles · Lower Back', title: 'Warming & Tapping the Ankles', cue: 'Rub and lightly tap the front, back, and sides of both ankles where key meridian gates gather.', benefit: 'Relieves lower back ache, supports the kidneys, and eases joint pain.', tibetan: 'བཅུ་དགུ་བོལ་གོང་དྲག་ཏུ་མཉེ།།', buton: 'Nineteenth: Strongly massage the ankles. Cures lower back aches and pains.' },
  { n: 20, group: 'lower', el: 'water', flower: 'Calves · Fear Point', title: 'Massaging the Calves', cue: 'Rub and tap both calves thoroughly, paying gentle attention to the tender center of the calf.', benefit: 'Releases the fear point, steadies the kidneys and heart, and calms anxious dreams.', tibetan: 'ཉི་ཤུ་བྱིན་པ་རབ་ཏུ་མཉེ།།', buton: 'Twentieth: Thoroughly massage the calves. Pacifies wind.' },
  { n: 21, group: 'lower', el: 'fire', flower: 'Thighs · Circulation', title: 'Warming & Tapping the Thighs', cue: 'Rub and tap the front, back, inner, and outer thighs from knee to hip with warm palms or soft fists.', benefit: 'Stimulates blood flow, balances heat/bile, and strengthens protective immunity.', tibetan: 'ཉེར་གཅིག་བརླ་གཉིས་རབ་ཏུ་མཉེ།།', buton: 'Twenty-first: Thoroughly massage the two thighs. Pacifies blood problems.' },
  { n: 22, group: 'lower', el: 'fire', flower: 'Belly · Ocean Wave', title: 'Moving the Belly Like the Ocean', cue: 'Roll the abdomen in a vertical wave (or pulse the navel gently in and out with your hands resting on the belly).', benefit: 'Stirs digestive fire, melts abdominal knots, and harmonizes elimination.', tibetan: 'ཉེར་གཉིས་ལྟེ་བ་རྒྱ་མཚོ་བསྐྱོད།།', buton: 'Twenty-second: Move the belly like the ocean. Releases muscle pains.' },
  { n: 23, group: 'lower', el: 'wind', flower: 'Spine · Tiger Roar', title: 'The Tiger’s Release', cue: 'Wave the spine 3 or 7 times; on the final curl, draw the belly in, stick out the tongue, and exhale with a clearing roar.', benefit: 'Frees trapped channel winds, clears phlegm (beken), and releases held emotion.', tibetan: 'ཉེར་གསུམ་སྟག་མོའི་སྐྱུགས་སྟངས་བྱ།།', buton: 'Twenty-third: Vomit in the manner of a tiger. Unblocks winds trapped inside the channels.' },
  { n: 24, group: 'lower', el: 'earth', flower: 'Whole Body · All-Pervasive Wind', title: 'Ten-Part Luminous Rub & HA Shake', cue: 'Warm the palms and briskly rub Face, Crown, Occiput, Neck, Shoulders, Lower Back, Legs, Torso, Ribs, and Arms — finishing with a joyful full-body HA! shake.', benefit: 'Opens all-pervasive wind (khyabché loong) and leaves every cell awake and humming.', tibetan: 'ཉེར་བཞི་ལུས་པོ་ཐམས་ཅད་མཉེ།།', buton: 'Twenty-fourth: Massage the whole body. Releases stiffness in the channels.' }
];

const NEJANG_LHA_STATIONS = [
  { day: 1, station: 'Sole of the Big Toe & Foot Arch', note: 'Begin the waxing half of the cycle by warming the soles of the feet with sesame oil.' },
  { day: 2, station: 'Outer Ankle & Malleolus', note: 'Warm and tap the ankle hinges (Movement 19) to ground vitality.' },
  { day: 3, station: 'Center of the Calf Muscle', note: 'Soothe the tender center of the calf (Movement 20) to settle the nervous system.' },
  { day: 4, station: 'Knee Joint & Hollow', note: 'Warm and circle the knees gently in slow self-massage (Ku Nye).' },
  { day: 5, station: 'Mid-Thigh & Circulation', note: 'Tap and rub the thighs (Movement 21) to awaken peripheral warmth.' },
  { day: 6, station: 'Hip Joint & Pelvic Basin', note: 'Open the hip hinges (Movement 17) and soften the lower pelvis.' },
  { day: 7, station: 'Pelvic Floor & Root Support', note: 'Practice gentle pelvic-floor lifts (Movement 18) to steady lower energy.' },
  { day: 8, station: 'Lower Belly & Vessel Core (Bumpachen)', note: 'Rest breath softly below the navel with gentle vessel retention.' },
  { day: 9, station: 'Lower Back & Kidney Region', note: 'Circle the navel and lower back (Movement 13) to warm the lumbar spine.' },
  { day: 10, station: 'Solar Plexus & Rib Flanks (Cycle Day 10)', note: 'Pause for five unhurried vocal resonance tones (E · YAM · RAM · BAM · LAM) along the ribs and breath.' },
  { day: 11, station: 'Heart Center & Thoracic Cage', note: 'Circle the chest (Movement 12) and gently shake off upper-body bracing.' },
  { day: 12, station: 'Shoulders & Underarm Lymph', note: 'Clear the armpits and side ribs (Movement 11) and roll the shoulders.' },
  { day: 13, station: 'Throat & Vocal Pathway', note: 'Gently nod and massage the neck (Movements 5 & 15) to soften the throat.' },
  { day: 14, station: 'Jaw, Lips, Tongue & Occiput', note: 'Cradle the base of the skull (Movement 7) and release the tongue and jaw.' },
  { day: 15, station: 'Crown & Whole Body (Full Cycle Peak)', note: 'Warm the crown of the head (Movement 6) and let the breath settle through the whole body.' },
  { day: 16, station: 'Brow Center & Eyes (Waning Half Begins)', note: 'Smooth between the eyebrows (Movement 8) and gaze slowly in four directions.' },
  { day: 17, station: 'Ears, Temples & Occipital Ridge', note: 'Warm every ridge of both ears (Movement 1) and cradle the back of the head.' },
  { day: 18, station: 'Nape of the Neck & Throat', note: 'Turn the head smoothly right and left (Movement 9) on a gentle held breath.' },
  { day: 19, station: 'Shoulders, Upper Back & Wrists', note: 'Shrug, roll, and warm the shoulder and wrist joints.' },
  { day: 20, station: 'Chest Center & Central Axis', note: 'Rest in a quiet spine and release held tension across the chest.' },
  { day: 21, station: 'Diaphragm & Side Ribs', note: 'Sweep warmly from the underarms down along the side ribs.' },
  { day: 22, station: 'Navel Hearth & Abdomen', note: 'Move the belly gently like an ocean wave (Movement 22) to warm digestion.' },
  { day: 23, station: 'Sacrum & Lower Back', note: 'Warm the lower back with both palms before the clearing exhale (Movement 23).' },
  { day: 24, station: 'Pelvic Basin & Inner Thighs', note: 'Butterfly the knees gently (Movement 17) to free the hips.' },
  { day: 25, station: 'Pelvic Root & Deep Rest (Cycle Day 25)', note: 'Slow restorative evening: warm herbal oil compress (Hor-mé), quiet self-massage, and five slow vocal tones.' },
  { day: 26, station: 'Thighs & Hip Sockets', note: 'Rub and tap the thighs from knee to hip with warm palms.' },
  { day: 27, station: 'Knees & Back of the Knees', note: 'Massage behind the knees with warm sesame or nutmeg oil.' },
  { day: 28, station: 'Calves & Shins', note: 'Soothe the calves (Movement 20) for deeper, steadier sleep.' },
  { day: 29, station: 'Ankles & Heels', note: 'Warm and lightly tap around both ankles (Movement 19).' },
  { day: 30, station: 'Soles of the Feet & Grounding (New Cycle)', note: 'Vitality returns to the soles of the feet (La cycle); seal with the full-body luminous rub (Movement 24).' }
];

function initSanctuaryNejang(){
  const abodesLedger = document.querySelector('#nejang-abodes-ledger');
  const abodesCountFlow = document.querySelector('#nejang-abodes-count-flow');
  const filterCountEl = document.querySelector('#nejang-filter-count');
  if(!abodesLedger) return;

  updateNumberFlow(abodesCountFlow, NEJANG_ABODES.length, { suffix: ' Movements' });

  function renderAbodes(group = 'head'){
    const list = group === 'all'
      ? NEJANG_ABODES
      : NEJANG_ABODES.filter(a => a.group === group || (group === 'head' && a.n === 14));
    if(filterCountEl) filterCountEl.textContent = `Showing ${list.length} of ${NEJANG_ABODES.length}`;
    abodesLedger.innerHTML = list.map((a, idx) => `
      <div class="nejang-abode-row ${idx === 0 ? 'is-open' : ''}" data-element="${a.el}">
        <button type="button" class="nejang-abode-head" aria-expanded="${idx === 0 ? 'true' : 'false'}" aria-controls="nejang-abode-detail-${a.n}">
          <span class="nejang-abode-num">${String(a.n).padStart(2, '0')}</span>
          <span class="nejang-abode-title">${a.title}</span>
          <span class="nejang-abode-flower">${a.flower}</span>
          <span class="nejang-abode-toggle" aria-hidden="true">+</span>
        </button>
        <div class="nejang-abode-drawer" id="nejang-abode-detail-${a.n}">
          <div class="nejang-abode-detail">
            <p class="nejang-abode-cue">${a.cue}</p>
            <span class="nejang-abode-benefit">${a.benefit}</span>
            <div class="nejang-abode-tibetan">
              <div class="nejang-abode-tibetan-script" lang="bo">${a.tibetan}</div>
              <div>${a.buton}</div>
            </div>
          </div>
        </div>
      </div>
    `).join('');

    abodesLedger.querySelectorAll('.nejang-abode-head').forEach(btn => {
      btn.addEventListener('click', () => {
        const row = btn.closest('.nejang-abode-row');
        if(!row) return;
        const opening = !row.classList.contains('is-open');
        row.classList.toggle('is-open', opening);
        btn.setAttribute('aria-expanded', opening ? 'true' : 'false');
        dropFromElement(btn, 0.28);
      });
    });
  }
  renderAbodes('head');

  // Filter buttons
  document.querySelectorAll('[data-nejang-group]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-nejang-group]').forEach(b => {
        const active = b === btn;
        b.classList.toggle('is-selected', active);
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      renderAbodes(btn.dataset.nejangGroup);
      dropFromElement(btn, 0.35);
    });
  });

  // Traditional root notes toggle
  const tibBtn = document.querySelector('#nejang-toggle-tibetan');
  tibBtn?.addEventListener('click', () => {
    const showing = abodesLedger.classList.toggle('show-tibetan');
    tibBtn.setAttribute('aria-pressed', showing ? 'true' : 'false');
    tibBtn.textContent = showing ? 'Hide traditional root notes' : 'Show traditional root notes';
    dropFromElement(tibBtn, 0.32);
  });

  // Group Circle Waitlist Form
  const waitlistForm = document.querySelector('#circle-waitlist-form');
  const waitlistStatus = document.querySelector('#waitlist-status');
  const waitlistSubmit = document.querySelector('#waitlist-submit-btn');
  const waitlistEmailEl = document.querySelector('#waitlist-email');
  const waitlistModeBar = document.querySelector('#waitlist-mode-bar');
  let selectedWaitlistMode = 'Either (Online or In-person)';

  initRadioGroup(waitlistModeBar, btn => {
    selectedWaitlistMode = btn.dataset.waitlistMode || 'Either (Online or In-person)';
    dropFromElement(btn, 0.34);
  });

  waitlistEmailEl?.addEventListener('input', () => {
    clearFieldError(waitlistEmailEl);
    if(waitlistStatus){
      waitlistStatus.textContent = '';
      waitlistStatus.classList.remove('is-error');
    }
  });

  waitlistForm?.addEventListener('submit', async event => {
    event.preventDefault();
    const wlName = document.querySelector('#waitlist-name')?.value.trim() || '';
    const wlEmail = waitlistEmailEl?.value.trim() || '';
    clearFieldError(waitlistEmailEl);
    if(!wlEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(wlEmail)){
      setFieldError(waitlistEmailEl, 'waitlist-status');
      if(waitlistStatus){
        waitlistStatus.classList.add('is-error');
        waitlistStatus.textContent = 'Please enter a valid email address.';
      }
      waitlistEmailEl?.focus();
      return;
    }
    if(waitlistSubmit) waitlistSubmit.disabled = true;
    if(waitlistStatus){
      waitlistStatus.classList.remove('is-error');
      waitlistStatus.textContent = 'Adding you to the waitlist...';
    }
    dropFromElement(waitlistSubmit || waitlistForm, 0.52);

    try {
      const res = await fetch('/api/inquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: wlName,
          email: wlEmail,
          message: `[Group Circle Waitlist] Please notify me when seasonal group circles open. Preferred format: ${selectedWaitlistMode}.`
        })
      });
      const data = await res.json().catch(() => ({}));
      if(!res.ok){
        if(waitlistStatus){
          waitlistStatus.classList.add('is-error');
          waitlistStatus.textContent = data.error || 'Could not save right now.';
        }
        return;
      }
      waitlistForm.reset();
      clearFieldError(waitlistEmailEl);
      if(waitlistStatus){
        waitlistStatus.classList.remove('is-error');
        waitlistStatus.textContent = 'On the list — you’ll hear from hello@meniscus.space when the next circle opens.';
      }
    } catch {
      if(waitlistStatus){
        waitlistStatus.classList.add('is-error');
        waitlistStatus.textContent = 'Could not reach server — email hello@meniscus.space to join.';
      }
    } finally {
      if(waitlistSubmit) waitlistSubmit.disabled = false;
    }
  });

  // 30-Minute Self Kun-yé Timer with Radial SVG Progress Ring
  const TIMER_TOTAL_SEC = 30 * 60;
  const TIMER_RING_CIRC = 2 * Math.PI * 16;
  let timerSec = TIMER_TOTAL_SEC;
  let timerId = 0;
  const timerMinFlow = document.querySelector('#nejang-timer-min-flow');
  const timerSecFlow = document.querySelector('#nejang-timer-sec-flow');
  const timerStatus = document.querySelector('#nejang-timer-status');
  const timerLive = document.querySelector('#nejang-timer-live');
  const timerStartBtn = document.querySelector('#nejang-timer-start');
  const timerResetBtn = document.querySelector('#nejang-timer-reset');
  const timerRingProgress = document.querySelector('#nejang-timer-ring-progress');

  function announceTimer(msg){
    if(!timerLive) return;
    timerLive.textContent = '';
    requestAnimationFrame(() => { timerLive.textContent = msg; });
  }

  function syncTimerFlows(sec){
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    updateNumberFlow(timerMinFlow, m, { format: { minimumIntegerDigits: 2 } });
    updateNumberFlow(timerSecFlow, s, {
      format: { minimumIntegerDigits: 2 },
      digits: { 1: { max: 5 } }
    });
    if(timerRingProgress){
      const frac = Math.max(0, Math.min(1, sec / TIMER_TOTAL_SEC));
      timerRingProgress.style.strokeDashoffset = (TIMER_RING_CIRC * (1 - frac)).toFixed(2);
    }
  }
  syncTimerFlows(timerSec);

  function fmtTime(sec){
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  timerStartBtn?.addEventListener('click', () => {
    if(timerId){
      clearInterval(timerId);
      timerId = 0;
      timerStartBtn.textContent = 'Resume 30m warm-up timer';
      announceTimer(`Warm-up timer paused with ${fmtTime(timerSec)} remaining.`);
    } else {
      const isFresh = timerSec === 30 * 60 || timerSec === 0;
      if(timerSec === 0){
        timerSec = 30 * 60;
        syncTimerFlows(timerSec);
        if(timerStatus) timerStatus.textContent = '30:00 remaining';
      }
      timerStartBtn.textContent = 'Pause timer';
      announceTimer(isFresh ? '30-minute warm-up timer started.' : `Warm-up timer resumed with ${fmtTime(timerSec)} remaining.`);
      timerId = setInterval(() => {
        if(timerSec > 0){
          timerSec--;
          const t = fmtTime(timerSec);
          syncTimerFlows(timerSec);
          if(timerStatus) timerStatus.textContent = `${t} remaining`;
          if(timerSec > 0 && timerSec % 300 === 0){
            announceTimer(`${Math.round(timerSec / 60)} minutes remaining in warm-up.`);
          }
        } else {
          clearInterval(timerId);
          timerId = 0;
          timerStartBtn.textContent = 'Warm-up complete';
          if(timerStatus) timerStatus.textContent = '30m warm-up (Ku Nye) complete';
          announceTimer('30-minute warm-up complete.');
          playResonantTone('earth', { peakGain: 0.075, duration: 5.2 });
          setTimeout(() => playResonantTone('space', { peakGain: 0.055, duration: 4.8 }), 420);
        }
      }, 1000);
    }
    dropFromElement(timerStartBtn, 0.45);
  });

  timerResetBtn?.addEventListener('click', () => {
    clearInterval(timerId);
    timerId = 0;
    timerSec = 30 * 60;
    syncTimerFlows(timerSec);
    if(timerStatus) timerStatus.textContent = '30:00 remaining';
    if(timerStartBtn) timerStartBtn.textContent = 'Start 30m warm-up timer';
    announceTimer('Warm-up timer reset to 30 minutes.');
    dropFromElement(timerResetBtn, 0.32);
  });

  // Live 30-Day Lunar Cycle Body Focus (La) + Interactive 1-30 Scrubber
  const synodicMonthMs = 29.530588853 * 24 * 60 * 60 * 1000;
  const refNewMoon = Date.UTC(2025, 0, 29, 12, 36, 0);
  const phaseProgress = (((Date.now() - refNewMoon) % synodicMonthMs) + synodicMonthMs) % synodicMonthMs / synodicMonthMs;
  const todayLunarDay = Math.max(1, Math.min(30, Math.floor(phaseProgress * 30) + 1));
  let viewedLunarDay = todayLunarDay;

  const lhaDayFlow = document.querySelector('#nejang-lha-day-flow');
  const dayKicker = document.querySelector('#nejang-lha-day-kicker');
  const stationTitle = document.querySelector('#nejang-lha-station-title');
  const stationNote = document.querySelector('#nejang-lha-station-note');
  const railCycleMeta = document.querySelector('#rail-cycle-meta');
  const lhaSlider = document.querySelector('#lha-day-slider');
  const lhaPrevBtn = document.querySelector('#lha-prev-btn');
  const lhaNextBtn = document.querySelector('#lha-next-btn');
  const lhaTodayBtn = document.querySelector('#lha-today-btn');

  function renderLunarDay(dayNum, { updateRail = false } = {}){
    const clamped = Math.max(1, Math.min(30, Math.round(Number(dayNum) || todayLunarDay)));
    viewedLunarDay = clamped;
    const tide = clamped <= 15 ? 'Waxing Ascent' : 'Waning Descent';
    const entry = NEJANG_LHA_STATIONS[clamped - 1] || NEJANG_LHA_STATIONS[9];
    const isToday = clamped === todayLunarDay;
    updateNumberFlow(lhaDayFlow, clamped, { prefix: 'Cycle Day ' });
    if(dayKicker) dayKicker.textContent = `Cycle Day ${clamped}${isToday ? ' · Today' : ''} (Lunar · La) · ${tide}`;
    if(stationTitle) stationTitle.textContent = entry.station;
    if(stationNote) stationNote.textContent = entry.note;
    if(lhaSlider) lhaSlider.value = String(clamped);
    if(lhaTodayBtn) lhaTodayBtn.disabled = isToday;
    if(updateRail && railCycleMeta){
      const glyph = clamped <= 3 || clamped >= 29 ? '○' : clamped < 13 ? '◐' : clamped <= 17 ? '●' : '◑';
      railCycleMeta.textContent = `${glyph} Cycle Day ${clamped} · Rhythm`;
    }
  }
  renderLunarDay(todayLunarDay, { updateRail: true });

  lhaSlider?.addEventListener('input', () => renderLunarDay(lhaSlider.value));
  lhaPrevBtn?.addEventListener('click', () => {
    renderLunarDay(viewedLunarDay <= 1 ? 30 : viewedLunarDay - 1);
    dropFromElement(lhaPrevBtn, 0.26);
  });
  lhaNextBtn?.addEventListener('click', () => {
    renderLunarDay(viewedLunarDay >= 30 ? 1 : viewedLunarDay + 1);
    dropFromElement(lhaNextBtn, 0.26);
  });
  lhaTodayBtn?.addEventListener('click', () => {
    renderLunarDay(todayLunarDay);
    dropFromElement(lhaTodayBtn, 0.32);
  });
}

initSanctuaryNejang();

// ============================================================================
// 03 / BOOKING — 4-STEP RESERVATION, CALENDAR, INTAKE & REQUEST / STRIPE FLOW
// ============================================================================
function initBookingFlow(){
  const bookingFlow = document.querySelector('#booking-flow');
  if(!bookingFlow) return;

  const SESSION_META = {
    ongoing:   { id: 'ongoing',   title: 'Breath & Movement',                 duration: '75 min', durationMin: 75, price: '$165 CAD', priceNum: 165 },
    initial:   { id: 'initial',   title: 'Vocal Resonance & Settling',        duration: '60 min', durationMin: 60, price: '$140 CAD', priceNum: 140 },
    immersion: { id: 'immersion', title: 'Warm Compress & Deep Restoration',  duration: '90 min', durationMin: 90, price: '$195 CAD', priceNum: 195 }
  };

  const MODE_META = {
    online:    { id: 'online',    label: 'Online',    note: 'Standing private room link (plus simple instructions if preparing a warm herbal compress at home) is shared upon confirmation.' },
    in_person: { id: 'in_person', label: 'In-person', note: 'Exact studio address and arrival notes (with warm herbal oil compresses prepared for you) are shared upon confirmation.' }
  };

  let selectedMode = 'online';
  let selectedSession = 'ongoing';
  let selectedCadence = 'single'; // 'single' | 'weekly' | 'biweekly'
  let selectedSeriesCount = 4;
  let seriesOverrides = {};
  let seriesPreview = null;
  let isLoadingSeriesPreview = false;
  let seriesPreviewAbortCtrl = null;
  let returningClientPrefill = null;
  let lastBookedRebookContext = null;
  let currentStep = 1;
  let selectedDateYmd = null;
  let selectedSlotUtc = null;
  let activeHold = null;
  let isBookingConfirmed = false;
  let confirmedManageToken = '';
  let confirmedRefCode = '';
  let holdCountdownTimer = 0;
  let configPromise = null;

  const rowSummary = document.querySelector('#booking-row-summary');
  const rowPriceFlow = document.querySelector('#booking-price-flow');
  const durationFlow = document.querySelector('#booking-duration-flow');
  const privacyNote = document.querySelector('#mode-privacy-note');
  const toStep2Btn = document.querySelector('#to-step-2-btn');
  const toStep3Btn = document.querySelector('#to-step-3-btn');
  const cadenceSelectorEl = document.querySelector('#cadence-selector');
  const seriesCountSelectorEl = document.querySelector('#series-count-selector');
  const cadenceTotalSummaryEl = document.querySelector('#cadence-total-summary');
  const calSeriesLegendEl = document.querySelector('#cal-series-legend');
  const seriesPreviewPanelEl = document.querySelector('#series-preview-panel');
  const seriesPreviewHeadingEl = document.querySelector('#series-preview-heading');
  const seriesPreviewListEl = document.querySelector('#series-preview-list');
  const bookingCalSheet = document.querySelector('#booking-cal-sheet');
  const calPrevBtn = document.querySelector('#cal-prev-btn');
  const calNextBtn = document.querySelector('#cal-next-btn');
  const calMonthLabel = document.querySelector('#cal-month-label');
  const calDaysGrid = document.querySelector('#cal-days-grid');
  const slotDateHeading = document.querySelector('#slot-date-heading');
  const slotListEl = document.querySelector('#slot-list');
  const slotRecoveryEl = document.querySelector('#slot-recovery');
  const tzCaption = document.querySelector('#tz-caption');
  const step2Status = document.querySelector('#step2-status');
  const intakeRibbon = document.querySelector('#intake-selection-ribbon');
  const paymentRibbon = document.querySelector('#payment-selection-ribbon');
  const holdCountdownBar = document.querySelector('#hold-countdown-bar');
  const holdCountdownActive = document.querySelector('#hold-countdown-active');
  const holdCountdownTimerEl = document.querySelector('#hold-countdown-timer');
  const holdCountdownExpired = document.querySelector('#hold-countdown-expired');
  const holdReleaseReselectBtn = document.querySelector('#hold-release-reselect-btn');
  const holdExpiredReselectBtn = document.querySelector('#hold-expired-reselect-btn');
  const intakeForm = document.querySelector('#intake-form');
  const intakeNameEl = document.querySelector('#intake-name');
  const intakeEmailEl = document.querySelector('#intake-email');
  const intakePhoneEl = document.querySelector('#intake-phone');
  const intakeIntentionEl = document.querySelector('#intake-intention');
  const intakeIntentionLabel = document.querySelector('#intake-intention-label');
  const intakeCareNotesEl = document.querySelector('#intake-care-notes');
  const screeningBreathGroup = document.querySelector('#screening-breath-group');
  const screeningCompressGroup = document.querySelector('#screening-compress-group');
  const intakePolicyEl = document.querySelector('#intake-policy');
  const intakeSignatureEl = document.querySelector('#intake-signature');
  const intakeDraftBar = document.querySelector('#intake-draft-bar');
  const intakeDraftStatus = document.querySelector('#intake-draft-status');
  const intakeClearDraftBtn = document.querySelector('#intake-clear-draft-btn');
  const intakeStatus = document.querySelector('#intake-status');
  const intakeErrorEls = new Map([
    [intakeNameEl, document.querySelector('#intake-name-error')],
    [intakeEmailEl, document.querySelector('#intake-email-error')],
    [intakeIntentionEl, document.querySelector('#intake-intention-error')],
    [intakePolicyEl, document.querySelector('#intake-policy-error')],
    [intakeSignatureEl, document.querySelector('#intake-signature-error')]
  ]);
  const openWaitlistBtn = document.querySelector('#open-waitlist-1to1-btn');
  const waitlistPanel = document.querySelector('#waitlist-1to1-panel');
  const waitlistCloseBtn = document.querySelector('#waitlist-1to1-close');
  const waitlistForm = document.querySelector('#waitlist-1to1-form');
  const waitlistContextEl = document.querySelector('#waitlist-1to1-context');
  const waitlistNameEl = document.querySelector('#waitlist-1to1-name');
  const waitlistEmailEl = document.querySelector('#waitlist-1to1-email');
  const waitlistPhoneEl = document.querySelector('#waitlist-1to1-phone');
  const waitlistNotesEl = document.querySelector('#waitlist-1to1-notes');
  const waitlistTimeBar = document.querySelector('#waitlist-1to1-time');
  const waitlistSubmitBtn = document.querySelector('#waitlist-1to1-submit');
  const waitlistStatusEl = document.querySelector('#waitlist-1to1-status');
  const horizonNoteEl = document.querySelector('#booking-horizon-note');
  const confirmedPrepCard = document.querySelector('#confirmed-prep-card');
  let selectedWaitlistTime = 'flexible';
  let isSubmittingIntake = false;
  const stripeShell = document.querySelector('#stripe-element-shell');
  const sandboxShell = document.querySelector('#sandbox-payment-shell');
  const paymentMethodBar = document.querySelector('#payment-method-bar');
  const confirmPaymentBtn = document.querySelector('#confirm-payment-btn');
  let selectedPayMethod = 'stripe';
  const paymentStatus = document.querySelector('#payment-status');
  const checkoutWrap = document.querySelector('#payment-checkout-wrap');
  const confirmedWrap = document.querySelector('#booking-confirmed-wrap');
  const receiptGrid = document.querySelector('#confirmed-receipt-grid');
  const icsLink = document.querySelector('#confirmed-ics-link');
  const icsSep = document.querySelector('#confirmed-ics-sep');
  const manageLinkEl = document.querySelector('#confirmed-manage-link');

  let stripePublishableKey = null;
  let stripeInstance = null;
  let stripeElements = null;
  let stripePaymentElement = null;
  const step4Label = document.querySelector('#step-4-label');
  const submitIntakeBtn = document.querySelector('#submit-intake-btn');

  function loadSiteConfigOnce(){
    if(configPromise) return configPromise;
    configPromise = fetch('/api/config')
      .then(r => r.ok ? r.json() : null)
      .then(cfg => {
        if(cfg?.payment?.stripePublishableKey){
          stripePublishableKey = cfg.payment.stripePublishableKey;
          if(step4Label) step4Label.textContent = 'Payment';
          if(submitIntakeBtn) submitIntakeBtn.innerHTML = 'Hold time &amp; continue to payment <span aria-hidden="true">→</span>';
          if(confirmPaymentBtn) confirmPaymentBtn.textContent = 'Pay & confirm session';
        }
        if(Array.isArray(cfg?.sessions)){
          cfg.sessions.forEach(s => {
            if(s?.id && s?.prep) SESSION_PREP_CLIENT[s.id] = s.prep;
          });
        }
        if(cfg?.schedule?.horizonDays && horizonNoteEl){
          horizonNoteEl.textContent = `Bookings open up to ${cfg.schedule.horizonDays} days ahead.`;
        }
        window.__meniscusMatrixLive = cfg?.matrix?.mode === 'matrix_live';
        return cfg;
      })
      .catch(() => null);
    return configPromise;
  }
  lazyLoadBookingConfig = loadSiteConfigOnce;

  async function ensureStripeJsLoaded(){
    if(window.Stripe) return window.Stripe;
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://js.stripe.com/v3/';
      s.onload = () => resolve(window.Stripe);
      s.onerror = () => reject(new Error('Failed to load Stripe.js'));
      document.head.appendChild(s);
    });
  }

  function syncPayMethodView(stripeReady){
    if(paymentMethodBar) paymentMethodBar.hidden = !stripeReady;
    const useStripe = stripeReady && selectedPayMethod === 'stripe';
    if(stripeShell) stripeShell.hidden = !useStripe;
    if(sandboxShell) sandboxShell.hidden = useStripe;
    if(confirmPaymentBtn){
      confirmPaymentBtn.textContent = useStripe ? 'Pay & confirm session' : 'Request this time';
    }
  }

  initRadioGroup(paymentMethodBar, btn => {
    selectedPayMethod = btn.dataset.payMethod || 'stripe';
    syncPayMethodView(Boolean(activeHold?.paymentMode === 'stripe' && stripePublishableKey && stripePaymentElement));
    dropFromElement(btn, 0.35);
  });

  async function mountStripeElementIfReady(){
    await loadSiteConfigOnce();
    selectedPayMethod = 'stripe';
    const stripeRadio = paymentMethodBar?.querySelector('[data-pay-method="stripe"]');
    syncRadioGroup(paymentMethodBar, stripeRadio);
    if(activeHold?.paymentMode === 'stripe' && stripePublishableKey && activeHold?.clientSecret){
      try {
        const StripeCtor = await ensureStripeJsLoaded();
        if(!stripeInstance) stripeInstance = StripeCtor(stripePublishableKey);
        stripeElements = stripeInstance.elements({
          clientSecret: activeHold.clientSecret,
          appearance: {
            theme: 'flat',
            variables: {
              fontFamily: 'Hanken Grotesk, -apple-system, sans-serif',
              colorPrimary: '#1f6da8',
              colorBackground: '#f8fafc',
              colorText: '#141d26',
              borderRadius: '0px'
            }
          }
        });
        if(stripePaymentElement) stripePaymentElement.unmount();
        stripePaymentElement = stripeElements.create('payment');
        stripePaymentElement.mount('#stripe-payment-element');
        syncPayMethodView(true);
        return;
      } catch (err) {
        console.warn('Stripe Element fallback:', err);
      }
    }
    syncPayMethodView(false);
  }

  const clientTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Toronto';
  if(tzCaption) tzCaption.textContent = `Times shown in ${clientTz}`;

  function syncIntentionPrompt(){
    const needsCompressHint = selectedSession === 'immersion' || selectedMode === 'in_person';
    if(intakeIntentionLabel){
      intakeIntentionLabel.innerHTML = needsCompressHint
        ? 'Intention &amp; Care Notes <span class="optional-tag">(required · min 4 chars · note any warm-oil / spice sensitivities)</span>'
        : 'Intention &amp; Care Notes <span class="optional-tag">(required · min 4 chars)</span>';
    }
    if(intakeIntentionEl){
      intakeIntentionEl.placeholder = needsCompressHint
        ? 'Share what is asking for care in your body or breath, plus any sensitivities (nutmeg, cumin, sesame) or pacing notes...'
        : 'Share what is asking for care in your body or breath, plus any pacing or accessibility notes...';
    }
    if(screeningBreathGroup){
      screeningBreathGroup.hidden = selectedSession !== 'ongoing';
    }
    if(screeningCompressGroup){
      screeningCompressGroup.hidden = !needsCompressHint;
    }
    if(waitlistContextEl){
      const s = SESSION_META[selectedSession] || SESSION_META.ongoing;
      const m = MODE_META[selectedMode] || MODE_META.online;
      waitlistContextEl.textContent = `Join the 1:1 waitlist for ${s.title} (${m.label}). If an opening or cancellation matches, expect a personal note from hello@meniscus.space.`;
    }
  }

  function getIntakeDraftKey(sessionId = selectedSession){
    return `meniscus.intake.draft.${sessionId || 'ongoing'}`;
  }

  function saveIntakeDraft(){
    try {
      const focusTags = [...document.querySelectorAll('#intake-humor-bar [data-intake-tag].is-selected')]
        .map(b => b.dataset.intakeTag);
      const screeningFlags = [...document.querySelectorAll('#intake-screening-group input[data-screen-flag]:checked')]
        .map(cb => cb.dataset.screenFlag);
      const draft = {
        name: intakeNameEl?.value || '',
        email: intakeEmailEl?.value || '',
        phone: intakePhoneEl?.value || '',
        intention: intakeIntentionEl?.value || '',
        careNotes: intakeCareNotesEl?.value || '',
        signature: intakeSignatureEl?.value || '',
        agreedPolicy: Boolean(intakePolicyEl?.checked),
        focusTags,
        screeningFlags,
        savedAt: Date.now()
      };
      const hasContent = Boolean(
        draft.name.trim() ||
        draft.email.trim() ||
        draft.phone.trim() ||
        draft.intention.trim() ||
        draft.careNotes.trim() ||
        draft.signature.trim() ||
        draft.focusTags.length ||
        draft.screeningFlags.length
      );
      if(!hasContent){
        sessionStorage.removeItem(getIntakeDraftKey());
        if(intakeDraftBar) intakeDraftBar.hidden = true;
        return;
      }
      sessionStorage.setItem(getIntakeDraftKey(), JSON.stringify(draft));
      if(intakeDraftBar) intakeDraftBar.hidden = false;
      if(intakeDraftStatus) intakeDraftStatus.textContent = 'Draft saved locally in this tab.';
    } catch {}
  }

  function clearIntakeDraft(sessionId = selectedSession, { resetFields = false } = {}){
    try { sessionStorage.removeItem(getIntakeDraftKey(sessionId)); } catch {}
    if(intakeDraftBar) intakeDraftBar.hidden = true;
    if(intakeDraftStatus) intakeDraftStatus.textContent = '';
    if(resetFields){
      if(intakeNameEl) intakeNameEl.value = '';
      if(intakeEmailEl) intakeEmailEl.value = '';
      if(intakePhoneEl) intakePhoneEl.value = '';
      if(intakeIntentionEl) intakeIntentionEl.value = '';
      if(intakeCareNotesEl) intakeCareNotesEl.value = '';
      if(intakeSignatureEl) intakeSignatureEl.value = '';
      if(intakePolicyEl) intakePolicyEl.checked = false;
      document.querySelectorAll('#intake-humor-bar [data-intake-tag]').forEach(b => {
        b.classList.remove('is-selected');
        b.setAttribute('aria-pressed', 'false');
      });
      document.querySelectorAll('#intake-screening-group input[data-screen-flag]').forEach(cb => {
        cb.checked = false;
      });
    }
  }

  function restoreIntakeDraft(sessionId = selectedSession){
    try {
      const raw = sessionStorage.getItem(getIntakeDraftKey(sessionId));
      if(!raw){
        if(intakeDraftBar) intakeDraftBar.hidden = true;
        return;
      }
      const draft = JSON.parse(raw);
      if(!draft || typeof draft !== 'object') return;
      if(intakeNameEl && typeof draft.name === 'string') intakeNameEl.value = draft.name;
      if(intakeEmailEl && typeof draft.email === 'string') intakeEmailEl.value = draft.email;
      if(intakePhoneEl && typeof draft.phone === 'string') intakePhoneEl.value = draft.phone;
      if(intakeIntentionEl && typeof draft.intention === 'string') intakeIntentionEl.value = draft.intention;
      if(intakeCareNotesEl && typeof draft.careNotes === 'string') intakeCareNotesEl.value = draft.careNotes;
      if(intakeSignatureEl && typeof draft.signature === 'string') intakeSignatureEl.value = draft.signature;
      if(intakePolicyEl) intakePolicyEl.checked = Boolean(draft.agreedPolicy);
      const tagSet = new Set(Array.isArray(draft.focusTags) ? draft.focusTags : []);
      document.querySelectorAll('#intake-humor-bar [data-intake-tag]').forEach(b => {
        const active = tagSet.has(b.dataset.intakeTag);
        b.classList.toggle('is-selected', active);
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      const flagSet = new Set(Array.isArray(draft.screeningFlags) ? draft.screeningFlags : []);
      document.querySelectorAll('#intake-screening-group input[data-screen-flag]').forEach(cb => {
        cb.checked = flagSet.has(cb.dataset.screenFlag);
      });
      const sTitle = (SESSION_META[sessionId] || SESSION_META.ongoing).title;
      if(intakeDraftBar) intakeDraftBar.hidden = false;
      if(intakeDraftStatus) intakeDraftStatus.textContent = `Draft restored for ${sTitle}.`;
    } catch {}
  }

  function openWaitlistPanel(){
    if(!waitlistPanel) return;
    waitlistPanel.hidden = false;
    if(waitlistNameEl && !waitlistNameEl.value && intakeNameEl?.value) waitlistNameEl.value = intakeNameEl.value;
    if(waitlistEmailEl && !waitlistEmailEl.value && intakeEmailEl?.value) waitlistEmailEl.value = intakeEmailEl.value;
    if(waitlistPhoneEl && !waitlistPhoneEl.value && intakePhoneEl?.value) waitlistPhoneEl.value = intakePhoneEl.value;
    if(waitlistStatusEl){
      waitlistStatusEl.textContent = '';
      waitlistStatusEl.classList.remove('is-error');
    }
    syncIntentionPrompt();
    waitlistNameEl?.focus?.({ preventScroll: true });
  }

  openWaitlistBtn?.addEventListener('click', () => {
    if(waitlistPanel?.hidden) openWaitlistPanel();
    else if(waitlistPanel) waitlistPanel.hidden = true;
    dropFromElement(openWaitlistBtn, 0.32);
  });

  waitlistCloseBtn?.addEventListener('click', () => {
    if(waitlistPanel) waitlistPanel.hidden = true;
    dropFromElement(waitlistCloseBtn, 0.25);
  });

  document.querySelectorAll('#waitlist-1to1-days [data-wl-day]').forEach(btn => {
    btn.addEventListener('click', () => {
      const pressed = btn.classList.toggle('is-selected');
      btn.setAttribute('aria-pressed', pressed ? 'true' : 'false');
      dropFromElement(btn, 0.28);
    });
  });

  initRadioGroup(waitlistTimeBar, btn => {
    selectedWaitlistTime = btn.dataset.wlTime || 'flexible';
    dropFromElement(btn, 0.28);
  });

  waitlistForm?.addEventListener('submit', async event => {
    event.preventDefault();
    const clientName = waitlistNameEl?.value.trim() || '';
    const clientEmail = waitlistEmailEl?.value.trim() || '';
    const clientPhone = waitlistPhoneEl?.value.trim() || '';
    const notes = waitlistNotesEl?.value.trim() || '';
    const preferredDays = [...document.querySelectorAll('#waitlist-1to1-days [data-wl-day].is-selected')]
      .map(b => b.dataset.wlDay);

    clearFieldError(waitlistNameEl);
    clearFieldError(waitlistEmailEl);

    if(clientName.length < 2){
      setFieldError(waitlistNameEl, 'waitlist-1to1-status');
      if(waitlistStatusEl){
        waitlistStatusEl.classList.add('is-error');
        waitlistStatusEl.textContent = 'Please share your name (at least 2 characters).';
      }
      waitlistNameEl?.focus();
      return;
    }
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail)){
      setFieldError(waitlistEmailEl, 'waitlist-1to1-status');
      if(waitlistStatusEl){
        waitlistStatusEl.classList.add('is-error');
        waitlistStatusEl.textContent = 'Please enter a valid email address.';
      }
      waitlistEmailEl?.focus();
      return;
    }

    if(waitlistSubmitBtn) waitlistSubmitBtn.disabled = true;
    if(waitlistStatusEl){
      waitlistStatusEl.classList.remove('is-error');
      waitlistStatusEl.textContent = 'Saving waitlist request...';
    }
    try {
      const calState = bookingCalendar.getState();
      const res = await fetch('/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: selectedSession,
          mode: selectedMode,
          clientName,
          clientEmail,
          clientPhone,
          preferredDays,
          preferredTime: selectedWaitlistTime,
          dateWindow: formatCalendarMonthLabel(calState.monthDate),
          notes
        })
      });
      const data = await res.json().catch(() => ({}));
      if(!res.ok){
        if(waitlistStatusEl){
          waitlistStatusEl.classList.add('is-error');
          waitlistStatusEl.textContent = data.error || 'Could not save waitlist request.';
        }
        return;
      }
      if(waitlistStatusEl){
        waitlistStatusEl.classList.remove('is-error');
        waitlistStatusEl.textContent = `Saved — we’ll reach out to ${clientEmail} if a ${data.sessionTitle || '1:1'} opening aligns.`;
      }
      if(waitlistNotesEl) waitlistNotesEl.value = '';
      dropFromElement(waitlistSubmitBtn || waitlistForm, 0.52);
    } catch {
      if(waitlistStatusEl){
        waitlistStatusEl.classList.add('is-error');
        waitlistStatusEl.textContent = 'Could not reach booking service — please email hello@meniscus.space.';
      }
    } finally {
      if(waitlistSubmitBtn) waitlistSubmitBtn.disabled = false;
    }
  });

  function syncHeaderSummary(){
    const s = SESSION_META[selectedSession] || SESSION_META.initial;
    const m = MODE_META[selectedMode] || MODE_META.online;
    const count = selectedCadence === 'single' ? 1 : selectedSeriesCount;
    const totalPrice = s.priceNum * count;
    const cadenceSuffix = selectedCadence === 'single' ? '' : ` · ${count}× ${selectedCadence === 'weekly' ? 'Weekly' : 'Biweekly'}`;
    if(rowSummary) rowSummary.textContent = `${s.title} · ${m.label} (${s.duration})${cadenceSuffix}`;
    updateNumberFlow(rowPriceFlow, totalPrice, { prefix: '$', suffix: ' CAD' });
    updateNumberFlow(durationFlow, s.durationMin, { suffix: 'm session' });
    if(privacyNote) privacyNote.textContent = m.note;
    syncRecurrenceSummary();
    syncIntentionPrompt();
  }

  function syncRecurrenceSummary(){
    const s = SESSION_META[selectedSession] || SESSION_META.ongoing;
    const isRecurring = selectedCadence !== 'single';
    const count = isRecurring ? selectedSeriesCount : 1;
    const totalPrice = s.priceNum * count;
    if(cadenceTotalSummaryEl){
      cadenceTotalSummaryEl.textContent = `$${totalPrice} CAD · ${count} × ${s.durationMin} min`;
    }
    if(seriesCountSelectorEl){
      seriesCountSelectorEl.classList.toggle('is-inactive', !isRecurring);
      seriesCountSelectorEl.querySelectorAll('[data-series-count]').forEach(btn => {
        btn.disabled = !isRecurring;
      });
    }
    if(toStep3Btn){
      toStep3Btn.innerHTML = isRecurring
        ? `Continue to intake (${count} sessions) <span aria-hidden="true">→</span>`
        : `Continue to intake <span aria-hidden="true">→</span>`;
    }
  }

  function formatShortOccDateTime(isoUtc){
    const dt = new Date(isoUtc);
    const datePart = dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    const timePart = dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    return `${datePart} · ${timePart}`;
  }

  function updateCalendarSeriesHighlights(){
    if(selectedCadence === 'single' || !seriesPreview?.occurrences?.length){
      bookingCalendar.setHighlightedDates([]);
      if(calSeriesLegendEl){
        calSeriesLegendEl.hidden = true;
        calSeriesLegendEl.textContent = '';
      }
      return;
    }
    const ymds = seriesPreview.occurrences.map(o => o.ymd).filter(Boolean);
    bookingCalendar.setHighlightedDates(ymds);

    if(calSeriesLegendEl){
      const calState = bookingCalendar.getState();
      const visibleMonthStr = getCalendarMonthStr(calState.monthDate);
      const laterDates = seriesPreview.occurrences
        .filter(o => o.ymd && o.ymd.slice(0, 7) > visibleMonthStr)
        .map(o => formatShortYmdLabel(o.ymd));
      const cadenceWord = selectedCadence === 'weekly' ? 'weekly' : 'biweekly';
      const detail = laterDates.length > 0
        ? `Selected ${cadenceWord} (continues ${laterDates.join(' & ')})`
        : `Selected ${cadenceWord} · ${seriesPreview.count} sessions`;
      calSeriesLegendEl.hidden = false;
      calSeriesLegendEl.innerHTML = `<span class="cal-series-dot" aria-hidden="true"></span><span>${detail}</span>`;
    }
  }

  function renderSeriesPreview(){
    if(!seriesPreviewPanelEl || !seriesPreviewListEl) return;
    if(selectedCadence === 'single' || !selectedSlotUtc){
      seriesPreviewPanelEl.hidden = true;
      seriesPreviewListEl.innerHTML = '';
      updateCalendarSeriesHighlights();
      return;
    }

    seriesPreviewPanelEl.hidden = false;
    const s = SESSION_META[selectedSession] || SESSION_META.ongoing;
    if(seriesPreviewHeadingEl){
      seriesPreviewHeadingEl.textContent = `Series Preview (${selectedSeriesCount} sessions)`;
    }

    if(isLoadingSeriesPreview){
      seriesPreviewListEl.innerHTML = `<li class="series-preview-row"><span class="series-occ-meta">Checking ${selectedSeriesCount} recurring dates...</span></li>`;
      return;
    }

    if(!seriesPreview || !Array.isArray(seriesPreview.occurrences)){
      seriesPreviewListEl.innerHTML = `<li class="series-preview-row is-conflict"><span class="series-occ-label">Could not validate recurring dates right now.</span></li>`;
      return;
    }

    seriesPreviewListEl.innerHTML = seriesPreview.occurrences.map(occ => {
      const label = `${occ.seriesIndex}. ${formatShortOccDateTime(occ.startUtc)}`;
      if(occ.status === 'conflict'){
        const swapAction = occ.suggestedSlot
          ? `<button type="button" class="series-swap-btn" data-swap-index="${occ.index}" data-swap-utc="${occ.suggestedSlot.startUtc}">swap to ${formatShortOccDateTime(occ.suggestedSlot.startUtc)}</button>`
          : `<span class="series-occ-meta">${occ.reason || 'Unavailable'}</span>`;
        return `
          <li class="series-preview-row is-conflict" data-occ-index="${occ.index}">
            <span class="series-occ-label">${label} — Conflict</span>
            ${swapAction}
          </li>
        `;
      }
      const badge = occ.status === 'swapped'
        ? `<span class="series-occ-meta is-swapped">Swapped</span>`
        : `<span class="series-occ-meta">${s.durationMin} min</span>`;
      return `
        <li class="series-preview-row" data-occ-index="${occ.index}">
          <span class="series-occ-label">${label}</span>
          ${badge}
        </li>
      `;
    }).join('');

    seriesPreviewListEl.querySelectorAll('[data-swap-index]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.swapIndex);
        const swapUtc = btn.dataset.swapUtc;
        if(!Number.isInteger(idx) || !swapUtc) return;
        seriesOverrides[idx] = swapUtc;
        dropFromElement(btn, 0.34);
        requestSeriesPreview();
      });
    });

    updateCalendarSeriesHighlights();
  }

  async function requestSeriesPreview(){
    seriesPreviewAbortCtrl?.abort();
    seriesPreviewAbortCtrl = null;

    if(selectedCadence === 'single' || !selectedSlotUtc){
      seriesPreview = null;
      isLoadingSeriesPreview = false;
      renderSeriesPreview();
      syncBookingStepState();
      return;
    }

    seriesPreviewAbortCtrl = new AbortController();
    isLoadingSeriesPreview = true;
    renderSeriesPreview();
    syncBookingStepState();

    try {
      const res = await fetch('/api/availability/series-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: selectedSession,
          mode: selectedMode,
          startUtc: selectedSlotUtc,
          cadence: selectedCadence,
          count: selectedSeriesCount,
          overrides: seriesOverrides
        }),
        signal: seriesPreviewAbortCtrl.signal
      });
      const data = await res.json().catch(() => null);
      if(!res.ok || !data?.ok){
        seriesPreview = null;
        if(step2Status){
          step2Status.classList.add('is-error');
          step2Status.textContent = data?.error || 'Could not preview recurring series.';
        }
      } else {
        seriesPreview = data;
        if(step2Status){
          step2Status.classList.toggle('is-error', Boolean(data.hasConflicts));
          step2Status.textContent = data.hasConflicts
            ? 'One or more dates have a conflict — use the inline swap link or choose another start time.'
            : '';
        }
      }
    } catch (err) {
      if(err?.name === 'AbortError') return;
      seriesPreview = null;
    } finally {
      isLoadingSeriesPreview = false;
      renderSeriesPreview();
      syncBookingStepState();
    }
  }

  function formatRibbonText(){
    const s = SESSION_META[selectedSession] || SESSION_META.initial;
    const m = MODE_META[selectedMode] || MODE_META.online;
    if(!selectedSlotUtc) return `${s.title} · ${m.label} · ${s.price}`;
    if(selectedCadence !== 'single' && seriesPreview?.occurrences?.length > 1){
      const cadenceLabel = selectedCadence === 'weekly' ? 'Weekly' : 'Biweekly';
      const firstLabel = formatShortOccDateTime(seriesPreview.occurrences[0].startUtc);
      return `${s.title} (${m.label}) · ${seriesPreview.count} ${cadenceLabel} sessions starting ${firstLabel} · ${seriesPreview.totalPriceFormatted}`;
    }
    const dt = new Date(selectedSlotUtc);
    const dateFmt = dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    const timeFmt = dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    return `${s.title} (${m.label}) · ${dateFmt} at ${timeFmt} · ${s.price}`;
  }

  function stopHoldCountdown(){
    clearInterval(holdCountdownTimer);
    holdCountdownTimer = 0;
    if(holdCountdownBar){
      holdCountdownBar.hidden = true;
      holdCountdownBar.classList.remove('is-expired');
    }
    if(holdCountdownActive) holdCountdownActive.hidden = false;
    if(holdCountdownExpired) holdCountdownExpired.hidden = true;
    if(holdReleaseReselectBtn) holdReleaseReselectBtn.hidden = false;
    if(holdExpiredReselectBtn) holdExpiredReselectBtn.hidden = true;
  }

  function startHoldCountdown(expiresAtIso){
    stopHoldCountdown();
    if(!expiresAtIso || !holdCountdownBar || !holdCountdownTimerEl) return;
    const expiresMs = Date.parse(expiresAtIso);
    if(Number.isNaN(expiresMs)) return;
    holdCountdownBar.hidden = false;

    const tick = () => {
      const leftSec = Math.max(0, Math.ceil((expiresMs - Date.now()) / 1000));
      if(leftSec <= 0){
        clearInterval(holdCountdownTimer);
        holdCountdownTimer = 0;
        holdCountdownBar.classList.add('is-expired');
        if(holdCountdownActive) holdCountdownActive.hidden = true;
        if(holdCountdownExpired) holdCountdownExpired.hidden = false;
        if(holdReleaseReselectBtn) holdReleaseReselectBtn.hidden = true;
        if(holdExpiredReselectBtn) holdExpiredReselectBtn.hidden = false;
        if(confirmPaymentBtn) confirmPaymentBtn.disabled = true;
        clearAvailabilityCache();
        return;
      }
      const m = String(Math.floor(leftSec / 60)).padStart(2, '0');
      const s = String(leftSec % 60).padStart(2, '0');
      holdCountdownTimerEl.textContent = `${m}:${s}`;
    };
    tick();
    holdCountdownTimer = setInterval(tick, 1000);
  }

  function releaseActiveHold(){
    stopHoldCountdown();
    if(!activeHold?.bookingId || !activeHold?.manageToken){
      activeHold = null;
      return Promise.resolve();
    }
    const { bookingId, manageToken } = activeHold;
    activeHold = null;
    clearAvailabilityCache();
    return fetch('/api/bookings/release', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookingId, manageToken }),
      keepalive: true
    }).catch(() => {});
  }

  function getBookingStepEligibility(){
    const hasSessionAndMode = Boolean(SESSION_META[selectedSession] && MODE_META[selectedMode]);
    const hasValidSeries =
      selectedCadence === 'single' ||
      Boolean(seriesPreview?.allAvailable && !isLoadingSeriesPreview);
    const hasValidSlot = hasSessionAndMode && Boolean(selectedSlotUtc) && hasValidSeries;
    const hasHoldOrConfirmed = (hasValidSlot && Boolean(activeHold)) || isBookingConfirmed;
    return {
      1: true,
      2: hasSessionAndMode,
      3: hasValidSlot,
      4: hasHoldOrConfirmed
    };
  }

  function syncBookingStepState(){
    const eligible = getBookingStepEligibility();
    [1, 2, 3, 4].forEach(n => {
      const li = document.querySelector(`[data-step-item="${n}"]`);
      const btn = li?.querySelector('.step-btn');
      if(!btn) return;
      if(eligible[n]){
        btn.removeAttribute('disabled');
      } else {
        btn.setAttribute('disabled', '');
      }
    });
    if(toStep3Btn){
      toStep3Btn.disabled = !eligible[3];
    }
  }

  const bookingCalendar = createAvailabilityCalendarController({
    calSheetEl: bookingCalSheet,
    prevBtn: calPrevBtn,
    nextBtn: calNextBtn,
    monthLabelEl: calMonthLabel,
    daysGridEl: calDaysGrid,
    slotHeadingEl: slotDateHeading,
    slotListEl,
    recoveryEl: slotRecoveryEl,
    statusEl: step2Status,
    tzCaptionEl: tzCaption,
    dateDatasetKey: 'calYmd',
    dateAttrName: 'data-cal-ymd',
    slotDatasetKey: 'slotUtc',
    slotAttrName: 'data-slot-utc',
    useCache: true,
    enableAlternateMode: true,
    enableWaitlist: true,
    loadingStatusText: 'Checking openings...',
    getRequestParams: () => ({
      session: selectedSession,
      mode: selectedMode
    }),
    onSelectionChange: ({ dateYmd, slotUtc }) => {
      const slotChanged = slotUtc !== selectedSlotUtc;
      selectedDateYmd = dateYmd;
      selectedSlotUtc = slotUtc;
      if(slotChanged){
        seriesOverrides = {};
        if(selectedCadence !== 'single'){
          requestSeriesPreview();
        } else {
          seriesPreview = null;
          renderSeriesPreview();
        }
      } else if(selectedCadence !== 'single' && seriesPreview){
        updateCalendarSeriesHighlights();
      }
      syncBookingStepState();
    },
    onSwitchMode: (nextMode, targetYmd) => {
      if(!MODE_META[nextMode]) return;
      selectedMode = nextMode;
      const matchRadio = document.querySelector(`.mode-selector [data-select-mode="${nextMode}"]`);
      syncRadioGroup(document.querySelector('.mode-selector'), matchRadio);
      isBookingConfirmed = false;
      if(activeHold) releaseActiveHold();
      syncHeaderSummary();
      syncBookingStepState();
      if(targetYmd){
        bookingCalendar.jumpToDate(targetYmd);
      } else {
        bookingCalendar.resetSelection();
        bookingCalendar.loadMonth();
      }
    },
    onOpenWaitlist: () => openWaitlistPanel(),
    onDrop: (el, strength) => dropFromElement(el, strength)
  });

  async function goToStep(stepNum, { moveFocus = false, allowRedirectConfirm = false } = {}){
    const eligible = getBookingStepEligibility();
    if(stepNum === 2 && !eligible[2]) return false;
    if(stepNum === 3 && !eligible[3]) return false;
    if(stepNum === 4 && !eligible[4] && !allowRedirectConfirm) return false;
    const leavingCheckout = currentStep === 4 && stepNum < 4 && checkoutWrap && !checkoutWrap.hidden && activeHold;
    if(leavingCheckout){
      await releaseActiveHold();
    }
    if(currentStep === 2 && stepNum !== 2){
      bookingCalendar.abort();
    }
    const prevStep = currentStep;
    const goingForward = stepNum >= prevStep;
    currentStep = stepNum;
    const progressFill = document.querySelector('#booking-progress-fill');
    if(progressFill){
      progressFill.style.transform = `scaleX(${(stepNum / 4).toFixed(3)})`;
    }
    [1, 2, 3, 4].forEach(n => {
      const pane = document.querySelector(`#bstep-${n}`);
      if(pane){
        pane.hidden = (n !== stepNum);
        pane.classList?.remove?.('is-entering-forward', 'is-entering-back');
        if(n === stepNum && prevStep !== stepNum && !reduced.matches){
          void pane.offsetWidth;
          pane.classList?.add?.(goingForward ? 'is-entering-forward' : 'is-entering-back');
        }
      }
      const li = document.querySelector(`[data-step-item="${n}"]`);
      const btn = li?.querySelector('.step-btn');
      if(li){
        li.classList.toggle('is-current', n === stepNum);
        li.classList.toggle('is-complete', n < stepNum);
      }
      if(btn){
        if(n === stepNum) btn.setAttribute('aria-current', 'step');
        else btn.removeAttribute('aria-current');
      }
    });
    syncBookingStepState();

    if(stepNum === 2){
      syncRecurrenceSummary();
      bookingCalendar.loadMonth();
    } else if(stepNum === 3){
      if(intakeRibbon) intakeRibbon.textContent = formatRibbonText();
      syncIntentionPrompt();
      if(returningClientPrefill){
        if(intakeNameEl) intakeNameEl.value = returningClientPrefill.name || '';
        if(intakeEmailEl) intakeEmailEl.value = returningClientPrefill.email || '';
        if(intakePhoneEl) intakePhoneEl.value = returningClientPrefill.phone || '';
        if(intakePolicyEl) intakePolicyEl.checked = false;
        if(intakeSignatureEl) intakeSignatureEl.value = '';
        if(intakeDraftBar) intakeDraftBar.hidden = false;
        if(intakeDraftStatus) intakeDraftStatus.textContent = 'Returning client contact details prefilled — please confirm policy and sign consent below.';
      } else {
        restoreIntakeDraft(selectedSession);
      }
    } else if(stepNum === 4){
      if(paymentRibbon) paymentRibbon.textContent = formatRibbonText();
      if(checkoutWrap) checkoutWrap.hidden = false;
      if(confirmedWrap) confirmedWrap.hidden = true;
      if(confirmPaymentBtn) confirmPaymentBtn.disabled = false;
      if(activeHold?.holdExpiresAt) startHoldCountdown(activeHold.holdExpiresAt);
      mountStripeElementIfReady();
    }

    if(moveFocus){
      const pane = document.querySelector(`#bstep-${stepNum}`);
      requestAnimationFrame(() => pane?.focus({ preventScroll: true }));
    }
    return true;
  }

  async function releaseHoldAndReselectTime(){
    await releaseActiveHold();
    isBookingConfirmed = false;
    bookingCalendar.resetSelection();
    await goToStep(2, { moveFocus: true });
  }

  holdReleaseReselectBtn?.addEventListener('click', () => {
    releaseHoldAndReselectTime();
    dropFromElement(holdReleaseReselectBtn, 0.35);
  });

  holdExpiredReselectBtn?.addEventListener('click', () => {
    releaseHoldAndReselectTime();
  });

  // Direct jump from 01 Sessions ("Request Breath & Movement ->")
  document.querySelectorAll('[data-book-session]').forEach(link => {
    link.addEventListener('click', event => {
      event.preventDefault();
      const sId = link.dataset.bookSession;
      if(SESSION_META[sId]){
        selectSessionOption(sId);
      }
      openStage('booking', false);
      goToStep(1, { moveFocus: true });
    });
  });

  // Stepper navigation buttons
  document.querySelectorAll('[data-goto-step]').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = Number(btn.dataset.gotoStep);
      if(target && !btn.disabled && goToStep(target, { moveFocus: true })){
        dropFromElement(btn, 0.35);
      }
    });
  });

  // Mode selection (Online / In-person)
  const modeSelectorEl = document.querySelector('.mode-selector');
  initRadioGroup(modeSelectorEl, btn => {
    selectedMode = btn.dataset.selectMode || 'online';
    isBookingConfirmed = false;
    seriesOverrides = {};
    seriesPreview = null;
    if(activeHold) releaseActiveHold();
    bookingCalendar.resetSelection();
    renderSeriesPreview();
    syncHeaderSummary();
    syncBookingStepState();
    dropFromElement(btn, 0.38);
  });

  // Session choice selection
  const sessionChoiceListEl = document.querySelector('#session-choice-list');
  function selectSessionOption(sId){
    selectedSession = sId;
    bookingSelectedSession = sId;
    const matchBtn = sessionChoiceListEl?.querySelector(`[data-select-session="${sId}"]`);
    syncRadioGroup(sessionChoiceListEl, matchBtn);
    isBookingConfirmed = false;
    seriesOverrides = {};
    seriesPreview = null;
    if(activeHold) releaseActiveHold();
    bookingCalendar.resetSelection();
    renderSeriesPreview();
    syncHeaderSummary();
    syncBookingStepState();
    if(currentView === 'booking' || currentView === 'contact'){
      syncStageTide();
    }
  }

  initRadioGroup(sessionChoiceListEl, btn => {
    selectSessionOption(btn.dataset.selectSession || 'ongoing');
    dropFromElement(btn, 0.38);
  });

  // Step II: Recurring cadence & occurrence count selectors
  initRadioGroup(cadenceSelectorEl, btn => {
    selectedCadence = btn.dataset.cadence || 'single';
    seriesOverrides = {};
    seriesPreview = null;
    if(activeHold) releaseActiveHold();
    syncHeaderSummary();
    requestSeriesPreview();
    dropFromElement(btn, 0.32);
  });

  initRadioGroup(seriesCountSelectorEl, btn => {
    const nextCount = Number(btn.dataset.seriesCount || 4);
    if(nextCount >= 2 && nextCount <= 4){
      selectedSeriesCount = nextCount;
      seriesOverrides = {};
      seriesPreview = null;
      if(activeHold) releaseActiveHold();
      syncHeaderSummary();
      requestSeriesPreview();
      dropFromElement(btn, 0.32);
    }
  });

  toStep2Btn?.addEventListener('click', () => {
    if(goToStep(2, { moveFocus: true })){
      dropFromElement(toStep2Btn, 0.45);
    }
  });

  toStep3Btn?.addEventListener('click', () => {
    if(goToStep(3, { moveFocus: true })){
      dropFromElement(toStep3Btn, 0.45);
    }
  });

  // Step III: Elemental & Subtle-Body Focus Pills + Screening Checkboxes + Draft Persistence
  document.querySelectorAll('#intake-humor-bar [data-intake-tag]').forEach(btn => {
    btn.addEventListener('click', () => {
      const pressed = btn.classList.toggle('is-selected');
      btn.setAttribute('aria-pressed', pressed ? 'true' : 'false');
      saveIntakeDraft();
      dropFromElement(btn, 0.34);
    });
  });

  document.querySelectorAll('#intake-screening-group input[data-screen-flag]').forEach(cb => {
    cb.addEventListener('change', () => {
      const flag = cb.dataset.screenFlag;
      if(cb.checked && flag === 'general:none_noted'){
        document.querySelectorAll('#intake-screening-group input[data-screen-flag]').forEach(other => {
          if(other !== cb) other.checked = false;
        });
      } else if(cb.checked){
        const noneBox = document.querySelector('#intake-screening-group input[data-screen-flag="general:none_noted"]');
        if(noneBox) noneBox.checked = false;
      }
      saveIntakeDraft();
    });
  });

  intakeClearDraftBtn?.addEventListener('click', () => {
    clearIntakeDraft(selectedSession, { resetFields: true });
    [intakeNameEl, intakeEmailEl, intakeIntentionEl, intakePolicyEl, intakeSignatureEl].forEach(el => clearIntakeFieldError(el));
    dropFromElement(intakeClearDraftBtn, 0.28);
  });

  function setIntakeFieldError(el, msg){
    const errEl = intakeErrorEls.get(el);
    setFieldError(el, errEl ? errEl.id : 'intake-status');
    if(errEl){
      errEl.textContent = msg;
      errEl.hidden = false;
    }
  }

  function clearIntakeFieldError(el){
    clearFieldError(el);
    const errEl = intakeErrorEls.get(el);
    if(errEl){
      errEl.textContent = '';
      errEl.hidden = true;
    }
  }

  [intakeNameEl, intakeEmailEl, intakePhoneEl, intakeIntentionEl, intakeCareNotesEl, intakePolicyEl, intakeSignatureEl].forEach(el => {
    el?.addEventListener(el.type === 'checkbox' ? 'change' : 'input', () => {
      clearIntakeFieldError(el);
      saveIntakeDraft();
      if(intakeStatus){
        intakeStatus.textContent = '';
        intakeStatus.classList.remove('is-error');
      }
    });
  });

  function buildSerializedCareNotes(consentSignature){
    const checkedLabels = [...document.querySelectorAll('#intake-screening-group input[data-screen-flag]:checked')]
      .filter(cb => {
        const sub = cb.closest('.screening-subgroup');
        return !sub || !sub.hidden;
      })
      .map(cb => cb.dataset.screenLabel || cb.dataset.screenFlag);
    const freeNotes = intakeCareNotesEl?.value.trim() || '';
    const lines = [];
    lines.push(`[Screening] ${checkedLabels.length ? checkedLabels.join('; ') : 'None noted'}`);
    if(freeNotes){
      lines.push(`[Care Notes] ${freeNotes}`);
    }
    lines.push(`[Consent] Signed: ${consentSignature} · Policy v2026-04 · ${new Date().toISOString()}`);
    return lines.join('\n');
  }

  intakeForm?.addEventListener('submit', async event => {
    event.preventDefault();
    if(isSubmittingIntake) return;

    const clientName = intakeNameEl?.value.trim() || '';
    const clientEmail = intakeEmailEl?.value.trim() || '';
    const clientPhone = intakePhoneEl?.value.trim() || '';
    const rawIntention = intakeIntentionEl?.value.trim() || '';
    const consentSignature = intakeSignatureEl?.value.trim() || '';
    const selectedTags = [...document.querySelectorAll('#intake-humor-bar [data-intake-tag].is-selected')]
      .map(b => b.dataset.intakeTag);
    const intakeIntention = selectedTags.length > 0
      ? `[Focus: ${selectedTags.join(' · ')}] ${rawIntention}`
      : rawIntention;
    const agreedPolicy = Boolean(intakePolicyEl?.checked);

    [intakeNameEl, intakeEmailEl, intakeIntentionEl, intakePolicyEl, intakeSignatureEl].forEach(el => clearIntakeFieldError(el));

    const errors = [];
    if(clientName.length < 2){
      errors.push([intakeNameEl, 'Please share your name (at least 2 characters).']);
    }
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail)){
      errors.push([intakeEmailEl, 'Please enter a valid email address for your confirmation and calendar invite.']);
    }
    if(rawIntention.length < 4){
      errors.push([intakeIntentionEl, 'Please share at least a few words about what is bringing you in (min 4 characters).']);
    }
    if(!agreedPolicy){
      errors.push([intakePolicyEl, 'Please confirm the practice agreement and 24-hour rescheduling boundary.']);
    }
    if(consentSignature.length < 2){
      errors.push([intakeSignatureEl, 'Please type your full name to sign consent before holding this time.']);
    }

    if(errors.length > 0){
      errors.forEach(([el, msg]) => setIntakeFieldError(el, msg));
      if(intakeStatus){
        intakeStatus.textContent = '';
        intakeStatus.classList.remove('is-error');
      }
      errors[0][0]?.focus();
      return;
    }

    const intakeCareNotes = buildSerializedCareNotes(consentSignature);

    isSubmittingIntake = true;
    const prevBtnHtml = submitIntakeBtn ? submitIntakeBtn.innerHTML : '';
    if(submitIntakeBtn){
      submitIntakeBtn.disabled = true;
      submitIntakeBtn.textContent = 'Holding time...';
    }
    if(intakeStatus){
      intakeStatus.classList.remove('is-error');
      intakeStatus.textContent = '';
    }

    try {
      const isRecurringIntent =
        selectedCadence !== 'single' &&
        seriesPreview?.allAvailable &&
        Array.isArray(seriesPreview.occurrences) &&
        seriesPreview.occurrences.length > 1;
      const intentPayload = {
        sessionId: selectedSession,
        mode: selectedMode,
        startUtc: isRecurringIntent ? seriesPreview.occurrences[0].startUtc : selectedSlotUtc,
        clientName,
        clientEmail,
        clientPhone,
        intakeIntention,
        intakeCareNotes,
        clientTimezone: clientTz,
        agreedPolicy
      };
      if(isRecurringIntent){
        intentPayload.occurrences = seriesPreview.occurrences.map(o => o.startUtc);
        intentPayload.recurrenceRule = selectedCadence;
      }

      const res = await fetch('/api/bookings/intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(intentPayload)
      });
      const data = await res.json();
      if(!res.ok){
        if(intakeStatus){
          intakeStatus.classList.add('is-error');
          intakeStatus.textContent = data.error || 'Please check your intake fields.';
        }
        return;
      }
      activeHold = data;
      clearAvailabilityCache();
      if(intakeStatus) intakeStatus.textContent = '';
      await goToStep(4, { moveFocus: true });
    } catch {
      if(intakeStatus){
        intakeStatus.classList.add('is-error');
        intakeStatus.textContent = 'Could not reach booking service.';
      }
    } finally {
      isSubmittingIntake = false;
      if(submitIntakeBtn){
        submitIntakeBtn.disabled = false;
        if(prevBtnHtml) submitIntakeBtn.innerHTML = prevBtnHtml;
      }
    }
  });

  icsLink?.addEventListener('click', () => {
    downloadAuthenticatedIcs(confirmedManageToken, confirmedRefCode, paymentStatus);
  });

  // Step IV: Confirm Request or Stripe Payment
  async function finalizeBookingWithServer({ bookingId, paymentIntentId, manageToken, paymentMethod }){
    const res = await fetch('/api/bookings/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bookingId,
        paymentIntentId,
        manageToken,
        paymentMethod
      })
    });
    const data = await res.json();
    if(!res.ok){
      if(paymentStatus){
        paymentStatus.classList.add('is-error');
        paymentStatus.textContent = data.error || 'Confirmation error.';
      }
      return false;
    }
    const b = data.booking;
    lastBookedRebookContext = {
      sessionId: b.sessionId || selectedSession,
      mode: b.mode || selectedMode,
      clientName: b.clientName || intakeNameEl?.value.trim() || '',
      clientEmail: b.clientEmail || intakeEmailEl?.value.trim() || '',
      clientPhone: b.clientPhone || intakePhoneEl?.value.trim() || ''
    };
    returningClientPrefill = null;
    stopHoldCountdown();
    clearAvailabilityCache();
    clearIntakeDraft(selectedSession);
    activeHold = null;
    isBookingConfirmed = true;
    syncBookingStepState();

    const isConfirmed = b.status === 'confirmed' || b.paymentProvider === 'stripe';
    const rotated = Boolean(data.tokenRotatedByWebhook);
    confirmedManageToken = rotated ? '' : (manageToken || '');
    confirmedRefCode = b.referenceCode || '';

    if(checkoutWrap) checkoutWrap.hidden = true;
    if(confirmedWrap){
      confirmedWrap.hidden = false;
      confirmedWrap.classList?.remove?.('is-confirm-reveal');
      if(!reduced.matches){
        void confirmedWrap.offsetWidth;
        confirmedWrap.classList?.add?.('is-confirm-reveal');
      }
    }
    const confirmedKicker = document.querySelector('#confirmed-kicker');
    const confirmedHeading = document.querySelector('#confirmed-heading');
    if(isConfirmed){
      if(confirmedKicker) confirmedKicker.textContent = 'Session Confirmed';
      if(confirmedHeading){
        confirmedHeading.textContent = rotated
          ? 'Your session is confirmed — check your email for your private manage link and calendar invite.'
          : 'Your session time is confirmed.';
      }
    } else {
      if(confirmedKicker) confirmedKicker.textContent = 'Request Received · Awaiting Confirmation';
      if(confirmedHeading){
        confirmedHeading.textContent = 'Your requested time is held — watch for personal confirmation from hello@meniscus.space.';
      }
    }

    if(icsLink) icsLink.hidden = rotated || !confirmedManageToken;
    if(icsSep) icsSep.hidden = rotated || !confirmedManageToken;
    if(manageLinkEl){
      if(rotated || !confirmedManageToken){
        manageLinkEl.hidden = true;
      } else {
        manageLinkEl.hidden = false;
        manageLinkEl.href = `#manage?token=${encodeURIComponent(confirmedManageToken)}`;
      }
    }
    try {
      if(confirmedManageToken) localStorage.setItem('meniscus.manage_token', confirmedManageToken);
    } catch {}
    if(receiptGrid){
      const isSeries = Array.isArray(b.seriesOccurrences) && b.seriesOccurrences.length > 1;
      const dt = new Date(b.startUtc);
      const settingLine = b.setting?.locationLine || b.setting?.heading || 'Shared personally via hello@meniscus.space once your request is confirmed.';
      const priceLabel = isSeries ? `${b.seriesPriceFormatted || b.priceFormatted} · ${b.seriesOccurrences.length} sessions` : b.priceFormatted;
      const timeHtml = isSeries
        ? `<div class="receipt-series-list">${b.seriesOccurrences.map((occ, idx) => `<span>${idx + 1}. ${new Date(occ.startUtc).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</span>`).join('')}</div>`
        : dt.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
      receiptGrid.innerHTML = `
        <div class="receipt-cell"><span class="receipt-label">Reference</span><span class="receipt-val">${b.referenceCode}</span></div>
        <div class="receipt-cell"><span class="receipt-label">Session</span><span class="receipt-val">${b.sessionTitle} (${priceLabel})</span></div>
        <div class="receipt-cell"><span class="receipt-label">${isSeries ? 'Series Dates' : 'Time'}</span><span class="receipt-val">${timeHtml}</span></div>
        <div class="receipt-cell"><span class="receipt-label">Setting &amp; Next Step</span><span class="receipt-val">${settingLine}</span></div>
      `;
    }
    renderSessionPrepCard(confirmedPrepCard, b.sessionId || selectedSession, b.prep || null);
    if(paymentStatus){
      paymentStatus.textContent = '';
      paymentStatus.classList.remove('is-error');
    }
    requestAnimationFrame(() => confirmedHeading?.focus({ preventScroll: true }));
    return true;
  }

  confirmPaymentBtn?.addEventListener('click', async () => {
    if(!activeHold) return;
    const useStripePay = activeHold.paymentMode === 'stripe' && selectedPayMethod === 'stripe' && stripeInstance && stripeElements;
    if(paymentStatus){
      paymentStatus.classList.remove('is-error');
      paymentStatus.textContent = useStripePay ? 'Confirming payment...' : 'Submitting request...';
    }
    confirmPaymentBtn.disabled = true;
    try {
      if(useStripePay){
        try {
          sessionStorage.setItem(`meniscus.hold_token.${activeHold.bookingId}`, activeHold.manageToken);
        } catch {}
        const returnUrl = `${location.origin}${location.pathname}?booking_id=${encodeURIComponent(activeHold.bookingId)}#booking`;
        const { error, paymentIntent } = await stripeInstance.confirmPayment({
          elements: stripeElements,
          confirmParams: { return_url: returnUrl },
          redirect: 'if_required'
        });
        if(error){
          if(paymentStatus){
            paymentStatus.classList.add('is-error');
            paymentStatus.textContent = error.message || 'Payment could not be completed.';
          }
          confirmPaymentBtn.disabled = false;
          return;
        }
        if(paymentIntent && paymentIntent.status !== 'succeeded'){
          if(paymentStatus){
            paymentStatus.classList.add('is-error');
            paymentStatus.textContent = `Payment status: ${paymentIntent.status}`;
          }
          confirmPaymentBtn.disabled = false;
          return;
        }
      }

      const methodToSend = useStripePay
        ? 'stripe'
        : (selectedPayMethod === 'interac' ? 'interac' : 'request');

      const ok = await finalizeBookingWithServer({
        bookingId: activeHold.bookingId,
        paymentIntentId: activeHold.paymentIntentId,
        manageToken: activeHold.manageToken,
        paymentMethod: methodToSend
      });
      if(ok) dropFromElement(confirmPaymentBtn, 0.75);
    } catch {
      if(paymentStatus){
        paymentStatus.classList.add('is-error');
        paymentStatus.textContent = 'Could not finalize request.';
      }
    } finally {
      if(checkoutWrap && !checkoutWrap.hidden && !holdCountdownBar?.classList.contains('is-expired')){
        confirmPaymentBtn.disabled = false;
      }
    }
  });

  // Handle post-3DS / Wallet redirect return from Stripe (?booking_id=...&payment_intent=...)
  const redirectParams = new URLSearchParams(location.search);
  const redirBookingId = redirectParams.get('booking_id');
  const redirPi = redirectParams.get('payment_intent');
  if(redirBookingId && redirPi){
    let redirManageToken = '';
    try {
      const storageKey = `meniscus.hold_token.${redirBookingId}`;
      redirManageToken = sessionStorage.getItem(storageKey) || '';
      sessionStorage.removeItem(storageKey);
    } catch {}
    if(!redirManageToken) redirManageToken = redirectParams.get('manage_token') || '';
    history.replaceState(history.state, '', `${location.pathname}#booking`);
    openStage('booking', true);
    goToStep(4, { allowRedirectConfirm: true });
    if(paymentStatus) paymentStatus.textContent = 'Verifying Stripe payment...';
    if(redirManageToken){
      finalizeBookingWithServer({
        bookingId: redirBookingId,
        paymentIntentId: redirPi,
        manageToken: redirManageToken,
        paymentMethod: 'stripe'
      });
    } else if(paymentStatus){
      paymentStatus.textContent = 'Payment submitted — check your email for your confirmation and calendar invite.';
    }
  }

  function startRebookFlow({ sessionId, mode, clientName = '', clientEmail = '', clientPhone = '' } = {}){
    stopHoldCountdown();
    isBookingConfirmed = false;
    activeHold = null;
    selectedCadence = 'single';
    seriesOverrides = {};
    seriesPreview = null;

    const nextSession = SESSION_META[sessionId] ? sessionId : selectedSession;
    const nextMode = MODE_META[mode] ? mode : selectedMode;
    selectedMode = nextMode;
    selectedSession = nextSession;
    bookingSelectedSession = nextSession;

    syncRadioGroup(modeSelectorEl, modeSelectorEl?.querySelector(`[data-select-mode="${nextMode}"]`));
    syncRadioGroup(sessionChoiceListEl, sessionChoiceListEl?.querySelector(`[data-select-session="${nextSession}"]`));
    syncRadioGroup(cadenceSelectorEl, cadenceSelectorEl?.querySelector('[data-cadence="single"]'));

    // Clear stale draft and apply non-sensitive returning-client contact prefill only.
    // Policy consent and typed signature MUST remain unchecked/blank for fresh explicit confirmation.
    clearIntakeDraft(nextSession, { resetFields: true });
    returningClientPrefill = {
      name: String(clientName || '').trim(),
      email: String(clientEmail || '').trim(),
      phone: String(clientPhone || '').trim()
    };
    if(intakeNameEl) intakeNameEl.value = returningClientPrefill.name;
    if(intakeEmailEl) intakeEmailEl.value = returningClientPrefill.email;
    if(intakePhoneEl) intakePhoneEl.value = returningClientPrefill.phone;
    if(intakePolicyEl) intakePolicyEl.checked = false;
    if(intakeSignatureEl) intakeSignatureEl.value = '';

    bookingCalendar.resetSelection({ resetMonth: true });
    bookingCalendar.setHighlightedDates([]);
    renderSeriesPreview();
    syncHeaderSummary();
    syncBookingStepState();

    // Expand 01 Request a Session drawer (and collapse 00 Your Reservation if open)
    const bookingItem = document.querySelector('#booking-ledger-item');
    const ledger = bookingItem?.closest('.work-ledger');
    if(ledger && bookingItem){
      ledger.querySelectorAll('.ledger-item').forEach(sib => {
        const expand = sib === bookingItem;
        sib.classList.toggle('is-expanded', expand);
        sib.querySelector('.ledger-trigger')?.setAttribute('aria-expanded', expand ? 'true' : 'false');
      });
    }

    if(currentView !== 'booking'){
      openStage('booking', false);
    }
    goToStep(2, { moveFocus: true });
  }

  window.__startMeniscusRebookFlow = startRebookFlow;

  document.querySelector('#book-another-btn')?.addEventListener('click', () => {
    const ctx = lastBookedRebookContext || {
      sessionId: selectedSession,
      mode: selectedMode,
      clientName: intakeNameEl?.value.trim() || '',
      clientEmail: intakeEmailEl?.value.trim() || '',
      clientPhone: intakePhoneEl?.value.trim() || ''
    };
    startRebookFlow(ctx);
  });

  syncHeaderSummary();
  syncBookingStepState();
}

initBookingFlow();

// ============================================================================
// 01 / SESSIONS · SPECIMEN 04: TIBETAN ASTROLOGICAL DIAGNOSIS ENGINE PREVIEW
// ============================================================================
function initTibetanAstrologyBench(){
  const yearInput = document.querySelector('#astro-birth-year');
  const outputEl = document.querySelector('#astro-diagnosis-output');
  const benchEl = document.querySelector('#astro-engine-bench');
  const toggleBenchBtn = document.querySelector('#astro-toggle-bench-btn');
  if(!yearInput || !outputEl) return;

  let activeTransitYear = 2026;

  toggleBenchBtn?.addEventListener('click', () => {
    if(!benchEl) return;
    const opening = benchEl.hidden;
    benchEl.hidden = !opening;
    toggleBenchBtn.setAttribute('aria-expanded', opening ? 'true' : 'false');
    toggleBenchBtn.textContent = opening ? 'Fold natal preview ↑' : 'Preview natal chart ↓';
    if(opening) renderDiagnosis();
    dropFromElement(toggleBenchBtn, 0.36);
  });

  function shortPebble(label = ''){
    const m = /\(([^)]+)\)/.exec(label);
    return m ? m[1] : label;
  }

  function renderDiagnosis(){
    const td = window.TibetanDiagnosis;
    if(!td || typeof td.diagnoseTibetanChart !== 'function'){
      outputEl.innerHTML = `<p class="ledger-desc">Loading Tibetan Diagnosis Engine...</p>`;
      return;
    }

    const birthYear = Math.max(1900, Math.min(2100, parseInt(yearInput.value, 10) || 1990));
    const d = td.diagnoseTibetanChart({ birthYear, transitYear: activeTransitYear });
    const ps = d.patient_summary;
    const ac = d.astrological_cycles;
    const vf = d.five_vital_forces_anatomy;
    const peb = d.transit_annual_collision;
    const rx = d.sowa_rigpa_prescriptions;

    const forceOrder = [
      { key: 'sok',      short: 'Sok · Life',     organ: 'Heart' },
      { key: 'lu',       short: 'Lü · Body',      organ: 'Spleen & Bone' },
      { key: 'wangtang', short: 'Wangtang · Power', organ: 'Liver & Blood' },
      { key: 'lungta',   short: 'Lungta · Wind',  organ: 'Lungs' },
      { key: 'la',       short: 'La · Soul',      organ: 'Kidneys' }
    ];

    const forcesHtml = forceOrder.map(f => {
      const elem = vf[f.key]?.element || 'Wood';
      const pInfo = peb[f.key] || {};
      return `
        <div class="astro-force-card" data-element="${elem}">
          <span class="astro-force-label">${f.short}</span>
          <span class="astro-force-elem">${elem}</span>
          <span class="astro-force-seat">${f.organ} · ${shortPebble(pInfo.pebbles)}</span>
        </div>
      `;
    }).join('');

    const primaryConflict = d.internal_somatic_conflicts?.[0];
    const primaryThread = rx.protective_threads?.[0];

    if(!outputEl.querySelector('#astro-year-flow')){
      outputEl.innerHTML = `
        <div class="astro-summary-banner">
          <div>
            <span class="astro-sign-heading"><number-flow id="astro-year-flow"></number-flow> · <span id="astro-year-sign"></span></span>
            <span style="font-size:var(--text-xs); color:var(--ink-mid); margin-left:8px;"><number-flow id="astro-mewa-flow"></number-flow> <span id="astro-mewa-meta"></span></span>
          </div>
          <span class="astro-mewa-tag"><number-flow id="astro-transit-flow"></number-flow> · <span id="astro-transit-label"></span></span>
        </div>

        <div class="astro-forces-grid" id="astro-forces-grid"></div>

        <div class="astro-concise-rx" id="astro-concise-rx"></div>
      `;
    }

    updateNumberFlow(outputEl.querySelector('#astro-year-flow'), ps.birth_year, {
      format: { useGrouping: false }
    });
    const signEl = outputEl.querySelector('#astro-year-sign');
    if(signEl) signEl.textContent = ps.year_sign;

    updateNumberFlow(outputEl.querySelector('#astro-mewa-flow'), ps.natal_mewa, {
      prefix: 'Mewa '
    });
    const mewaMetaEl = outputEl.querySelector('#astro-mewa-meta');
    if(mewaMetaEl) mewaMetaEl.textContent = `(${ps.mewa_symbol}) · ${ps.mewa_karmic_gate}`;

    updateNumberFlow(outputEl.querySelector('#astro-transit-flow'), ac.transit_year, {
      format: { useGrouping: false }
    });
    const transitLabelEl = outputEl.querySelector('#astro-transit-label');
    if(transitLabelEl) transitLabelEl.textContent = ac.transit_dynamic_label;

    const forcesGridEl = outputEl.querySelector('#astro-forces-grid');
    if(forcesGridEl) forcesGridEl.innerHTML = forcesHtml;

    const conciseRxEl = outputEl.querySelector('#astro-concise-rx');
    if(conciseRxEl){
      conciseRxEl.innerHTML = `
        <span><strong>Axis:</strong> ${primaryConflict ? `${primaryConflict.axis} (${primaryConflict.relation})` : ps.core_constitution}</span>
        <span class="action-sep" aria-hidden="true">·</span>
        <span><strong>Antidote:</strong> ${primaryThread ? primaryThread.item : 'Five-Color Consecrated La-Chings Cord'}</span>
      `;
    }
  }

  yearInput.addEventListener('input', () => {
    if(String(yearInput.value).length === 4){
      renderDiagnosis();
    }
  });

  document.querySelectorAll('[data-astro-transit]').forEach(btn => {
    btn.addEventListener('click', () => {
      activeTransitYear = parseInt(btn.dataset.astroTransit, 10) || 2026;
      document.querySelectorAll('[data-astro-transit]').forEach(b => b.classList.remove('is-selected'));
      btn.classList.add('is-selected');
      renderDiagnosis();
      dropFromElement(btn, 0.36);
    });
  });

  // Render initial preview once tibetan-diagnosis.js is ready
  if(window.TibetanDiagnosis){
    renderDiagnosis();
  } else {
    window.addEventListener('load', renderDiagnosis, { once: true });
    setTimeout(renderDiagnosis, 120);
  }
}

initTibetanAstrologyBench();

// ============================================================================
// MATRIX UI WRAPPER — 1:1 SANCTUARY (#manage), 02 INQUIRIES & 04 NEJANG CIRCLE
// ============================================================================
function initMatrixUiWrapper(){
  function escHtml(str = ''){
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtStamp(isoStr){
    if(!isoStr) return '';
    const d = new Date(isoStr);
    if(Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  function fmtDurSec(sec){
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = String(s % 60).padStart(2, '0');
    return `${m}:${r}`;
  }

  function buildSwissAudioPlayerHtml(mediaUrl, durationMs = 4000, authChannel = 'sanctuary'){
    const totalSec = Math.max(1, Math.round((durationMs || 4000) / 1000));
    const heights = [28, 45, 72, 60, 88, 52, 95, 76, 62, 84, 48, 70, 92, 66, 54, 78, 60, 44, 68, 82, 50, 38, 64, 48, 35, 52, 40, 26];
    const barsHtml = heights
      .map((h, idx) => `<span class="swiss-wave-bar" data-bar-idx="${idx}" style="--bar-scale:${(h / 100).toFixed(2)}"></span>`)
      .join('');
    return `
      <div class="swiss-audio-player" data-audio-src="${escHtml(mediaUrl)}" data-total-sec="${totalSec}" data-auth-channel="${escHtml(authChannel)}">
        <button type="button" class="swiss-audio-btn" data-audio-toggle>Play</button>
        <div class="swiss-audio-track" data-audio-track role="slider" tabindex="0" aria-label="Seek audio transmission" aria-valuemin="0" aria-valuemax="${totalSec}" aria-valuenow="0" aria-valuetext="0:00 of ${fmtDurSec(totalSec)}" title="Seek audio transmission">${barsHtml}</div>
        <span class="swiss-audio-time" data-audio-time>0:00 / ${fmtDurSec(totalSec)}</span>
      </div>
    `;
  }

  let activeInquiryToken = '';
  let activeManageToken = '';

  function getAuthTokenForChannel(channel){
    if(channel === 'booking') return activeManageToken;
    if(channel === 'inquiry') return activeInquiryToken;
    return '';
  }

  function mountSwissAudioPlayers(rootEl){
    if(!rootEl) return;
    rootEl.querySelectorAll('.swiss-audio-player:not([data-mounted])').forEach(player => {
      player.dataset.mounted = 'true';
      const src = player.dataset.audioSrc;
      const authChannel = player.dataset.authChannel || 'sanctuary';
      const fallbackSec = Number(player.dataset.totalSec || 4);
      const toggleBtn = player.querySelector('[data-audio-toggle]');
      const trackEl = player.querySelector('[data-audio-track]');
      const timeEl = player.querySelector('[data-audio-time]');
      const bars = [...player.querySelectorAll('.swiss-wave-bar')];
      let audio = null;
      let audioLoadPromise = null;

      function syncWave(progress, currentSec, durationSec){
        const dur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : fallbackSec;
        const cur = Math.min(dur, Math.max(0, Number(currentSec) || 0));
        const activeCount = Math.round(progress * bars.length);
        bars.forEach((b, idx) => b.classList.toggle('is-active', idx < activeCount));
        if(timeEl){
          timeEl.textContent = `${fmtDurSec(cur)} / ${fmtDurSec(dur)}`;
        }
        if(trackEl){
          trackEl.setAttribute('aria-valuemax', String(Math.max(1, Math.round(dur))));
          trackEl.setAttribute('aria-valuenow', String(Math.round(cur)));
          trackEl.setAttribute('aria-valuetext', `${fmtDurSec(cur)} of ${fmtDurSec(dur)}`);
        }
      }

      async function ensureAudio(){
        if(audio) return audio;
        if(audioLoadPromise) return audioLoadPromise;
        audioLoadPromise = (async () => {
          let resolvedSrc = src;
          const token = getAuthTokenForChannel(authChannel);
          if(src.startsWith('/api/matrix/media') && token){
            const res = await fetch(src, { headers: { Authorization: `Bearer ${token}` } });
            if(!res.ok) throw new Error('Audio unavailable');
            const blob = await res.blob();
            resolvedSrc = URL.createObjectURL(blob);
          }
          const a = new Audio(resolvedSrc);
          a.preload = 'metadata';
          a.addEventListener('timeupdate', () => {
            const dur = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : fallbackSec;
            const prog = Math.min(1, Math.max(0, a.currentTime / dur));
            syncWave(prog, a.currentTime, dur);
          });
          a.addEventListener('ended', () => {
            player.classList.remove('is-playing');
            if(toggleBtn) toggleBtn.textContent = 'Play';
            const dur = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : fallbackSec;
            syncWave(0, 0, dur);
          });
          audio = a;
          return a;
        })();
        try {
          return await audioLoadPromise;
        } catch (err) {
          audioLoadPromise = null;
          throw err;
        }
      }

      async function seekToSeconds(targetSec){
        try {
          const a = await ensureAudio();
          const dur = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : fallbackSec;
          const clamped = Math.min(dur, Math.max(0, targetSec));
          a.currentTime = clamped;
          syncWave(dur > 0 ? clamped / dur : 0, clamped, dur);
        } catch {}
      }

      toggleBtn?.addEventListener('click', async () => {
        try {
          const a = await ensureAudio();
          if(a.paused){
            document.querySelectorAll('.swiss-audio-player.is-playing [data-audio-toggle]').forEach(otherBtn => {
              if(otherBtn !== toggleBtn) otherBtn.click();
            });
            await a.play();
            player.classList.add('is-playing');
            toggleBtn.textContent = 'Pause';
          } else {
            a.pause();
            player.classList.remove('is-playing');
            toggleBtn.textContent = 'Play';
          }
          dropFromElement(toggleBtn, 0.34);
        } catch {}
      });

      trackEl?.addEventListener('click', event => {
        const rect = trackEl.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width)));
        const dur = audio && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : fallbackSec;
        seekToSeconds(ratio * dur);
      });

      trackEl?.addEventListener('keydown', event => {
        const dur = audio && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : fallbackSec;
        const cur = audio ? audio.currentTime : Number(trackEl.getAttribute('aria-valuenow') || 0);
        let target = null;
        if(event.key === 'ArrowRight' || event.key === 'ArrowUp') target = cur + 5;
        else if(event.key === 'ArrowLeft' || event.key === 'ArrowDown') target = cur - 5;
        else if(event.key === 'PageUp') target = cur + 15;
        else if(event.key === 'PageDown') target = cur - 15;
        else if(event.key === 'Home') target = 0;
        else if(event.key === 'End') target = dur;
        if(target === null) return;
        event.preventDefault();
        seekToSeconds(target);
      });
    });
  }

  function renderPinnedRxPlates(sectionEl, gridEl, prescriptions = [], authChannel = 'sanctuary'){
    if(!sectionEl || !gridEl) return;
    if(!prescriptions || prescriptions.length === 0){
      sectionEl.hidden = true;
      gridEl.innerHTML = '';
      return;
    }
    sectionEl.hidden = false;
    gridEl.innerHTML = prescriptions.map(rx => {
      const elKey = rx.rxElement || 'space';
      const kicker = rx.rxSeed || (rx.rxCategory ? `Practice Note · ${rx.rxCategory.toUpperCase()}` : 'Practice Plate');
      const title = rx.rxTitle || 'Practice Note';
      const audioHtml = rx.mediaUrl ? buildSwissAudioPlayerHtml(rx.mediaUrl, rx.mediaDurationMs, authChannel) : '';
      return `
        <div class="matrix-rx-plate" data-element="${escHtml(elKey)}">
          <div class="matrix-rx-head">
            <span class="matrix-rx-kicker">${escHtml(kicker)}</span>
            <span class="matrix-rx-stamp">${escHtml(fmtStamp(rx.createdAt))}</span>
          </div>
          <div class="matrix-rx-title">${escHtml(title)}</div>
          <div class="matrix-rx-body">${escHtml(rx.body)}</div>
          ${audioHtml}
        </div>
      `;
    }).join('');
    mountSwissAudioPlayers(gridEl);
  }

  function renderMatrixFeed(feedEl, messages = [], authChannel = 'sanctuary'){
    if(!feedEl) return;
    const unpinned = (messages || []).filter(m => !m.isPinned && m.msgType !== 'prescription');
    const stream = unpinned.length > 0 ? unpinned : (messages || []);
    if(stream.length === 0){
      feedEl.innerHTML = `<p class="ledger-desc" style="font-size:var(--text-xs);">Quiet thread · share a note or reflection below.</p>`;
      return;
    }
    feedEl.innerHTML = stream.map(m => {
      const role = m.senderRole || 'client';
      const roleTag = role === 'practitioner' ? ' · Practitioner' : (m.senderMatrixId ? ` · ${m.senderMatrixId}` : '');
      const titleLine = m.rxTitle && m.msgType !== 'text'
        ? `<div class="matrix-msg-title">${escHtml(m.rxTitle)}</div>`
        : '';
      const audioHtml = m.mediaUrl ? buildSwissAudioPlayerHtml(m.mediaUrl, m.mediaDurationMs, authChannel) : '';
      return `
        <div class="matrix-msg" data-role="${escHtml(role)}">
          <div class="matrix-msg-meta">
            <span class="matrix-msg-sender">${escHtml(m.senderName || 'Member')}${escHtml(roleTag)}</span>
            <span>${escHtml(fmtStamp(m.createdAt))}</span>
          </div>
          ${titleLine}
          <div class="matrix-msg-body">${escHtml(m.body)}</div>
          ${audioHtml}
        </div>
      `;
    }).join('');
    mountSwissAudioPlayers(feedEl);
    feedEl.scrollTop = feedEl.scrollHeight;
  }

  // --------------------------------------------------------------------------
  // A. 04 / PRACTICE ROOM — OPTIONAL PINNED AUDIO/PRACTICE PLATE (LAZY-LOADED)
  // --------------------------------------------------------------------------
  const nejangRxSection = document.querySelector('#nejang-rx-section');
  const nejangRxGrid = document.querySelector('#nejang-rx-grid');

  function applyNejangMatrixState(state){
    if(!state) return;
    const nejangWrapper = document.querySelector('#nejang-matrix-wrapper');
    const isLive = state.thread?.bridgeMode === 'matrix_live';
    if(nejangWrapper) nejangWrapper.hidden = !isLive;
    if(!isLive) return;
    const allPinned = state.pinnedPrescriptions || [];
    const audioPlate = allPinned.find(p => p.mediaUrl) || allPinned[allPinned.length - 1];
    renderPinnedRxPlates(nejangRxSection, nejangRxGrid, audioPlate ? [audioPlate] : [], 'sanctuary');
  }

  let sanctuaryFetchPromise = null;
  async function refreshNejangSanctuary(){
    if(sanctuaryFetchPromise) return sanctuaryFetchPromise;
    sanctuaryFetchPromise = (async () => {
      try {
        const res = await fetch('/api/matrix/sanctuary');
        if(res.ok){
          const data = await res.json();
          applyNejangMatrixState(data);
          return data;
        }
      } catch {}
      return null;
    })().finally(() => {
      sanctuaryFetchPromise = null;
    });
    return sanctuaryFetchPromise;
  }
  lazyLoadSanctuary = refreshNejangSanctuary;

  // --------------------------------------------------------------------------
  // B. 03 / BOOKING -> 02 CORRESPONDENCE LIVE MATRIX THREAD
  // --------------------------------------------------------------------------
  const inquiryWrapper = document.querySelector('#inquiry-matrix-wrapper');
  const inquiryRxSection = document.querySelector('#inquiry-rx-section');
  const inquiryRxGrid = document.querySelector('#inquiry-rx-grid');
  const inquiryFeed = document.querySelector('#inquiry-matrix-feed');
  const inquiryIdStatus = document.querySelector('#inquiry-matrix-id-status');
  const inquiryComposeInput = document.querySelector('#inquiry-matrix-input');
  const inquiryComposeStatus = document.querySelector('#inquiry-matrix-status');
  const inquiryIdInput = document.querySelector('#inquiry-matrix-id-input');

  function applyInquiryMatrixState(state, rawToken = activeInquiryToken){
    if(!state || !inquiryWrapper) return;
    const isLive = state.thread?.bridgeMode === 'matrix_live';
    inquiryWrapper.hidden = !isLive;
    if(!isLive) return;
    if(rawToken) activeInquiryToken = rawToken;
    if(inquiryIdStatus && state.thread?.clientMatrixId){
      inquiryIdStatus.textContent = `Linked to ${state.thread.clientMatrixId} (${state.thread.matrixRoomId})`;
    }
    renderPinnedRxPlates(inquiryRxSection, inquiryRxGrid, state.pinnedPrescriptions || [], 'inquiry');
    renderMatrixFeed(inquiryFeed, state.messages || [], 'inquiry');
  }

  window.__renderInquiryMatrixState = applyInquiryMatrixState;

  let inquiryFetchPromise = null;
  let inquiryFetchToken = '';
  async function loadInquiryThreadByToken(rawToken){
    if(!rawToken) return null;
    activeInquiryToken = rawToken;
    if(inquiryFetchPromise && inquiryFetchToken === rawToken) return inquiryFetchPromise;
    inquiryFetchToken = rawToken;
    const reqPromise = (async () => {
      try {
        const res = await fetch('/api/matrix/thread?channel=inquiry', {
          headers: { Authorization: `Bearer ${rawToken}` }
        });
        if(res.ok){
          const data = await res.json();
          if(activeInquiryToken === rawToken){
            applyInquiryMatrixState(data, rawToken);
          }
          return data;
        }
      } catch {}
      return null;
    })().finally(() => {
      if(inquiryFetchPromise === reqPromise){
        inquiryFetchPromise = null;
        inquiryFetchToken = '';
      }
    });
    inquiryFetchPromise = reqPromise;
    return reqPromise;
  }

  window.__openInquiryPortalWithToken = rawToken => {
    const corrItem = document.querySelector('#correspondence-ledger-item');
    const ledger = corrItem?.closest('.work-ledger');
    if(corrItem && ledger){
      ledger.querySelectorAll('.ledger-item').forEach(sib => {
        const expand = sib === corrItem;
        sib.classList.toggle('is-expanded', expand);
        sib.querySelector('.ledger-trigger')?.setAttribute('aria-expanded', expand ? 'true' : 'false');
      });
    }
    loadInquiryThreadByToken(rawToken);
  };

  lazyLoadSavedInquiry = () => {
    try {
      const savedInqToken = localStorage.getItem('meniscus.inquiry_token');
      if(savedInqToken && !activeInquiryToken) loadInquiryThreadByToken(savedInqToken);
    } catch {}
  };

  document.querySelector('#inquiry-refresh-thread-btn')?.addEventListener('click', event => {
    if(activeInquiryToken) loadInquiryThreadByToken(activeInquiryToken);
    dropFromElement(event.currentTarget, 0.32);
  });

  inquiryComposeInput?.addEventListener('input', () => {
    clearFieldError(inquiryComposeInput);
    if(inquiryComposeStatus){
      inquiryComposeStatus.textContent = '';
      inquiryComposeStatus.classList.remove('is-error');
    }
  });

  document.querySelector('#inquiry-matrix-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    if(!activeInquiryToken) return;
    const message = inquiryComposeInput?.value.trim() || '';
    clearFieldError(inquiryComposeInput);
    if(!message){
      setFieldError(inquiryComposeInput, 'inquiry-matrix-status');
      if(inquiryComposeStatus){
        inquiryComposeStatus.classList.add('is-error');
        inquiryComposeStatus.textContent = 'Enter a reply before sending.';
      }
      inquiryComposeInput?.focus();
      return;
    }
    inquiryComposeInput.value = '';
    try {
      const res = await fetch('/api/matrix/thread/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: activeInquiryToken,
          message,
          senderName: document.querySelector('#brief-name')?.value.trim() || ''
        })
      });
      if(res.ok){
        const data = await res.json();
        applyInquiryMatrixState(data, activeInquiryToken);
        if(inquiryComposeStatus){
          inquiryComposeStatus.classList.remove('is-error');
          inquiryComposeStatus.textContent = 'Reply sent.';
        }
      } else if(inquiryComposeStatus){
        inquiryComposeStatus.classList.add('is-error');
        inquiryComposeStatus.textContent = 'Could not send reply.';
      }
    } catch {
      if(inquiryComposeStatus){
        inquiryComposeStatus.classList.add('is-error');
        inquiryComposeStatus.textContent = 'Could not reach correspondence bridge.';
      }
    }
  });

  inquiryIdInput?.addEventListener('input', () => clearFieldError(inquiryIdInput));

  document.querySelector('#inquiry-connect-matrix-btn')?.addEventListener('click', async event => {
    if(!activeInquiryToken) return;
    const matrixUserId = inquiryIdInput?.value.trim() || '';
    clearFieldError(inquiryIdInput);
    if(!matrixUserId){
      setFieldError(inquiryIdInput, 'inquiry-matrix-id-status');
      if(inquiryIdStatus) inquiryIdStatus.textContent = 'Enter your Element ID (e.g. @name:matrix.org).';
      inquiryIdInput?.focus();
      return;
    }
    if(inquiryIdStatus) inquiryIdStatus.textContent = `Connecting ${matrixUserId}...`;
    try {
      const res = await fetch('/api/matrix/connect-id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: 'inquiry',
          token: activeInquiryToken,
          matrixUserId
        })
      });
      const data = await res.json();
      if(!res.ok){
        setFieldError(inquiryIdInput, 'inquiry-matrix-id-status');
        if(inquiryIdStatus) inquiryIdStatus.textContent = data.error || 'Could not connect Matrix ID.';
        return;
      }
      if(data.matrix) applyInquiryMatrixState(data.matrix, activeInquiryToken);
      if(inquiryIdStatus){
        inquiryIdStatus.textContent = `Connected ${data.matrixUserId} · Dedicated Matrix room ${data.dedicatedRoomId}`;
      }
      dropFromElement(event.currentTarget, 0.42);
    } catch {
      if(inquiryIdStatus) inquiryIdStatus.textContent = 'Could not reach Matrix bridge.';
    }
  });

  // --------------------------------------------------------------------------
  // C. 03 / BOOKING -> 00 1:1 PRIVATE CLIENT SANCTUARY (#manage?token=...)
  // --------------------------------------------------------------------------
  let activeManagedBooking = null;
  let activeManageMatrixState = null;
  let reschedSelectedUtc = null;

  const manageItem = document.querySelector('#manage-ledger-item');
  const manageRowDomain = document.querySelector('#manage-row-domain');
  const manageRowRef = document.querySelector('#manage-row-ref');
  const manageLoadingMsg = document.querySelector('#manage-loading-msg');
  const manageDetailsWrap = document.querySelector('#manage-details-wrap');
  const manageSummaryGrid = document.querySelector('#manage-summary-grid');
  const manageIcsLink = document.querySelector('#manage-ics-link');
  const manageOpenReschedBtn = document.querySelector('#manage-open-resched-btn');
  const manageBookAgainBtn = document.querySelector('#manage-book-again-btn');
  const manageReschedSep = document.querySelector('#manage-resched-sep');
  const manageReschedBench = document.querySelector('#manage-reschedule-bench');
  const manageStatus = document.querySelector('#manage-status');
  const manageRxSection = document.querySelector('#manage-rx-section');
  const manageRxGrid = document.querySelector('#manage-rx-grid');
  const manageFeed = document.querySelector('#manage-matrix-feed');
  const manageAudioRoomLink = document.querySelector('#manage-audio-room-link');
  const manageVideoRoomLink = document.querySelector('#manage-video-room-link');
  const manageIdStatus = document.querySelector('#manage-matrix-id-status');
  const manageComposeInput = document.querySelector('#manage-matrix-input');
  const manageComposeStatus = document.querySelector('#manage-matrix-status');
  const manageIdInput = document.querySelector('#manage-matrix-id-input');

  manageIcsLink?.addEventListener('click', () => {
    downloadAuthenticatedIcs(activeManageToken, activeManagedBooking?.referenceCode || 'session', manageStatus);
  });

  manageBookAgainBtn?.addEventListener('click', () => {
    if(!activeManagedBooking) return;
    window.__startMeniscusRebookFlow?.({
      sessionId: activeManagedBooking.sessionId,
      mode: activeManagedBooking.mode,
      clientName: activeManagedBooking.clientName || '',
      clientEmail: activeManagedBooking.clientEmail || '',
      clientPhone: activeManagedBooking.clientPhone || ''
    });
    dropFromElement(manageBookAgainBtn, 0.42);
  });

  function applyManagePortalData(booking, matrixState){
    activeManagedBooking = booking;
    activeManageMatrixState = matrixState;
    if(manageLoadingMsg) manageLoadingMsg.hidden = true;
    if(manageDetailsWrap) manageDetailsWrap.hidden = false;
    if(manageRowDomain) manageRowDomain.textContent = `${booking.sessionTitle} (${booking.mode === 'online' ? 'Online' : 'In-Person'})`;
    if(manageRowRef) manageRowRef.textContent = booking.referenceCode;
    if(manageOpenReschedBtn) manageOpenReschedBtn.hidden = !booking.canReschedule;
    if(manageReschedSep) manageReschedSep.hidden = !booking.canReschedule;

    if(manageSummaryGrid){
      const isSeries = Array.isArray(booking.seriesOccurrences) && booking.seriesOccurrences.length > 1;
      const dt = new Date(booking.startUtc);
      const settingLine = booking.setting?.locationLine || booking.setting?.heading || 'Shared personally via hello@meniscus.space once your request is confirmed.';
      const priceLabel = isSeries
        ? `${booking.seriesPriceFormatted || booking.priceFormatted} · ${booking.seriesOccurrences.length} sessions`
        : booking.priceFormatted;
      const timeHtml = isSeries
        ? `<div class="receipt-series-list">${booking.seriesOccurrences.map((occ, idx) => `<span>${idx + 1}. ${escHtml(new Date(occ.startUtc).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }))}</span>`).join('')}</div>`
        : escHtml(dt.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }));
      manageSummaryGrid.innerHTML = `
        <div class="receipt-cell"><span class="receipt-label">Client &amp; Reference</span><span class="receipt-val">${escHtml(booking.clientName)} · ${escHtml(booking.referenceCode)}</span></div>
        <div class="receipt-cell"><span class="receipt-label">Session</span><span class="receipt-val">${escHtml(booking.sessionTitle)} (${escHtml(priceLabel)})</span></div>
        <div class="receipt-cell"><span class="receipt-label">${isSeries ? 'Series Dates' : 'Scheduled Time'}</span><span class="receipt-val">${timeHtml}</span></div>
        <div class="receipt-cell"><span class="receipt-label">Setting &amp; Coordinates</span><span class="receipt-val">${escHtml(settingLine)}</span></div>
      `;
    }
    renderSessionPrepCard(document.querySelector('#manage-prep-card'), booking.sessionId, booking.prep || null);

    const manageMatrixWrapper = document.querySelector('#manage-matrix-wrapper');
    const managePrintBtn = document.querySelector('#manage-print-rx-btn');
    const managePrintSep = document.querySelector('#manage-print-sep');
    const isMatrixLive = matrixState?.thread?.bridgeMode === 'matrix_live';
    if(manageMatrixWrapper) manageMatrixWrapper.hidden = !isMatrixLive;
    if(managePrintBtn) managePrintBtn.hidden = !isMatrixLive;
    if(managePrintSep) managePrintSep.hidden = !isMatrixLive;

    if(isMatrixLive && matrixState){
      const ls = matrixState.thread?.liveSanctuary;
      if(ls){
        if(manageAudioRoomLink && ls.audioMantraEmbedUrl) manageAudioRoomLink.href = ls.audioMantraEmbedUrl;
        if(manageVideoRoomLink && ls.directRoomUrl) manageVideoRoomLink.href = ls.directRoomUrl;
      }
      renderPinnedRxPlates(manageRxSection, manageRxGrid, matrixState.pinnedPrescriptions || [], 'booking');
      renderMatrixFeed(manageFeed, matrixState.messages || [], 'booking');
      if(manageIdStatus && matrixState.thread?.clientMatrixId){
        manageIdStatus.textContent = `Connected to ${matrixState.thread.clientMatrixId} · Room ${matrixState.thread.matrixRoomId}`;
      }
    }
  }

  async function openManagePortalWithToken(rawToken){
    if(!rawToken || !manageItem) return;
    activeManageToken = rawToken;
    try { localStorage.setItem('meniscus.manage_token', rawToken); } catch {}
    manageItem.hidden = false;
    const ledger = manageItem.closest('.work-ledger');
    if(ledger){
      ledger.querySelectorAll('.ledger-item').forEach(sib => {
        const expand = sib === manageItem;
        sib.classList.toggle('is-expanded', expand);
        sib.querySelector('.ledger-trigger')?.setAttribute('aria-expanded', expand ? 'true' : 'false');
      });
    }
    if(manageLoadingMsg){
      manageLoadingMsg.hidden = false;
      manageLoadingMsg.textContent = 'Opening reservation details...';
    }
    try {
      const res = await fetch('/api/bookings/manage', {
        headers: { Authorization: `Bearer ${rawToken}` }
      });
      const data = await res.json();
      if(!res.ok){
        if(manageLoadingMsg) manageLoadingMsg.textContent = data.error || 'Could not load reservation.';
        return;
      }
      applyManagePortalData(data.booking, data.matrix);
    } catch {
      if(manageLoadingMsg) manageLoadingMsg.textContent = 'Could not reach booking service.';
    }
  }

  window.__openManagePortalWithToken = openManagePortalWithToken;

  document.querySelector('#manage-print-rx-btn')?.addEventListener('click', () => {
    window.print();
  });

  document.querySelector('#manage-refresh-thread-btn')?.addEventListener('click', async event => {
    if(!activeManageToken) return;
    try {
      const res = await fetch('/api/matrix/thread?channel=booking', {
        headers: { Authorization: `Bearer ${activeManageToken}` }
      });
      if(res.ok){
        const state = await res.json();
        activeManageMatrixState = state;
        renderPinnedRxPlates(manageRxSection, manageRxGrid, state.pinnedPrescriptions || [], 'booking');
        renderMatrixFeed(manageFeed, state.messages || [], 'booking');
      }
    } catch {}
    dropFromElement(event.currentTarget, 0.32);
  });

  manageComposeInput?.addEventListener('input', () => {
    clearFieldError(manageComposeInput);
    if(manageComposeStatus){
      manageComposeStatus.textContent = '';
      manageComposeStatus.classList.remove('is-error');
    }
  });

  document.querySelector('#manage-matrix-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    if(!activeManageToken) return;
    const message = manageComposeInput?.value.trim() || '';
    clearFieldError(manageComposeInput);
    if(!message){
      setFieldError(manageComposeInput, 'manage-matrix-status');
      if(manageComposeStatus){
        manageComposeStatus.classList.add('is-error');
        manageComposeStatus.textContent = 'Enter a message before sending.';
      }
      manageComposeInput?.focus();
      return;
    }
    manageComposeInput.value = '';
    try {
      const res = await fetch('/api/matrix/thread/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: activeManageToken,
          message,
          senderName: activeManagedBooking?.clientName || 'Client'
        })
      });
      if(res.ok){
        const state = await res.json();
        activeManageMatrixState = state;
        renderPinnedRxPlates(manageRxSection, manageRxGrid, state.pinnedPrescriptions || [], 'booking');
        renderMatrixFeed(manageFeed, state.messages || [], 'booking');
        if(manageComposeStatus){
          manageComposeStatus.classList.remove('is-error');
          manageComposeStatus.textContent = 'Message sent.';
        }
      } else if(manageComposeStatus){
        manageComposeStatus.classList.add('is-error');
        manageComposeStatus.textContent = 'Could not send message.';
      }
    } catch {
      if(manageComposeStatus){
        manageComposeStatus.classList.add('is-error');
        manageComposeStatus.textContent = 'Could not reach practice thread.';
      }
    }
  });

  manageIdInput?.addEventListener('input', () => clearFieldError(manageIdInput));

  document.querySelector('#manage-connect-matrix-btn')?.addEventListener('click', async event => {
    if(!activeManageToken) return;
    const matrixUserId = manageIdInput?.value.trim() || '';
    clearFieldError(manageIdInput);
    if(!matrixUserId){
      setFieldError(manageIdInput, 'manage-matrix-id-status');
      if(manageIdStatus) manageIdStatus.textContent = 'Enter your Element ID (e.g. @name:matrix.org).';
      manageIdInput?.focus();
      return;
    }
    if(manageIdStatus) manageIdStatus.textContent = `Creating private Matrix room with ${matrixUserId}...`;
    try {
      const res = await fetch('/api/matrix/connect-id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: 'booking',
          token: activeManageToken,
          matrixUserId
        })
      });
      const data = await res.json();
      if(!res.ok){
        setFieldError(manageIdInput, 'manage-matrix-id-status');
        if(manageIdStatus) manageIdStatus.textContent = data.error || 'Could not connect Matrix ID.';
        return;
      }
      if(data.matrix){
        activeManageMatrixState = data.matrix;
        renderPinnedRxPlates(manageRxSection, manageRxGrid, data.matrix.pinnedPrescriptions || [], 'booking');
        renderMatrixFeed(manageFeed, data.matrix.messages || [], 'booking');
      }
      if(manageIdStatus){
        manageIdStatus.textContent = `Invited ${data.matrixUserId} to dedicated Matrix room ${data.dedicatedRoomId}`;
      }
      dropFromElement(event.currentTarget, 0.42);
    } catch {
      if(manageIdStatus) manageIdStatus.textContent = 'Could not reach Matrix bridge.';
    }
  });

  // Self-Serve Rescheduling Calendar inside 00 1:1 Private Client Sanctuary (shared controller)
  const manageCalSheet = document.querySelector('#manage-cal-sheet');
  const manageCalPrev = document.querySelector('#manage-cal-prev');
  const manageCalNext = document.querySelector('#manage-cal-next');
  const manageCalMonth = document.querySelector('#manage-cal-month');
  const manageCalDays = document.querySelector('#manage-cal-days');
  const manageSlotHeading = document.querySelector('#manage-slot-heading');
  const manageSlotList = document.querySelector('#manage-slot-list');
  const manageSlotRecovery = document.querySelector('#manage-slot-recovery');
  const manageTzCaption = document.querySelector('#manage-tz-caption');
  const manageConfirmReschedBtn = document.querySelector('#manage-confirm-resched-btn');

  const reschedCalendar = createAvailabilityCalendarController({
    calSheetEl: manageCalSheet,
    prevBtn: manageCalPrev,
    nextBtn: manageCalNext,
    monthLabelEl: manageCalMonth,
    daysGridEl: manageCalDays,
    slotHeadingEl: manageSlotHeading,
    slotListEl: manageSlotList,
    recoveryEl: manageSlotRecovery,
    statusEl: manageStatus,
    tzCaptionEl: manageTzCaption,
    dateDatasetKey: 'reschedYmd',
    dateAttrName: 'data-resched-ymd',
    slotDatasetKey: 'reschedUtc',
    slotAttrName: 'data-resched-utc',
    useCache: false,
    loadingStatusText: 'Checking reschedule openings...',
    getRequestParams: () => {
      if (!activeManagedBooking) return null;
      return {
        session: activeManagedBooking.sessionId,
        mode: activeManagedBooking.mode,
        headers: { Authorization: `Bearer ${activeManageToken}` }
      };
    },
    onSelectionChange: ({ slotUtc }) => {
      reschedSelectedUtc = slotUtc;
      if (manageConfirmReschedBtn) manageConfirmReschedBtn.disabled = !slotUtc;
    },
    onDrop: (el, strength) => dropFromElement(el, strength)
  });

  manageOpenReschedBtn?.addEventListener('click', () => {
    if(!manageReschedBench) return;
    manageReschedBench.hidden = !manageReschedBench.hidden;
    if(!manageReschedBench.hidden){
      reschedCalendar.resetSelection({ resetMonth: true });
      reschedCalendar.loadMonth();
    } else {
      reschedCalendar.abort();
      reschedCalendar.resetSelection();
    }
  });

  document.querySelector('#manage-cancel-resched-btn')?.addEventListener('click', () => {
    reschedCalendar.abort();
    reschedCalendar.resetSelection();
    if(manageReschedBench) manageReschedBench.hidden = true;
  });

  manageConfirmReschedBtn?.addEventListener('click', async () => {
    if(!activeManageToken || !reschedSelectedUtc) return;
    manageConfirmReschedBtn.disabled = true;
    if(manageStatus){
      manageStatus.classList.remove('is-error');
      manageStatus.textContent = 'Updating reservation...';
    }
    try {
      const res = await fetch('/api/bookings/reschedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: activeManageToken,
          newStartUtc: reschedSelectedUtc
        })
      });
      const data = await res.json();
      if(!res.ok){
        if(manageStatus){
          manageStatus.classList.add('is-error');
          manageStatus.textContent = data.error || 'Could not reschedule.';
        }
        manageConfirmReschedBtn.disabled = false;
        return;
      }
      clearAvailabilityCache();
      reschedCalendar.resetSelection({ resetMonth: true });
      if(manageReschedBench) manageReschedBench.hidden = true;
      applyManagePortalData(data.booking, activeManageMatrixState);
      if(manageStatus){
        manageStatus.classList.remove('is-error');
        manageStatus.textContent = 'Session time updated';
      }
    } catch {
      if(manageStatus){
        manageStatus.classList.add('is-error');
        manageStatus.textContent = 'Could not reach booking service.';
      }
      manageConfirmReschedBtn.disabled = false;
    }
  });
}

initMatrixUiWrapper();

// ============================================================================
// HIDDEN PRACTITIONER QUEUE & SIGNED EMAIL ACTION INTERSTITIAL (#practitioner)
// ============================================================================
function initPractitionerQueue(){
  const pracView = document.querySelector('#practitioner-view');
  if(!pracView) return;

  const SESSION_KEY = 'meniscus.practitioner_key';
  const actionBox = document.querySelector('#prac-action-interstitial');
  const actionKicker = document.querySelector('#prac-action-kicker');
  const actionHeading = document.querySelector('#prac-action-heading');
  const actionExpiry = document.querySelector('#prac-action-expiry');
  const actionSummary = document.querySelector('#prac-action-summary');
  const actionIntake = document.querySelector('#prac-action-intake');
  const actionReasonWrap = document.querySelector('#prac-action-reason-wrap');
  const actionReasonInput = document.querySelector('#prac-action-reason');
  const actionConfirmBtn = document.querySelector('#prac-action-confirm-btn');
  const actionStatus = document.querySelector('#prac-action-status');

  const authBox = document.querySelector('#prac-auth-box');
  const authForm = document.querySelector('#prac-auth-form');
  const secretInput = document.querySelector('#prac-secret-input');
  const authStatus = document.querySelector('#prac-auth-status');
  const queueWrap = document.querySelector('#prac-queue-wrap');
  const queueStatus = document.querySelector('#prac-queue-status');
  const queueList = document.querySelector('#prac-queue-list');
  const waitlistList = document.querySelector('#prac-waitlist-list');
  const refreshBtn = document.querySelector('#prac-refresh-btn');
  const lockBtn = document.querySelector('#prac-lock-btn');

  let activeActionToken = '';
  let activeActionKind = '';
  let activeTab = 'pending_approval';
  let cachedBookings = [];
  let cachedWaitlist = [];
  let countdownTimer = 0;

  function getStoredSecret(){
    try { return sessionStorage.getItem(SESSION_KEY) || ''; } catch { return ''; }
  }
  function setStoredSecret(val){
    try {
      if(val) sessionStorage.setItem(SESSION_KEY, val);
      else sessionStorage.removeItem(SESSION_KEY);
    } catch {}
  }

  function formatHoldCountdown(expiresIso){
    if(!expiresIso) return 'No expiry';
    const diffMs = Date.parse(expiresIso) - Date.now();
    if(!Number.isFinite(diffMs)) return '';
    if(diffMs <= 0) return 'Expired';
    const totalMin = Math.floor(diffMs / 60_000);
    const hrs = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    return hrs > 0 ? `Expires in ${hrs}h ${mins}m` : `Expires in ${mins}m`;
  }

  function formatUtcReadable(iso){
    const d = new Date(iso);
    if(Number.isNaN(d.getTime())) return String(iso || '');
    return d.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
  }

  async function inspectSignedAction(token){
    activeActionToken = token;
    activeActionKind = '';
    if(!actionBox) return;
    actionBox.hidden = false;
    if(actionHeading) actionHeading.textContent = 'Inspecting booking request...';
    if(actionExpiry) actionExpiry.textContent = '';
    if(actionSummary) actionSummary.innerHTML = '';
    if(actionIntake){
      actionIntake.hidden = true;
      actionIntake.textContent = '';
    }
    if(actionReasonWrap) actionReasonWrap.hidden = true;
    if(actionConfirmBtn){
      actionConfirmBtn.disabled = true;
      actionConfirmBtn.textContent = 'Confirm action';
    }
    if(actionStatus){
      actionStatus.classList.remove('is-error');
      actionStatus.textContent = '';
    }

    try {
      const res = await fetch('/api/practitioner/action', {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json().catch(() => ({}));
      if(!res.ok || !data.ok){
        if(actionKicker) actionKicker.textContent = data.expired ? 'Action Link Expired' : 'Invalid Action Link';
        if(actionHeading) actionHeading.textContent = data.error || 'Could not verify this action link.';
        return;
      }

      const b = data.booking;
      activeActionKind = data.action;
      if(actionKicker) actionKicker.textContent = data.action === 'approve' ? 'Signed Approval Confirmation' : 'Signed Decline Confirmation';
      if(actionHeading){
        actionHeading.textContent = data.canExecute
          ? `${data.action === 'approve' ? 'Approve' : 'Decline'} ${b.referenceCode} · ${b.clientName}`
          : `${b.referenceCode} is already ${b.status}`;
      }
      if(actionExpiry){
        actionExpiry.textContent = b.holdExpiresAt
          ? `Hold status: ${b.status} · ${formatHoldCountdown(b.holdExpiresAt)}`
          : `Current status: ${b.status}`;
      }
      if(actionSummary){
        actionSummary.innerHTML = `
          <div class="receipt-cell"><span class="receipt-label">Client</span><span class="receipt-val">${escapeHtmlText(b.clientName)} · ${escapeHtmlText(b.clientEmail)}</span></div>
          <div class="receipt-cell"><span class="receipt-label">Session</span><span class="receipt-val">${escapeHtmlText(b.sessionTitle)} (${b.mode === 'in_person' ? 'In-person' : 'Online'} · ${escapeHtmlText(b.priceFormatted)})</span></div>
          <div class="receipt-cell"><span class="receipt-label">Requested Time</span><span class="receipt-val">${escapeHtmlText(formatUtcReadable(b.startUtc))}</span></div>
          <div class="receipt-cell"><span class="receipt-label">Status</span><span class="receipt-val">${escapeHtmlText(b.status)}</span></div>
        `;
      }
      if(actionIntake){
        const intakeLines = [
          `Intention: ${b.intakeIntention || '(none)'}`,
          b.intakeCareNotes ? `\nCare & Screening:\n${b.intakeCareNotes}` : ''
        ].filter(Boolean).join('\n');
        actionIntake.textContent = intakeLines;
        actionIntake.hidden = false;
      }
      if(actionReasonWrap) actionReasonWrap.hidden = !(data.canExecute && data.action === 'decline');
      if(actionConfirmBtn){
        actionConfirmBtn.disabled = !data.canExecute;
        actionConfirmBtn.textContent = data.action === 'approve' ? 'Confirm approval & notify client' : 'Confirm decline & notify client';
      }
    } catch {
      if(actionHeading) actionHeading.textContent = 'Could not reach booking service to inspect this link.';
    }
  }

  actionConfirmBtn?.addEventListener('click', async () => {
    if(!activeActionToken || !activeActionKind) return;
    actionConfirmBtn.disabled = true;
    if(actionStatus){
      actionStatus.classList.remove('is-error');
      actionStatus.textContent = activeActionKind === 'approve' ? 'Approving booking...' : 'Declining booking...';
    }
    try {
      const res = await fetch('/api/practitioner/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: activeActionToken,
          reason: actionReasonInput?.value.trim() || ''
        })
      });
      const data = await res.json().catch(() => ({}));
      if(!res.ok){
        if(actionStatus){
          actionStatus.classList.add('is-error');
          actionStatus.textContent = data.error || 'Could not process action.';
        }
        return;
      }
      activeActionToken = '';
      if(actionReasonWrap) actionReasonWrap.hidden = true;
      if(actionStatus){
        actionStatus.classList.remove('is-error');
        actionStatus.textContent = activeActionKind === 'approve'
          ? `Approved ${data.booking?.referenceCode || ''} — confirmation email & calendar invite dispatched.`
          : `Declined ${data.referenceCode || ''} — cancellation email dispatched.`;
      }
      if(actionHeading){
        actionHeading.textContent = activeActionKind === 'approve' ? 'Booking approved.' : 'Booking declined.';
      }
      try { history.replaceState(null, '', '#practitioner'); } catch {}
      if(getStoredSecret()) loadPractitionerQueue();
    } catch {
      if(actionStatus){
        actionStatus.classList.add('is-error');
        actionStatus.textContent = 'Network error while executing action.';
      }
    }
  });

  function renderQueueList(){
    if(!queueList || !waitlistList) return;
    const showWaitlist = activeTab === 'waitlist';
    queueList.hidden = showWaitlist;
    waitlistList.hidden = !showWaitlist;

    if(showWaitlist){
      if(!cachedWaitlist.length){
        waitlistList.innerHTML = `<p class="ledger-desc">No 1:1 waitlist entries yet.</p>`;
        return;
      }
      waitlistList.innerHTML = cachedWaitlist.map(w => `
        <article class="prac-booking-item">
          <div class="prac-booking-head">
            <span class="prac-booking-title">${escapeHtmlText(w.client_name)} · ${escapeHtmlText(w.session_id)} (${w.mode === 'in_person' ? 'In-person' : 'Online'})</span>
            <span class="prac-booking-meta">${escapeHtmlText(w.status)} · ${escapeHtmlText(formatUtcReadable(w.created_at))}</span>
          </div>
          <div class="prac-booking-meta">${escapeHtmlText(w.client_email)}${w.client_phone ? ` · ${escapeHtmlText(w.client_phone)}` : ''} · Days: ${escapeHtmlText(w.preferred_days || 'Any')} · Time: ${escapeHtmlText(w.preferred_time || 'flexible')}</div>
          ${w.notes ? `<div class="prac-intake-box">${escapeHtmlText(w.notes)}</div>` : ''}
        </article>
      `).join('');
      return;
    }

    const filtered = cachedBookings.filter(b => b.status === activeTab);
    if(!filtered.length){
      queueList.innerHTML = `<p class="ledger-desc">No ${escapeHtmlText(activeTab.replace('_', ' '))} bookings right now.</p>`;
      return;
    }

    queueList.innerHTML = filtered.map(b => {
      const isPending = b.status === 'pending_approval';
      const expiryHtml = isPending && b.hold_expires_at
        ? `<span class="prac-expiry-badge" data-prac-expiry="${escapeHtmlText(b.hold_expires_at)}">${escapeHtmlText(formatHoldCountdown(b.hold_expires_at))}</span>`
        : '';
      return `
        <article class="prac-booking-item" data-prac-booking-id="${escapeHtmlText(b.id)}">
          <div class="prac-booking-head">
            <span class="prac-booking-title">${escapeHtmlText(b.reference_code)} · ${escapeHtmlText(b.client_name)} — ${escapeHtmlText(b.session_title)}</span>
            ${expiryHtml}
          </div>
          <div class="prac-booking-meta">
            ${escapeHtmlText(formatUtcReadable(b.start_utc))} · ${b.mode === 'in_person' ? 'In-person' : 'Online'} · ${escapeHtmlText(b.client_email)}${b.client_phone ? ` · ${escapeHtmlText(b.client_phone)}` : ''}
          </div>
          <div class="prac-intake-box">Intention: ${escapeHtmlText(b.intake_intention || '(none)')}${b.intake_care_notes ? `\n\nCare & Screening:\n${escapeHtmlText(b.intake_care_notes)}` : ''}</div>
          ${isPending ? `
            <div class="brief-actions">
              <button type="button" class="note-action note-release" data-prac-approve="${escapeHtmlText(b.id)}">Approve</button>
              <span class="action-sep" aria-hidden="true">·</span>
              <button type="button" class="note-action" data-prac-toggle-decline="${escapeHtmlText(b.id)}">Decline…</button>
            </div>
            <div class="prac-decline-box" data-prac-decline-box="${escapeHtmlText(b.id)}" hidden>
              <textarea rows="2" class="matrix-compose-input" data-prac-decline-reason="${escapeHtmlText(b.id)}" placeholder="Optional note for cancellation email..."></textarea>
              <div class="brief-actions">
                <button type="button" class="note-action note-release" data-prac-confirm-decline="${escapeHtmlText(b.id)}">Confirm decline</button>
              </div>
            </div>
          ` : ''}
        </article>
      `;
    }).join('');

    queueList.querySelectorAll('[data-prac-approve]').forEach(btn => {
      btn.addEventListener('click', () => handleQueueApprove(btn.dataset.pracApprove, btn));
    });
    queueList.querySelectorAll('[data-prac-toggle-decline]').forEach(btn => {
      btn.addEventListener('click', () => {
        const box = queueList.querySelector(`[data-prac-decline-box="${btn.dataset.pracToggleDecline}"]`);
        if(box) box.hidden = !box.hidden;
      });
    });
    queueList.querySelectorAll('[data-prac-confirm-decline]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.pracConfirmDecline;
        const reasonEl = queueList.querySelector(`[data-prac-decline-reason="${id}"]`);
        handleQueueDecline(id, reasonEl?.value.trim() || '', btn);
      });
    });
  }

  async function handleQueueApprove(bookingId, btn){
    const secret = getStoredSecret();
    if(!secret) return;
    if(btn) btn.disabled = true;
    if(queueStatus){
      queueStatus.classList.remove('is-error');
      queueStatus.textContent = 'Approving hold...';
    }
    try {
      const res = await fetch('/api/practitioner/bookings/approve', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${secret}`
        },
        body: JSON.stringify({ bookingId })
      });
      const data = await res.json().catch(() => ({}));
      if(!res.ok){
        if(queueStatus){
          queueStatus.classList.add('is-error');
          queueStatus.textContent = data.error || 'Could not approve booking.';
        }
        if(btn) btn.disabled = false;
        return;
      }
      if(queueStatus) queueStatus.textContent = `Approved ${data.booking?.referenceCode || bookingId}.`;
      await loadPractitionerQueue();
    } catch {
      if(queueStatus){
        queueStatus.classList.add('is-error');
        queueStatus.textContent = 'Could not reach server.';
      }
      if(btn) btn.disabled = false;
    }
  }

  async function handleQueueDecline(bookingId, reason, btn){
    const secret = getStoredSecret();
    if(!secret) return;
    if(btn) btn.disabled = true;
    if(queueStatus){
      queueStatus.classList.remove('is-error');
      queueStatus.textContent = 'Declining hold...';
    }
    try {
      const res = await fetch('/api/practitioner/bookings/cancel', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${secret}`
        },
        body: JSON.stringify({ bookingId, reason })
      });
      const data = await res.json().catch(() => ({}));
      if(!res.ok){
        if(queueStatus){
          queueStatus.classList.add('is-error');
          queueStatus.textContent = data.error || 'Could not decline booking.';
        }
        if(btn) btn.disabled = false;
        return;
      }
      if(queueStatus) queueStatus.textContent = `Declined ${data.referenceCode || bookingId}.`;
      await loadPractitionerQueue();
    } catch {
      if(queueStatus){
        queueStatus.classList.add('is-error');
        queueStatus.textContent = 'Could not reach server.';
      }
      if(btn) btn.disabled = false;
    }
  }

  function startCountdownRefresh(){
    clearInterval(countdownTimer);
    countdownTimer = setInterval(() => {
      document.querySelectorAll('[data-prac-expiry]').forEach(el => {
        el.textContent = formatHoldCountdown(el.dataset.pracExpiry);
      });
    }, 30_000);
  }

  function lockPractitionerQueue(){
    setStoredSecret('');
    cachedBookings = [];
    cachedWaitlist = [];
    clearInterval(countdownTimer);
    countdownTimer = 0;
    if(secretInput) secretInput.value = '';
    if(queueWrap) queueWrap.hidden = true;
    if(authBox) authBox.hidden = false;
    if(queueList) queueList.innerHTML = '';
    if(waitlistList) waitlistList.innerHTML = '';
    if(authStatus){
      authStatus.classList.remove('is-error');
      authStatus.textContent = 'Queue locked and cleared from this tab.';
    }
  }

  async function loadPractitionerQueue(candidateSecret = null){
    const secret = candidateSecret || getStoredSecret();
    if(!secret){
      if(authBox) authBox.hidden = false;
      if(queueWrap) queueWrap.hidden = true;
      return false;
    }
    if(queueStatus){
      queueStatus.classList.remove('is-error');
      queueStatus.textContent = 'Loading queue...';
    }
    try {
      const res = await fetch('/api/practitioner/bookings?status=all&limit=100', {
        headers: { Authorization: `Bearer ${secret}` }
      });
      const data = await res.json().catch(() => ({}));
      if(!res.ok){
        if(res.status === 401 || res.status === 403){
          setStoredSecret('');
          if(authBox) authBox.hidden = false;
          if(queueWrap) queueWrap.hidden = true;
          if(authStatus){
            authStatus.classList.add('is-error');
            authStatus.textContent = data.error || 'Invalid practitioner passcode.';
          }
        }
        return false;
      }
      setStoredSecret(secret);
      cachedBookings = data.bookings || [];
      cachedWaitlist = data.waitlist || [];
      if(authBox) authBox.hidden = true;
      if(queueWrap) queueWrap.hidden = false;
      if(authStatus) authStatus.textContent = '';
      const pendingCount = cachedBookings.filter(b => b.status === 'pending_approval').length;
      if(queueStatus) queueStatus.textContent = `${pendingCount} pending hold${pendingCount === 1 ? '' : 's'} · ${cachedWaitlist.length} waitlist`;
      renderQueueList();
      startCountdownRefresh();
      return true;
    } catch {
      if(authStatus){
        authStatus.classList.add('is-error');
        authStatus.textContent = 'Could not reach booking service.';
      }
      return false;
    }
  }

  authForm?.addEventListener('submit', async event => {
    event.preventDefault();
    const secret = secretInput?.value.trim() || '';
    if(!secret){
      if(authStatus){
        authStatus.classList.add('is-error');
        authStatus.textContent = 'Enter your practitioner passcode.';
      }
      secretInput?.focus();
      return;
    }
    if(authStatus){
      authStatus.classList.remove('is-error');
      authStatus.textContent = 'Verifying...';
    }
    const ok = await loadPractitionerQueue(secret);
    if(ok && secretInput) secretInput.value = '';
  });

  document.querySelectorAll('#prac-status-tabs [data-prac-tab]').forEach(tab => {
    tab.addEventListener('click', () => {
      activeTab = tab.dataset.pracTab || 'pending_approval';
      document.querySelectorAll('#prac-status-tabs [data-prac-tab]').forEach(t => {
        const active = t === tab;
        t.classList.toggle('is-selected', active);
        t.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      renderQueueList();
    });
  });

  refreshBtn?.addEventListener('click', () => loadPractitionerQueue());
  lockBtn?.addEventListener('click', () => lockPractitionerQueue());

  window.__openPractitionerView = ({ actionToken = '' } = {}) => {
    if(actionToken){
      inspectSignedAction(actionToken);
    } else if(actionBox){
      actionBox.hidden = true;
    }
    if(getStoredSecret()){
      loadPractitionerQueue();
    } else {
      if(authBox) authBox.hidden = false;
      if(queueWrap) queueWrap.hidden = true;
    }
  };
}

initPractitionerQueue();

try { setup(); } catch(error) { console.error('Meniscus renderer:', error); canvas.hidden = true; }
window.addEventListener('popstate', syncHash);
window.addEventListener('hashchange', syncHash);
syncHash();
hasBooted = true;
resize(false);
sync();
scheduleArrivalBloom();
console.info('Meniscus: refracted golden sunbeam, session optical regimes, pitch-coupled cymatics, analytical rail lock; VSync 15-30 fps.');
