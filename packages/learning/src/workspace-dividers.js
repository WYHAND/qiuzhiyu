const STORAGE_KEY = 'qzy-workspace-widths';

const LAYOUTS = {
  wide: {
    axis: 'x',
    panels: ['tutor', 'editor', 'result'],
    shares: ['--qzy-tutor-share', '--qzy-editor-share', '--qzy-result-share'],
    minimums: ['--qzy-tutor-min', '--qzy-editor-min', '--qzy-result-min'],
  },
  compactWidth: {
    axis: 'x',
    panels: ['tutor', 'editor'],
    shares: ['--qzy-compact-tutor-share', '--qzy-compact-right-share'],
    minimums: ['--qzy-tutor-min', '--qzy-editor-min'],
  },
  compactHeight: {
    axis: 'y',
    panels: ['editor', 'result'],
    shares: ['--qzy-compact-editor-share', '--qzy-compact-result-share'],
    minimums: ['--qzy-editor-min-height', '--qzy-result-min-height'],
  },
};

function layoutFor(mode, divider) {
  if (mode === 'wide') return 'wide';
  if (mode === 'compact') return divider.dataset.divider === 'tutor' ? 'compactWidth' : 'compactHeight';
  return null;
}

export class WorkspaceDividers {
  constructor(workspace, { onDragStart, onDragEnd }) {
    this.workspace = workspace;
    this.onDragStart = onDragStart;
    this.onDragEnd = onDragEnd;
    this.dividers = [...workspace.querySelectorAll('[data-divider]')];
    this.panels = Object.fromEntries([...workspace.querySelectorAll('[data-resize-pane]')]
      .map(panel => [panel.dataset.resizePane, panel]));
    this.shares = {};
    this.events = new AbortController();

    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      for (const [name, layout] of Object.entries(LAYOUTS)) {
        const shares = saved?.[name];
        if (Array.isArray(shares) && shares.length === layout.panels.length &&
            shares.every(share => Number.isFinite(share) && share > 0 && share <= 1)) {
          this.setShares(name, shares);
        }
      }
    } catch { /* Use the default layout if stored preferences are unavailable. */ }

    const options = { signal: this.events.signal };
    for (const divider of this.dividers) {
      divider.addEventListener('pointerdown', event => this.begin(divider, event), options);
      divider.addEventListener('pointermove', event => this.move(event), options);
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        divider.addEventListener(type, event => {
          if (event.pointerId === this.drag?.id) this.finish();
        }, options);
      }
      divider.addEventListener('keydown', event => this.onKeydown(divider, event), options);
    }
    window.addEventListener('blur', () => this.finish(), options);
    window.addEventListener('resize', () => this.finish(), options);
    this.refresh();
  }

  get dragging() { return !!this.drag; }

  measure(divider) {
    const style = getComputedStyle(this.workspace);
    const name = layoutFor(style.getPropertyValue('--qzy-workspace-mode').trim(), divider);
    if (!name) return null;
    const layout = LAYOUTS[name];
    const dimension = layout.axis === 'x' ? 'width' : 'height';
    const sizes = layout.panels.map(panel => this.panels[panel].getBoundingClientRect()[dimension]);
    const minimums = layout.minimums.map(property => {
      const pixels = Number.parseFloat(style.getPropertyValue(property));
      if (layout.axis === 'x') return pixels;
      const percent = Number.parseFloat(style.getPropertyValue(property + '-percent'));
      return Math.min(pixels, this.workspace.clientHeight * percent / 100);
    });
    const before = name === 'wide' && divider.dataset.divider === 'result' ? 1 : 0;
    return { divider, name, axis: layout.axis, sizes, before, minimums };
  }

  describe({ divider, axis, sizes, before, minimums }) {
    const pairSize = sizes[before] + sizes[before + 1];
    divider.setAttribute('aria-orientation', axis === 'x' ? 'vertical' : 'horizontal');
    divider.setAttribute('aria-valuemin', String(Math.round(minimums[before])));
    divider.setAttribute('aria-valuemax', String(Math.round(pairSize - minimums[before + 1])));
    divider.setAttribute('aria-valuenow', String(Math.round(sizes[before])));
  }

  refresh() {
    if (this.drag) return;
    for (const divider of this.dividers) {
      const range = this.measure(divider);
      if (range) this.describe(range);
    }
  }

  begin(divider, event) {
    if (this.drag || event.button !== 0 || !event.isPrimary) return;
    const range = this.measure(divider);
    if (!range) return;
    event.preventDefault();
    divider.focus({ preventScroll: true });
    divider.setPointerCapture(event.pointerId);
    this.drag = {
      ...range,
      id: event.pointerId,
      start: range.axis === 'x' ? event.clientX : event.clientY,
      appliedDelta: 0,
    };
    this.workspace.dataset.resizing = range.axis;
    divider.classList.add('qzy-divider-active');
    this.onDragStart();
  }

  move(event) {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.id) return;
    const position = drag.axis === 'x' ? event.clientX : event.clientY;
    this.resize(drag, position - drag.start);
  }

  finish(notify = true) {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    delete this.workspace.dataset.resizing;
    drag.divider.classList.remove('qzy-divider-active');
    if (drag.divider.hasPointerCapture(drag.id)) drag.divider.releasePointerCapture(drag.id);
    if (drag.appliedDelta !== 0) this.persist();
    if (notify) {
      this.refresh();
      this.onDragEnd();
    }
  }

  resize(range, delta) {
    const { sizes, minimums, before, name } = range;
    const adjusted = Math.max(minimums[before] - sizes[before], Math.min(delta, sizes[before + 1] - minimums[before + 1]));
    if (Math.abs(adjusted - (range.appliedDelta || 0)) < 0.5) return false;
    range.appliedDelta = adjusted;
    const resized = [...sizes];
    resized[before] += adjusted;
    resized[before + 1] -= adjusted;
    const total = sizes.reduce((sum, size) => sum + size, 0);
    this.setShares(name, resized.map(size => size / total));
    this.describe({ ...range, sizes: resized });
    return true;
  }

  onKeydown(divider, event) {
    const range = this.measure(divider);
    if (!range || this.drag) return;
    const arrows = range.axis === 'x' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    const direction = arrows.indexOf(event.key);
    if (direction < 0) return;
    event.preventDefault();
    const step = event.shiftKey ? 32 : 12;
    if (this.resize(range, direction === 0 ? -step : step)) this.persist();
  }

  setShares(name, shares) {
    this.shares[name] = shares;
    LAYOUTS[name].shares.forEach((property, index) => {
      this.workspace.style.setProperty(property, String(shares[index] * 100) + 'fr');
    });
  }

  persist() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.shares)); }
    catch { /* Resizing still works for the current window. */ }
  }

  dispose() {
    this.finish(false);
    this.events.abort();
  }
}