/**
 * After a crash: what happened and how hard (from the aircraft's `crash` event, which keeps the
 * impact values; the state readouts show the wreck at rest), with a "Fly again" button.
 * Hidden while the pause screen is up. Drag still looks around the wreck behind it.
 */
import type { Aircraft } from '../core/contracts';
import { FEET_PER_METER, KNOTS_PER_MPS, MPH_PER_MPS } from '../core/geo';
import { settings } from '../core/settings';
import type { GameInput } from '../input/gameInput';
import { keyLabel, keys, onKeysChange } from '../input/keyBindings';

interface Impact {
  reason: string;
  airspeed: number;
  verticalSpeed: number;
}

export class CrashScreen {
  private readonly el: HTMLElement;
  private impact: Impact | null = null;
  private shownFor: Impact | null = null;
  private shownUnits = '';

  constructor(
    root: HTMLElement,
    private readonly aircraft: Aircraft,
    input: GameInput,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'crash';
    this.el.innerHTML = `
      <div class="crash-card" role="alertdialog" aria-labelledby="crashWhy">
        <div class="crash-eyebrow">Crashed</div>
        <div class="crash-why" id="crashWhy" data-why></div>
        <div class="crash-impact" data-impact></div>
        <div class="crash-actions">
          <button class="btn primary" data-again>Fly again</button>
          <span class="crash-hint" data-hint></span>
        </div>
      </div>`;
    root.appendChild(this.el);
    this.el.querySelector('[data-again]')!.addEventListener('click', () => input.trigger('reset'));
    // The keys it names follow the Keys tab.
    const hint = () => {
      const kbd = (codes: string[]) => codes.map((c) => `<kbd>${keyLabel(c)}</kbd>`).join(' ');
      const again = [...keys.reset.slice(0, 1).map((c) => kbd([c])), '<kbd>View</kbd>'].join(' or ');
      const look = keys.camera.length ? ` · ${kbd(keys.camera.slice(0, 1))} to look at the wreck` : '';
      this.el.querySelector('[data-hint]')!.innerHTML = again + look;
    };
    onKeysChange(hint);
    hint();
  }

  /** Call once per frame, after physics. */
  update(paused: boolean): void {
    for (const e of this.aircraft.events) {
      if (e.type === 'crash') this.impact = { reason: e.reason, airspeed: e.airspeed, verticalSpeed: e.verticalSpeed };
    }
    const s = this.aircraft.state;
    if (!s.crashed) this.impact = null;
    // A crash with no event seen (e.g. crashed before this screen existed): use the state's reason.
    if (s.crashed && !this.impact) this.impact = { reason: s.crashReason, airspeed: Number.NaN, verticalSpeed: Number.NaN };

    const show = this.impact !== null && !paused;
    this.el.classList.toggle('on', show);
    if (!show || !this.impact) return;
    if (this.shownFor === this.impact && this.shownUnits === settings.speedUnits) return;
    this.shownFor = this.impact;
    this.shownUnits = settings.speedUnits;
    this.fill(this.impact);
  }

  private fill(i: Impact): void {
    this.el.querySelector('[data-why]')!.textContent = i.reason || 'Crashed';
    const mph = settings.speedUnits === 'mph';
    const parts: string[] = [];
    if (Number.isFinite(i.airspeed)) {
      parts.push(`${Math.round(i.airspeed * (mph ? MPH_PER_MPS : KNOTS_PER_MPS))} ${mph ? 'mph' : 'kn'}`);
    }
    if (Number.isFinite(i.verticalSpeed)) {
      const fpm = Math.round((i.verticalSpeed * FEET_PER_METER * 60) / 10) * 10;
      parts.push(fpm < 0 ? `${Math.abs(fpm).toLocaleString('en-US')} fpm down` : `${fpm.toLocaleString('en-US')} fpm up`);
    }
    this.el.querySelector('[data-impact]')!.textContent = parts.length ? `Impact at ${parts.join(', ')}` : '';
  }
}
