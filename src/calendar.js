import { localDateKey, monthPhases } from './astronomy.js';
import { byId, clamp, escapeHTML as esc, formatDate, fullDate, timeText } from './format.js';
import { icon, phaseGlyph } from './graphics.js';

export class PhaseCalendar {
  constructor() {
    this.key = null;
    this.zone = null;
    this.days = [];
    byId('month-days').addEventListener('keydown',event => this.moveFocus(event));
    let start;
    const grid = byId('month-days');
    grid.addEventListener('touchstart',event => {
      start = event.touches.length === 1 ? { x:event.touches[0].clientX, y:event.touches[0].clientY } : null;
    },{ passive:true });
    grid.addEventListener('touchend',event => {
      if (!start || !event.changedTouches.length) return;
      const dx = event.changedTouches[0].clientX - start.x, dy = event.changedTouches[0].clientY - start.y;
      if (Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.8) {
        if (event.cancelable) event.preventDefault();
        this.step(dx > 0 ? -1 : 1);
      }
      start = null;
    },{ passive:false });
    grid.addEventListener('touchcancel',() => { start = null; },{ passive:true });
  }

  open(date, location, reset = false) {
    if (!this.key || this.zone !== location.timeZone || reset) this.key = localDateKey(date,location.timeZone);
    this.zone = location.timeZone;
    this.location = location;
    byId('calendar-location').textContent = location.name + (location.source === 'reference' ? ' reference location' : '') + ' · ' + location.timeZone.replaceAll('_',' ');
    this.render();
  }

  step(amount) {
    const [year,month,day] = this.key.split('-').map(Number);
    const target = new Date(Date.UTC(year,month - 1 + amount,1,12));
    const targetYear = target.getUTCFullYear(), targetMonth = target.getUTCMonth() + 1;
    if (targetYear < 1 || targetYear > 9999) return;
    const days = monthPhases(targetYear,targetMonth,this.zone);
    this.key = days[Math.min(day,days.length) - 1].key;
    this.render();
  }

  select(key, focus = false) {
    this.key = key;
    this.render();
    if (focus) byId('month-days').querySelector('[aria-pressed="true"]')?.focus({ preventScroll:true });
  }

  moveFocus(event) {
    if (!event.target.closest('.day-cell')) return;
    const day = new Date(this.key + 'T12:00:00Z');
    const weekday = (day.getUTCDay() + 6) % 7;
    const offsets = { ArrowLeft:-1, ArrowRight:1, ArrowUp:-7, ArrowDown:7, Home:-weekday, End:6-weekday };
    if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault(); this.step(event.key === 'PageUp' ? -1 : 1);
      byId('month-days').querySelector('[aria-pressed="true"]')?.focus({ preventScroll:true });
    } else if (Object.hasOwn(offsets,event.key)) {
      event.preventDefault(); day.setUTCDate(day.getUTCDate() + offsets[event.key]);
      if (day.getUTCFullYear() >= 1 && day.getUTCFullYear() <= 9999) this.select(day.toISOString().slice(0,10),true);
    }
  }

  render() {
    const [year,month] = this.key.split('-').map(Number);
    this.days = monthPhases(year,month,this.zone);
    const selected = this.days.find(day => day.key === this.key) || this.days[0];
    const monthLabel = formatDate(selected.date,this.zone,{ month:'long',year:'numeric' });
    byId('month-label').textContent = monthLabel;
    const offset = (new Date(this.days[0].key + 'T12:00:00Z').getUTCDay() + 6) % 7;
    const today = localDateKey(new Date(),this.zone);
    const buttons = this.days.map(day => {
      const chosen = day.key === this.key, isToday = day.key === today;
      const label = (isToday ? 'Today, ' : '') + fullDate(day.date,this.zone) + ', ' + day.phase;
      return '<button class="day-cell' + (isToday ? ' is-today' : '') + (day.event ? ' has-event' : '') +
        '" aria-label="' + esc(label) + '" aria-pressed="' + chosen + '" ' + (isToday ? 'aria-current="date" ' : '') +
        'tabindex="' + (chosen ? '0' : '-1') + '" data-action="pick-day" data-key="' + day.key + '">' +
        phaseGlyph(day.event?.phaseAngle ?? day.phaseAngle) + '<span class="day-numeral">' + day.day + '</span></button>';
    });
    byId('month-days').innerHTML = '<span aria-hidden="true"></span>'.repeat(offset) + buttons.join('');
    const angle = selected.event?.phaseAngle ?? selected.phaseAngle;
    this.observationTime = selected.event?.time || selected.date;
    const eventText = selected.event ? selected.event.phase : 'Local noon';
    const valueTime = timeText(this.observationTime,this.zone);
    byId('calendar-detail').innerHTML = '<div class="eyebrow"><i></i>Selected day</div><div class="large-glyph">' + phaseGlyph(angle) +
      '</div><h2>' + esc(selected.phase) + '</h2><p class="detail-date">' + esc(fullDate(selected.date,this.zone)) +
      '</p><dl class="detail-facts"><div><dt>Illumination at noon</dt><dd>' + selected.illumination.toFixed(1) +
      '%</dd></div><div><dt>' + esc(eventText) + '</dt><dd>' + esc(valueTime) +
      '</dd></div></dl><button class="primary-button" data-action="open-calendar-date">' + icon('scope') + 'View in observatory</button>';
  }
}
