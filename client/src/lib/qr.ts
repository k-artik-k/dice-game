import qrcode from 'qrcode-generator';

/**
 * Custom handcrafted tabletop QR ticket (error correction 'H' for center die emblem).
 * Styled with rounded espresso modules, double-frame brown finder eyes, and terracotta pupils.
 */
export function renderCustomQrSvg(url: string, roomCode: string): string {
  const qr = qrcode(0, 'H');
  qr.addData(url);
  qr.make();

  const count = qr.getModuleCount();
  const cell = 10;
  const pad = 22;
  const gridSize = count * cell;
  const width = gridSize + pad * 2;
  const height = gridSize + pad * 2 + 26;

  // Clear small square in center for clean die-pip mark (safe under EC level H)
  const centerIdx = Math.floor(count / 2);
  const clearHalf = 2;
  const isInCenterLogo = (r: number, c: number) =>
    Math.abs(r - centerIdx) <= clearHalf && Math.abs(c - centerIdx) <= clearHalf;

  // Standard 7x7 finder corners
  const isInFinder = (r: number, c: number) =>
    (r < 7 && c < 7) || (r < 7 && c >= count - 7) || (r >= count - 7 && c < 7);

  const dots: string[] = [];
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (!qr.isDark(r, c)) continue;
      if (isInFinder(r, c) || isInCenterLogo(r, c)) continue;
      const x = pad + c * cell;
      const y = pad + r * cell;
      const neighborR = c + 1 < count && qr.isDark(r, c + 1) && !isInFinder(r, c + 1) && !isInCenterLogo(r, c + 1);
      if (neighborR) {
        dots.push(`<rect x="${x + 1}" y="${y + 1.1}" width="${cell + 2}" height="${cell - 2.2}" rx="3.4" fill="#2C1B12"/>`);
      } else {
        dots.push(`<circle cx="${x + cell / 2}" cy="${y + cell / 2}" r="${cell * 0.4}" fill="#2C1B12"/>`);
      }
    }
  }

  const drawFinder = (r0: number, c0: number) => {
    const x = pad + c0 * cell;
    const y = pad + r0 * cell;
    const outer = 7 * cell;
    return `
      <rect x="${x + 2}" y="${y + 2}" width="${outer - 4}" height="${outer - 4}" rx="12" fill="none" stroke="#4D2F1E" stroke-width="8"/>
      <rect x="${x + 19}" y="${y + 19}" width="${outer - 38}" height="${outer - 38}" rx="6" fill="#8C4A33"/>
    `;
  };

  const cx = pad + centerIdx * cell + cell / 2;
  const cy = pad + centerIdx * cell + cell / 2;
  const dieHalf = (clearHalf + 0.35) * cell;

  return `<svg viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Room QR ${roomCode}">
    <rect x="2" y="2" width="${width - 4}" height="${height - 4}" rx="6" fill="#FAF5EC" stroke="#4D2F1E" stroke-width="3.5"/>
    <rect x="9" y="9" width="${width - 18}" height="${height - 18}" rx="3" fill="none" stroke="#B69E82" stroke-width="1.2"/>
    ${drawFinder(0, 0)}
    ${drawFinder(0, count - 7)}
    ${drawFinder(count - 7, 0)}
    ${dots.join('')}
    <rect x="${cx - dieHalf}" y="${cy - dieHalf}" width="${dieHalf * 2}" height="${dieHalf * 2}" rx="6" fill="#FAF5EC" stroke="#4D2F1E" stroke-width="3"/>
    <circle cx="${cx - 9}" cy="${cy - 9}" r="3.4" fill="#8C4A33"/>
    <circle cx="${cx + 9}" cy="${cy - 9}" r="3.4" fill="#8C4A33"/>
    <circle cx="${cx - 9}" cy="${cy + 9}" r="3.4" fill="#8C4A33"/>
    <circle cx="${cx + 9}" cy="${cy + 9}" r="3.4" fill="#8C4A33"/>
    <text x="${width / 2}" y="${height - 13}" text-anchor="middle" font-family="Bitter, Georgia, serif" font-size="17" font-weight="700" letter-spacing="4" fill="#3B2518">${roomCode}</text>
  </svg>`;
}
