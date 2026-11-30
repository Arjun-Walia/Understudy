/** Styles inside the overlay's closed shadow root. Every state is final without the motion block. */
export const OVERLAY_STYLE = `
  :host { all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; contain: strict; }
  * { box-sizing: border-box; }
  .box { position: fixed; border: 2px solid #000; outline: 2px solid #eaff72; }
  .miss { border-style: dashed; outline-color: #d9d9d9; }
  .tag, .label { padding: 1px 6px; background: #000; color: #eaff72; white-space: nowrap;
    font: 600 11px/16px "JetBrains Mono", ui-monospace, Consolas, monospace; }
  .tag { position: absolute; right: -2px; bottom: 100%; }
  .miss .tag { background: #d9d9d9; color: #000; }
  .bar { display: none; }

  .flash { position: fixed; background: #eaff72; border: 3px solid #000; opacity: .82; }
  .label { position: absolute; left: -3px; bottom: 100%; font-size: 13px; line-height: 22px; }
  .wait { background: none; border-style: dashed; opacity: 1; outline: 4px solid #eaff72; }
  .frame { position: fixed; inset: 0; border: 14px solid #b3001b; }
  .stamp { position: fixed; padding: 0 .16em; background: #b3001b; color: #fff; text-transform: uppercase;
    font: 400 clamp(64px, 11vw, 150px)/1.02 Impact, "Arial Narrow", sans-serif; transform: rotate(-6deg); white-space: nowrap; }
  .stamp small { display: block; padding: 4px 0 10px; font: 600 15px/1.3 "JetBrains Mono", ui-monospace, Consolas, monospace; text-transform: none; }
  .scan, .ripple { display: none; }

  @media (prefers-reduced-motion: no-preference) {
    .box.new { animation: draw .34s var(--wait, 0s) cubic-bezier(.16,1,.3,1) both; }
    .box.new .tag { animation: tag .3s calc(var(--wait, 0s) + .3s) cubic-bezier(.16,1,.3,1) both; }
    .box.new:not(.miss) .bar { display: block; position: absolute; inset: 0; background: #000;
      animation: pass .62s calc(var(--wait, 0s) + .06s) cubic-bezier(.76,0,.24,1) both; }
    .box.new.miss { animation: draw .34s var(--wait, 0s) both, shrug .5s calc(var(--wait, 0s) + .34s); }
    .flash { animation: flash 1.05s cubic-bezier(.16,1,.3,1) both; }
    .flash .label { animation: tag .3s .08s cubic-bezier(.16,1,.3,1) both; }
    .wait { animation: pulse .9s steps(2) infinite; }
    .frame { animation: frame .34s cubic-bezier(.2,1.2,.4,1) both; }
    .stamp { animation: stamp .42s cubic-bezier(.2,1.3,.4,1) both; }
    .leaving { animation: leave .3s ease-in both; }
    .scan { display: block; position: fixed; inset: 0 0 auto; height: 5px; background: #eaff72; box-shadow: 0 0 0 2px #000;
      animation: scan .7s cubic-bezier(.6,0,.3,1) both; }
    .ripple { display: block; position: fixed; width: 46px; height: 46px; margin: -23px 0 0 -23px; background: #000;
      clip-path: polygon(42% 0,58% 0,58% 30%,79% 9%,91% 21%,70% 42%,100% 42%,100% 58%,70% 58%,91% 79%,79% 91%,58% 70%,58% 100%,42% 100%,42% 70%,21% 91%,9% 79%,30% 58%,0 58%,0 42%,30% 42%,9% 21%,21% 9%,42% 30%);
      animation: ripple .6s cubic-bezier(.16,1,.3,1) both; }
  }
  @keyframes draw { from { clip-path: inset(-30px 100% -6px -6px); } to { clip-path: inset(-30px -6px -6px -6px); } }
  @keyframes tag { from { clip-path: inset(100% 0 0); transform: translateY(8px); } to { clip-path: inset(0); transform: none; } }
  @keyframes pass {
    0% { transform: scaleX(0); transform-origin: left; } 49.9% { transform: scaleX(1); transform-origin: left; }
    50% { transform: scaleX(1); transform-origin: right; } 100% { transform: scaleX(0); transform-origin: right; }
  }
  @keyframes shrug { 25% { transform: translateX(-5px); } 50% { transform: translateX(4px); } 75% { transform: translateX(-2px); } }
  @keyframes flash { 0% { clip-path: inset(-40px 100% -6px -6px); opacity: 1; } 28% { clip-path: inset(-40px -6px -6px -6px); opacity: 1; } 70% { opacity: .9; } 100% { opacity: 0; clip-path: inset(-40px -6px -6px -6px); } }
  @keyframes pulse { 50% { outline-color: #000; } }
  @keyframes frame { from { transform: scale(1.06); } }
  @keyframes stamp { from { opacity: 0; transform: rotate(10deg) scale(2.6); } 60% { opacity: 1; } }
  @keyframes leave { to { opacity: 0; } }
  @keyframes scan { from { transform: translateY(-8px); } 92% { opacity: 1; } to { transform: translateY(100vh); opacity: 0; } }
  @keyframes ripple { from { transform: scale(.2) rotate(0); } 50% { opacity: 1; } to { transform: scale(1.7) rotate(120deg); opacity: 0; } }
`;
