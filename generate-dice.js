// Generate SVG dice face files
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, 'public', 'assets');

const dotPositions = {
  1: [[50,50]],
  2: [[25,25],[75,75]],
  3: [[25,25],[50,50],[75,75]],
  4: [[25,25],[75,25],[25,75],[75,75]],
  5: [[25,25],[75,25],[50,50],[25,75],[75,75]],
  6: [[25,25],[75,25],[25,50],[75,50],[25,75],[75,75]],
};

for (let val = 1; val <= 6; val++) {
  const dots = dotPositions[val].map(([cx,cy]) =>
    `<circle cx="${cx}" cy="${cy}" r="8" fill="#1a1a2e"/>`
  ).join('\n    ');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
  <defs>
    <linearGradient id="dg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" style="stop-color:#ffffff"/>
      <stop offset="100%" style="stop-color:#e8e8ec"/>
    </linearGradient>
    <filter id="ds">
      <feDropShadow dx="1" dy="2" stdDeviation="2" flood-opacity="0.2"/>
    </filter>
  </defs>
  <rect x="4" y="4" width="92" height="92" rx="16" ry="16" fill="url(#dg)" stroke="#c0c0c8" stroke-width="1.5" filter="url(#ds)"/>
    ${dots}
</svg>`;

  fs.writeFileSync(path.join(dir, `die_${val}.svg`), svg);
  console.log(`Created die_${val}.svg`);
}
console.log('Done!');
