/**
 * The current activity on screen: a card under the camera label with where to go next and the
 * clock, and a results card when it's done (Try again / Next marina / Free flight).
 * Crashes are left to the crash screen.
 */
import type { Activities } from '../activities/activities';
import { formatTime } from '../activities/activity';
import type { GameInput } from '../input/gameInput';

export class ActivityPanel {
  private readonly card: HTMLElement;
  private readonly results: HTMLElement;
  private shown = '';

  constructor(
    frame: HTMLElement,
    hudRoot: HTMLElement,
    private readonly activities: Activities,
    private readonly input: GameInput,
  ) {
    this.card = document.createElement('div');
    this.card.className = 'act-card';
    frame.appendChild(this.card);

    this.results = document.createElement('div');
    this.results.className = 'act-results';
    hudRoot.appendChild(this.results);
    this.results.addEventListener('click', (e) => {
      const action = (e.target as HTMLElement).closest('button')?.dataset.do;
      if (action === 'again') this.input.trigger('reset');
      if (action === 'next') {
        this.activities.select(this.activities.nextLandingId());
        this.input.trigger('reset');
      }
      if (action === 'free') this.activities.select('free');
    });
  }

  update(paused: boolean, crashed: boolean): void {
    const st = this.activities.status();
    const r = st?.result;
    // Cheap change check: rebuild the DOM only when the text would differ.
    const key = st
      ? `${st.title}|${st.lines.join('|')}|${st.timer !== undefined ? formatTime(st.timer) : ''}|${r ? r.headline + r.score : ''}|${paused}|${crashed}`
      : '';
    if (key === this.shown) return;
    this.shown = key;

    this.card.classList.toggle('on', !!st && !r);
    // A crash has its own screen; any other end (a finish, a missed gap) gets the results card.
    this.results.classList.toggle('on', !!r && !paused && !crashed);
    if (!st) return;
    if (!r) {
      this.card.innerHTML = `
        <div class="act-top"><span class="act-title"></span>${st.timer !== undefined ? `<span class="act-timer">${formatTime(st.timer)}</span>` : ''}</div>
        ${st.lines.map(() => '<div class="act-line"></div>').join('')}`;
      this.card.querySelector('.act-title')!.textContent = st.title;
      this.card.querySelectorAll('.act-line').forEach((el, i) => (el.textContent = st.lines[i]));
      return;
    }
    const landing = this.activities.id.startsWith('landing:');
    this.results.innerHTML = `
      <div class="act-res-card">
        <div class="act-res-title"></div>
        <div class="act-res-headline"></div>
        <div class="act-res-score"><b></b><span></span></div>
        <div class="act-res-detail"></div>
        <div class="act-res-actions">
          <button class="btn primary" data-do="again">Try again</button>
          ${landing ? '<button class="btn" data-do="next">Next marina</button>' : ''}
          <button class="btn" data-do="free">Free flight</button>
        </div>
      </div>`;
    const q = (s: string) => this.results.querySelector<HTMLElement>(s)!;
    q('.act-res-title').textContent = st.title;
    q('.act-res-headline').textContent = r.headline;
    q('.act-res-score b').textContent = r.score ?? '';
    q('.act-res-score span').textContent = r.best ?? '';
    for (const line of r.detail) {
      const d = document.createElement('div');
      d.textContent = line;
      q('.act-res-detail').appendChild(d);
    }
  }
}
