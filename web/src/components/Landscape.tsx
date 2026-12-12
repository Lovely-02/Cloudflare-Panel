import { memo } from 'react';

// Keep the illustration resolution independent. All colours follow the current theme.
export const Landscape = memo(function Landscape({ compact = false }: { compact?: boolean }) {
  return (
    <svg
      className="landscape"
      viewBox={compact ? '0 250 1510 520' : '0 0 1600 960'}
      preserveAspectRatio={compact ? 'xMidYMid slice' : 'xMinYMid slice'}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor="var(--sky-top)" />
          <stop offset=".39" stopColor="var(--sky-mid)" />
          <stop offset=".66" stopColor="var(--sky-bottom)" />
        </linearGradient>
        <radialGradient id="sunlight" cx=".36" cy=".49" r=".42">
          <stop stopColor="var(--halo)" stopOpacity=".92" />
          <stop offset="1" stopColor="var(--halo)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="lake" x2="0" y2="1">
          <stop stopColor="var(--water)" />
          <stop offset="1" stopColor="var(--shore)" />
        </linearGradient>
        <linearGradient id="valley" x2="0" y2="1">
          <stop stopColor="var(--ridge)" />
          <stop offset="1" stopColor="var(--far)" />
        </linearGradient>
        <path
          id="pine"
          d="M0 0l-2.1-1 -0.5-15 -11 4 4-5 -10 2 10-10 -7 2 9-10 -7 3 3-4 -6 1 9-9 -6 2 8-11 -6 2 5-8 -4 1 7-11 -5 2 6-11 -3 1 6-25 3 17 4 12 -3-1 6 12 -4-2 6 11 -5-2 8 12 -6-3 3 7 6 6 -7-2 10 12 -7-2 4 5 -10-3 8 8 -14-3V0z"
        />
        <path id="gull" d="M-16 0q9-1 16 6Q6-3 17-4 8-1 0 10-5 4-16 0" />
        <path
          id="haze"
          d="M0 2q35-8 94-8l16-3 53 1 11-6 19 3 22-2 24 6 54 2 25 3L442 1l-94 2 -68-1 -44 3 -73-2z"
        />
        <g id="station" fill="currentColor">
          <path d="M0 0v-26l29-13 36 13V0zm72 0v-19l17-10 21 10V0z" />
          <path d="M-5-25l34-17 42 16 -2 3 -40-15 -32 16zm87-4v-7h5v7z" />
          <path d="M9-19h7v6H9zm12 0h7v6h-7zm70 3h5v6h-5z" fill="var(--window)" />
        </g>
      </defs>
      <path fill="url(#sky)" d="M0 0h1600v960H0z" />
      <path fill="url(#sunlight)" d="M0 0h1600v960H0z" />
      <g className="stars" fill="white">
        {Array.from({ length: 75 }, (_, i) => (
          <circle key={i} cx={(i * 241.1) % 1600} cy={(i * i * 137.9) % 420} r={i % 4 === 1 ? 1.6 : 0.9} />
        ))}
      </g>
      <g fill="var(--sun)">
        <circle cx="573" cy="478" r="111" opacity=".08" />
        <circle cx="573" cy="478" r="94" />
        <use href="#haze" x="-47" y="263" opacity=".48" />
        <use href="#haze" transform="translate(0 275) scale(.4 .7)" opacity=".58" />
        <use href="#haze" transform="translate(123 428) scale(1.3 .86)" opacity=".6" />
        <use href="#haze" x="627" y="345" opacity=".5" />
        <use href="#haze" x="735" y="355" opacity=".6" />
        <use href="#haze" x="1230" y="280" opacity=".5" />
      </g>
      <g fill="var(--ridge)">
        <use href="#gull" transform="translate(726 294) rotate(-4) scale(.98)" />
        <use href="#gull" transform="translate(760 269) rotate(16) scale(.65)" />
        <use href="#gull" transform="translate(781 306) rotate(6) scale(.47)" />
        <use href="#gull" transform="translate(441 461) rotate(9) scale(.41)" />
        <use href="#gull" transform="translate(463 469) rotate(-7) scale(.31)" />
      </g>

      {/* Distant passes, snow caps, and mist along the water. */}
      <path
        fill="var(--far)"
        d="M0 437l56-31 23 4 33-21 89 78 71 18 46-18 77 39 25-2 33 15 57-20 35 13 14-1 20 14 26-5 22-14 15 6 33-24 31 12 44-23 26 4 75-47 23 4 41-23 35 26 26 7 24 24 105-37 225 10 110-58 66 17 30-33 64 19v278H0z"
      />
      <path
        fill="var(--snow)"
        d="M671 491l34 8 45-23 25 5 76-49 23 5 41-23 57 45 -58-34 9 16-27-10-14 17-8-3-29 22 6-21-60 39 -20 9 -15-6-23 14 -24 4z"
      />
      <path
        fill="url(#valley)"
        d="M0 488l102-37 59 38 52 2 27 16 51-10 43 26 55 4 84 28 26 4 63 22 79-29 49-7 15-12 50-13 23 6 72-28 63-22 61-35 18 4 65-27 107 52 122-13 134 10 190-47v285H0z"
      />
      <path
        fill="var(--ridge)"
        opacity=".68"
        d="M0 526l49-4 106 25 76 13 114-2 56 14 85 15 44 18 102 14 230 23H0zm505 115 211-45 53-24 98-16 128-39 87-3 148 8 235-26 135-50v205H505z"
      />
      <path fill="url(#lake)" d="M0 639h1600v321H0z" />
      <path
        fill="var(--sun)"
        opacity=".62"
        d="M507 639h131l-45 4 27 2 -95 1 42-4zm6 14h114l-65 3zm45 10h43l-12 2-65 1zm-14 14h86l-59 2zm-36 13h121l-26 2h-71zm51 9h50l-23 2zm-45 15h70l-56 3zm-48 22h54l-6 2h-68zm151-8h86l-16 3h-88z"
      />
      <path
        fill="var(--slope)"
        d="M1600 479l-108 10-76 58-91 3-48 30-85-4-152 19-80-21-61 5-36 21-113 26-118 16 171 6-147 5 371 28 573-9z"
      />
      <path
        fill="var(--bank)"
        d="M1600 536l-65 24-233 10-105 44-88 12-37-6-94 7-54 24-66 6-83 24 139 6-80 6 209 4 29 6 528 2z"
      />
      <path fill="var(--shore)" d="M1600 550l-186 90-169 14-115 55-72-5-95 30-202 22 431 21 408-4z" />
      <g fill="var(--water)" opacity=".72">
        <use href="#haze" x="642" y="718" />
        <use href="#haze" x="551" y="780" />
      </g>

      <g color="var(--bank)">
        <Mast x={888} y={604} scale={0.29} />
        <use href="#station" transform="translate(850 607) scale(.39)" />
      </g>
      <path fill="var(--bank)" d="M0 555l54-6 128 12 61 18 76 21 98 11 87 31 20 14-524 8z" />
      <g color="var(--ink)">
        <Mast x={322} y={635} scale={compact ? 0.84 : 1} />
        <use href="#station" x="227" y="639" />
        <path
          stroke="currentColor"
          fill="none"
          strokeWidth="2"
          d="M0 493q67 53 127 54t136 57M0 504q77 57 127 51t136 57M127 535v90m-12-85h25"
        />
      </g>
      <g fill="var(--ink)">
        <path d="M0 595l72-7 49 12 43-5 72 31 43-2 16 8 56-4 49 14 27-3 75 21 68 40 20 1 51 23 25 2 34 15-700 13z" />
        <Pines
          positions={[
            [30, 605, 1.3],
            [62, 616, 0.89],
            [105, 610, 0.66],
            [155, 606, 0.61],
            [174, 624, 0.9],
            [191, 623, 0.5],
            [209, 628, 0.7],
            [345, 642, 0.43],
            [363, 638, 0.54],
            [388, 652, 0.69],
            [409, 646, 0.38],
            [439, 658, 0.44],
            [454, 661, 0.67],
            [479, 672, 0.45],
            [511, 683, 0.41],
            [592, 714, 0.27],
            [627, 732, 0.19],
          ]}
        />
      </g>
      <g fill="var(--woods)">
        <path d="M0 627l167 42 87 22 107 8 53 19 43 2 81 38 145 48 132 23 160 46 235-84 134-51 256-118v338H0z" />
        <Pines
          positions={[
            [4, 647, 2.75],
            [50, 671, 1.8],
            [78, 669, 0.84],
            [126, 684, 1.2],
            [145, 678, 0.83],
            [194, 690, 0.61],
            [238, 706, 0.79],
            [257, 707, 0.45],
            [280, 712, 0.38],
            [300, 714, 0.7],
            [318, 712, 0.46],
            [353, 705, 0.59],
            [371, 725, 0.32],
            [420, 727, 0.49],
            [491, 757, 0.68],
            [510, 769, 0.42],
            [563, 779, 0.55],
            [578, 795, 0.4],
            [657, 809, 0.3],
            [1370, 763, 0.98],
            [1412, 743, 0.56],
            [1446, 735, 1.61],
            [1481, 720, 1.06],
            [1528, 709, 1.73],
            [1570, 693, 2.35],
            [1600, 678, 1.2],
          ]}
        />
      </g>
      <g fill="var(--front)">
        <path d="M0 716q219 79 372 83l269 109 317-19 166-61 117 1 124-67 235-38v236H0z" />
        <Pines
          positions={[
            [0, 831, 2.7],
            [72, 813, 2.33],
            [112, 836, 1.88],
            [169, 821, 1.5],
            [201, 811, 1.21],
            [241, 815, 1.74],
            [260, 817, 1.21],
            [312, 820, 0.84],
            [326, 820, 0.74],
            [368, 828, 1.2],
            [390, 849, 0.8],
            [424, 843, 0.72],
            [470, 856, 0.64],
            [527, 882, 0.78],
            [641, 919, 0.82],
            [693, 924, 0.46],
            [1074, 888, 0.87],
            [1111, 862, 0.69],
            [1138, 854, 0.94],
            [1214, 854, 1.52],
            [1261, 845, 0.99],
            [1291, 838, 1.31],
            [1367, 816, 1.68],
            [1435, 805, 2.08],
            [1494, 792, 1.67],
            [1540, 782, 1.52],
            [1581, 796, 2.68],
          ]}
        />
      </g>
    </svg>
  );
});

function Pines({ positions }: { positions: [number, number, number][] }) {
  return positions.map(([x, y, size]) => (
    <use key={x} href="#pine" transform={`translate(${x} ${y}) scale(${size})`} />
  ));
}

function Mast({ x, y, scale }: { x: number; y: number; scale: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`} fill="none" stroke="currentColor">
      <g stroke="var(--signal)">
        {[35, 67, 104, 151, 210].map((r, i) => (
          <circle key={r} cy="-285" r={r} opacity={0.52 - i * 0.09} strokeWidth="1.3" />
        ))}
      </g>
      <path strokeWidth="1.2" d="M-109 0l107-218L110 22M-67 0l60-146 76 151" />
      <path
        strokeWidth="3"
        d="M-27 0l23-246h8L27 0M0-246v-39M0 0v-246M-9-228H9m-23 44h28m-32 50h36m-40 59h44m-48 54h52"
      />
      <path
        strokeWidth="2"
        d="M-25-21l45-54-35-59 25-50-16-44m31 207-45-54 35-59-25-50 16-44M-16-210h32m-34 56h36"
      />
      <path strokeWidth="6" d="M-16-226v29m32-29v29m-34 29v22m36-22v22" />
      <circle cx="15" cy="-114" r="10" fill="currentColor" />
      <circle cy="-285" r="6" fill="#ff6b19" stroke="#ffecb0" strokeWidth="2" />
      <circle cy="-285" r="12" fill="#ff8234" fillOpacity=".25" stroke="none" />
    </g>
  );
}
