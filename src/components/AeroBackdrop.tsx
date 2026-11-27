import { memo } from 'react';

export const AeroBackdrop = memo(function AeroBackdrop() {
  return (
    <div className="aero-backdrop" aria-hidden="true">
      <svg viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice">
        <defs>
          <radialGradient id="aeroSunFlare" cx="14%" cy="10%" r="36%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.92" />
            <stop offset="35%" stopColor="#fef9c3" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="auroraRibbon1" x1="0%" y1="0%" x2="100%" y2="20%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
            <stop offset="35%" stopColor="#7dd3fc" stopOpacity="0.34" />
            <stop offset="68%" stopColor="#4ade80" stopOpacity="0.26" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="auroraRibbon2" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
            <stop offset="45%" stopColor="#ffffff" stopOpacity="0.44" />
            <stop offset="80%" stopColor="#22c3c9" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="meadowWaveBack" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#86efac" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#22c55e" stopOpacity="0.14" />
          </linearGradient>
          <linearGradient id="meadowWaveFront" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#4ade80" stopOpacity="0.24" />
            <stop offset="65%" stopColor="#22c3c9" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.12" />
          </linearGradient>
          <radialGradient id="bubbleSheen" cx="32%" cy="28%" r="68%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.88" />
            <stop offset="45%" stopColor="#e0f2fe" stopOpacity="0.18" />
            <stop offset="88%" stopColor="#38bdf8" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0.72" />
          </radialGradient>
        </defs>

        {/* Sunflare & Bokeh */}
        <rect width="1440" height="900" fill="url(#aeroSunFlare)" />
        <circle cx="240" cy="140" r="68" fill="#ffffff" fillOpacity="0.22" />
        <circle cx="315" cy="195" r="34" fill="#fef3c7" fillOpacity="0.28" />
        <circle cx="1180" cy="160" r="95" fill="#7dd3fc" fillOpacity="0.16" />

        {/* Organic Aurora Light Ribbons */}
        <path
          d="M-80 260 C240 120, 560 340, 960 190 C1180 110, 1340 150, 1520 90 L1520 220 C1300 290, 1120 240, 880 320 C520 440, 220 260, -80 390 Z"
          fill="url(#auroraRibbon1)"
        />
        <path
          d="M-60 410 C320 290, 720 430, 1120 270 C1280 210, 1400 230, 1520 200 L1520 280 C1360 320, 1210 310, 1020 380 C680 510, 280 380, -60 490 Z"
          fill="url(#auroraRibbon2)"
        />

        {/* Soft Rolling Meadow / Eco Horizon */}
        <path
          d="M0 770 C310 690, 620 790, 980 725 C1200 685, 1350 710, 1440 735 L1440 900 L0 900 Z"
          fill="url(#meadowWaveBack)"
        />
        <path
          d="M0 815 C380 760, 780 865, 1180 785 C1310 760, 1390 770, 1440 785 L1440 900 L0 900 Z"
          fill="url(#meadowWaveFront)"
        />

        {/* Delicate Translucent Water Bubbles */}
        <g opacity="0.72">
          <circle cx="130" cy="640" r="22" fill="url(#bubbleSheen)" stroke="#ffffff" strokeOpacity="0.65" strokeWidth="1.2" />
          <ellipse cx="123" cy="632" rx="6" ry="3.5" transform="rotate(-28 123 632)" fill="#ffffff" fillOpacity="0.85" />

          <circle cx="172" cy="692" r="11" fill="url(#bubbleSheen)" stroke="#ffffff" strokeOpacity="0.6" strokeWidth="1" />
          <circle cx="168" cy="688" r="2.5" fill="#ffffff" fillOpacity="0.85" />

          <circle cx="1315" cy="590" r="26" fill="url(#bubbleSheen)" stroke="#ffffff" strokeOpacity="0.6" strokeWidth="1.2" />
          <ellipse cx="1306" cy="580" rx="7.5" ry="4" transform="rotate(-28 1306 580)" fill="#ffffff" fillOpacity="0.85" />

          <circle cx="1268" cy="646" r="13" fill="url(#bubbleSheen)" stroke="#ffffff" strokeOpacity="0.58" strokeWidth="1" />
          <circle cx="1264" cy="642" r="3" fill="#ffffff" fillOpacity="0.85" />
        </g>
      </svg>
    </div>
  );
});
