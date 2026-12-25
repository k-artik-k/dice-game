import { renderHeader } from '../components/brand.ts';

export function renderRulesPage(navigate: (path: string) => void): HTMLElement {
  const root = document.createElement('div');
  root.appendChild(renderHeader('/rules', navigate));

  const main = document.createElement('main');
  main.className = 'page-wrap';
  main.innerHTML = `
    <div class="page-head-row">
      <h1 class="page-title">How to Play &amp; Rules</h1>
      <a href="/create" class="btn btn-primary btn-sm" data-nav="/create">Create room</a>
    </div>

    <hr class="rule-divider">

    <ul class="rules-bullets">
      <li>Enter your name, pick your character colours, then create a room or join one with a 6-character code (or browse public rooms).</li>
      <li>Choose a table layout (<strong>Classic</strong>, <strong>Split</strong>, or <strong>Columns</strong>), match duration (<strong>3m – 30m</strong>), betting window, starting balance, and optional credit limit before the host starts.</li>
      <li>Each round starts with a betting countdown — select a note (<strong>₹100, ₹200, ₹500, ₹1,000, or ₹2,000</strong>) and tap or click any number from <strong>1 to 6</strong> to place that note on the sheet.</li>
      <li>You can use <strong>Undo</strong>, <strong>Repeat</strong>, or <strong>Clear</strong> while betting is open; tap <strong>Ready</strong> when everyone wants to roll immediately without waiting for the timer.</li>
      <li>All physical notes placed on the board are visible to the table, while every player's <strong>balance, debt, and credit</strong> remain strictly private until the match ends.</li>
      <li>When betting locks, <strong>6 provably fair dice</strong> (committed via SHA-256 hash before lock) are thrown into the centre pit.</li>
      <li>Numbers rolled <strong>2 or more times</strong> display <strong>×2, ×3…</strong> on the board and pay <strong>Bet × Count</strong> (for example, ₹500 on 4 with two 4s returns ₹1,000, a +₹500 net win); 0 or 1 match loses that note.</li>
      <li>If all 6 dice land uniquely (<strong>1, 2, 3, 4, 5, 6</strong>), every note on the board loses for that round.</li>
      <li>If your balance hits <strong>₹0</strong>, request game credit up to the room limit — future payouts repay debt automatically first. When the final round finishes, the highest net score (<strong>Balance − Debt</strong>) wins.</li>
    </ul>

    <div class="setup-footer" style="justify-content:flex-start">
      <a href="/" class="btn" data-nav="/">Home</a>
      <a href="/rooms" class="btn" data-nav="/rooms">Rooms</a>
    </div>
  `;

  main.querySelectorAll('[data-nav]').forEach(el => {
    el.addEventListener('click', e => {
      e.preventDefault();
      navigate((el as HTMLElement).dataset.nav || '/');
    });
  });

  root.appendChild(main);
  return root;
}
