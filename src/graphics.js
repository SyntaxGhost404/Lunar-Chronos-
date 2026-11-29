const drawings = {
  scope: '<path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4"/><circle cx="12" cy="12" r="4"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="16" rx="2.2"/><path d="M7.5 3v4m9-4v4M4 10h16m-11 4h.01m4 0h.01m3 0h.01m-7 3h.01m4 0h.01"/>',
  pin: '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.4"/>',
  down: '<path d="m7 10 5 5 5-5"/>', left: '<path d="m14.5 6-6 6 6 6"/>', right: '<path d="m9.5 6 6 6-6 6"/>',
  clock: '<circle cx="12" cy="12" r="8.6"/><path d="M12 6.8V12l3.5 2"/>',
  half: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17m0-17a11 11 0 0 1 0 17"/>',
  age: '<path d="M18 5A8.6 8.6 0 1 1 5 9m-.4-4v4.5h4.5M12 7v5l3 1.8"/>',
  distance: '<circle cx="5" cy="7" r="2.3"/><circle cx="19" cy="17" r="2.3"/><path d="m9 10 6 4m-8 0L4 19m16-14-3 5"/>',
  moon: '<path d="M20 14.7A8.7 8.7 0 0 1 9.2 3.8 8.7 8.7 0 1 0 20 14.7Z"/>',
  orbit: '<circle cx="12" cy="12" r="6.2"/><ellipse cx="12" cy="12" rx="11" ry="3.4" transform="rotate(-32 12 12)"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5m0-9h.01"/>',
  expand: '<path d="M8.5 4H4v4.5M15.5 4H20v4.5M4 15.5V20h4.5m7 0H20v-4.5"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  compass: '<circle cx="12" cy="12" r="8.5"/><path d="m15.7 8.3-2.3 5.1-5.1 2.3 2.3-5.1 5.1-2.3Z"/>',
  signal: '<path d="M3 17v3m4-7v7m4-11v11m4-15v15"/>',
  aperture: '<path d="M6 2H3v4m15-4h3v4M3 18v4h3m15-4v4h-3"/><circle cx="12" cy="12" r="5.5"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3"/>',
  retry: '<path d="M20 6v5h-5m4.2-3.5A8 8 0 1 0 20 15"/>',
  rise: '<path d="M2 18h20M5 15c1.3-4.1 4-6.2 7-6.2s5.8 2.1 7 6.2M12 7V2m-3 3 3-3 3 3"/>',
  set: '<path d="M2 18h20M5 15c1.3-4.1 4-6.2 7-6.2s5.8 2.1 7 6.2M12 2v5m-3-3 3 3 3-3"/>',
  transit: '<path d="M2 19h20M4 15c1.3-2.4 2.5-4.2 4-5.2m8 0c1.6 1.1 2.9 2.9 4 5.2"/><circle cx="12" cy="7.5" r="2.8"/>',
  above: '<path d="M3 17h18m-13-4 4-4 4 4m-4-4v8"/>',
  below: '<path d="M3 7h18m-13 5 4 4 4-4m-4 4V7"/>',
  target: '<circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>',
  search: '<circle cx="10.6" cy="10.6" r="6.5"/><path d="m15.5 15.5 4.8 4.8"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>',
  link: '<path d="M14 4h6v6m0-6L10 14m7 0v4.5a1 1 0 0 1-1 1H5.5a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1H10"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  database: '<ellipse cx="12" cy="5.3" rx="7.5" ry="3"/><path d="M4.5 5.3v12.9c0 4 15 4 15 0V5.3M4.5 12c0 4 15 4 15 0"/>',
  tilt: '<path d="M2 18h20M4 17 17 5m-6 1 6-1-1 6"/>',
  sun: '<path d="M2 19h20M6.5 19a5.5 5.5 0 0 1 11 0M12 5.5V9m-7 3.2 2.3 1.4m11.7-1.4-2.3 1.4M7.6 7.9l1.8 2.4m7-2.4-1.8 2.4"/>',
  cloud: '<path d="M7.4 18.5h9.4a3.9 3.9 0 0 0 .4-7.8 5.4 5.4 0 0 0-10.5 1.2 3.3 3.3 0 0 0 .7 6.6Z"/>',
  wave: '<path d="M2.5 9.5c2.4 0 2.4-2 4.75-2s2.4 2 4.75 2 2.4-2 4.75-2 2.4 2 4.75 2M2.5 15.5c2.4 0 2.4-2 4.75-2s2.4 2 4.75 2 2.4-2 4.75-2 2.4 2 4.75 2"/>',
  aurora: '<path d="M3 20h18M5 20c.4-5.5 1.2-10 3-15m3 15c.3-5 1-9 2.8-13.5M17 20c.2-4 .8-7.5 2.5-11"/>',
  dish: '<path d="M4.6 8.4a9 9 0 0 0 11 11L4.6 8.4Z"/><path d="m10.1 13.9 4.4-4.4m1.7-3.2a3.4 3.4 0 0 1 3.5 3.5m-3.4-6.6a6.6 6.6 0 0 1 6.6 6.6M6.5 21.5h7"/>',
  eclipse: '<circle cx="9.5" cy="12" r="6.5"/><path d="M13.2 6.6a6.5 6.5 0 1 1 0 10.8"/>',
  rock: '<path d="M7.2 5.6 13.4 4l5 3.8 1.3 6.3-4.4 5.2-6.8.7L4 15.6l.6-6.4Z"/><path d="M10 10.6h.01m4.4 2.6h.01"/>'
};
export function icon(name, extra = '') {
  if (!drawings[name]) return '';
  return '<svg aria-hidden="true" focusable="false" class="ico ' + extra + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' + drawings[name] + '</svg>';
}
export function fillIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach(node => { node.innerHTML = icon(node.dataset.icon); });
}
export function phaseGlyph(angle) {
  const waxing = angle % 360 < 180;
  const cos = Math.cos(angle * Math.PI / 180);
  const outline = [];
  const litSign = waxing ? 1 : -1;
  for (let i = 0; i <= 32; i++) {
    const theta = Math.PI * i / 32;
    outline.push([20 + 16.5 * Math.sin(theta) * litSign, 20 - 16.5 * Math.cos(theta)]);
  }
  for (let i = 32; i >= 0; i--) {
    const theta = Math.PI * i / 32;
    outline.push([20 + 16.5 * Math.sin(theta) * cos * litSign, 20 - 16.5 * Math.cos(theta)]);
  }
  const path = outline.map((point,i) => (i ? 'L' : 'M') + point.map(n => n.toFixed(2)).join(' ')).join('') + 'Z';
  return '<svg aria-hidden="true" class="phase-glyph" viewBox="0 0 40 40"><circle cx="20" cy="20" r="16.6" fill="#282b26" stroke="#70756b" stroke-width="1"/><path d="' + path + '" fill="#d9dcd2"/><path d="M7 25.4a14.3 14.3 0 0 0 14 8.5" fill="none" stroke="#969c90" opacity=".36" stroke-width=".8"/></svg>';
}
// The outer tick ring measures celestial position angle. East is left on a north-up view.
export function dial() {
  let ticks = '';
  for (let i = 0; i < 72; i++) {
    const major = i % 6 === 0;
    const medium = i % 3 === 0;
    const len = major ? 5.4 : medium ? 3.8 : 2.4;
    ticks += '<path d="M180 24v' + len + '" transform="rotate(' + (i * 5) + ' 180 180)" stroke="' + (major ? '#787e71' : '#41453c') + '" stroke-width="' + (major ? 1.15 : .9) + '"/>';
  }
  return '<svg class="dial" aria-hidden="true" viewBox="0 0 360 360"><g class="dial-ticks"><circle cx="180" cy="180" r="155" fill="none" stroke="#383b34" stroke-width=".6"/>' + ticks + '</g><g class="compass-labels"></g></svg>';
}
export function setDial(element, rotation) {
  const degrees = [0,90,180,270];
  const letters = ['N','W','S','E'];
  const labels = degrees.map((angle,i) => {
    const a = (angle + rotation) * Math.PI / 180;
    const x = 180 + 169 * Math.sin(a);
    const y = 180 - 169 * Math.cos(a);
    return '<text x="' + x.toFixed(1) + '" y="' + (y + .8).toFixed(1) + '" fill="' + (i === 0 ? '#c2e88d' : '#989f90') + '" text-anchor="middle" dominant-baseline="middle">' + letters[i] + '</text>';
  }).join('');
  element.querySelector('.compass-labels').innerHTML = labels;
  element.querySelector('.dial-ticks').setAttribute('transform','rotate(' + rotation + ' 180 180)');
}
